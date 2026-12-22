import type { AppDeps } from '../../core/deps.js';
import type { Db } from '../../db/connection.js';
import type { RxNormClient } from '../../integrations/rxnorm.js';
import { HttpError } from '../../core/errors.js';
import { parseInn } from './inn.js';
import { normalizeQuery, rebuildSearchIndex, similarity } from './search.js';

export type DrugDto = {
  id: number;
  tradeName: string;
  inn: string | null;
  form: string | null;
  strength: string | null;
  atcCode: string | null;
  rxcui: string | null;
  source: string;
  normalized: boolean;
  substances: { id: number; name: string; nameUk: string | null; strength: string | null }[];
};

export function getDrug(db: Db, id: number): DrugDto {
  const d = db.prepare('SELECT * FROM drugs WHERE id=?').get(id) as any;
  if (!d) throw new HttpError(404, 'not_found', 'Drug not found');
  const subs = db
    .prepare(
      `SELECT s.id, s.name, s.name_uk, ds.strength FROM drug_substances ds JOIN active_substances s ON s.id=ds.substance_id
       WHERE ds.drug_id=? ORDER BY s.name`,
    )
    .all(id) as any[];
  return {
    id: d.id,
    tradeName: d.trade_name,
    inn: d.inn,
    form: d.form,
    strength: d.strength,
    atcCode: d.atc_code,
    rxcui: d.rxcui,
    source: d.source,
    normalized: subs.length > 0,
    substances: subs.map((s) => ({ id: s.id, name: s.name, nameUk: s.name_uk, strength: s.strength })),
  };
}

export function substanceIdsOfDrug(db: Db, drugId: number): number[] {
  return (db.prepare('SELECT substance_id FROM drug_substances WHERE drug_id=? ORDER BY substance_id').all(drugId) as any[]).map((r) => r.substance_id);
}

const LABEL_TTL_MS = 24 * 3600_000;

export async function getDrugLabel(d: Pick<AppDeps, 'db' | 'cache' | 'openfda'>, drugId: number) {
  const drug = getDrug(d.db, drugId);
  const base = {
    drugId,
    source: 'openFDA',
    note: 'Англомовна інструкція (США), довідково. Не є медичною порадою.',
  };
  const inn = drug.inn ?? drug.substances[0]?.name;
  if (!inn) return { ...base, text: null as string | null, degraded: false };
  const key = `label:${inn.toLowerCase()}`;
  const hit = d.cache.get(key) as { text: string | null } | undefined;
  if (hit) return { ...base, text: hit.text, degraded: false };
  try {
    const text = await d.openfda.interactionsText(inn);
    d.cache.set(key, { text }, LABEL_TTL_MS);
    return { ...base, text, degraded: false };
  } catch {
    return { ...base, text: null as string | null, degraded: true };
  }
}

/**
 * Links a drug to active substances: by local name match first, then RxNorm approximateTerm.
 * Never throws on external failure — the drug simply stays unverified (degraded=true).
 */
export async function normalizeDrugToSubstances(
  db: Db,
  rxnorm: RxNormClient,
  drugId: number,
): Promise<{ substanceIds: number[]; normalized: boolean; degraded: boolean }> {
  const existing = substanceIdsOfDrug(db, drugId);
  if (existing.length) return { substanceIds: existing, normalized: true, degraded: false };
  const drug = db.prepare('SELECT inn, trade_name FROM drugs WHERE id=?').get(drugId) as any;
  if (!drug) throw new HttpError(404, 'not_found', 'Drug not found');
  const { substances: names, complete } = parseInn(drug.inn);
  if (!names.length) return { substanceIds: [], normalized: false, degraded: false };

  const found = new Set<number>();
  let degraded = false;
  const byName = db.prepare('SELECT id FROM active_substances WHERE name = ? COLLATE NOCASE OR name_uk = ? COLLATE NOCASE');
  const byRx = db.prepare('SELECT id FROM active_substances WHERE rxcui = ?');
  const insSub = db.prepare('INSERT INTO active_substances(name,rxcui) VALUES (?,?)');
  for (const n of names) {
    const local = byName.get(n, n) as any;
    if (local) {
      found.add(local.id);
      continue;
    }
    try {
      const hit = await rxnorm.approximateTerm(n);
      // RxNorm scores are not percentages — require the matched concept name to resemble what we asked for
      if (hit && similarity(normalizeQuery(hit.name), n) >= 0.5) {
        const row = (byRx.get(hit.rxcui) as any) ?? { id: Number(insSub.run(n, hit.rxcui).lastInsertRowid) };
        found.add(row.id);
      }
    } catch {
      degraded = true;
    }
  }
  if (found.size) {
    const link = db.prepare('INSERT OR IGNORE INTO drug_substances(drug_id,substance_id) VALUES (?,?)');
    db.transaction(() => {
      for (const id of found) link.run(drugId, id);
      // a partly recognised combination stays normalized=0, so checks report it as not verified (BR-04)
      db.prepare('UPDATE drugs SET normalized=? WHERE id=?').run(complete && found.size === names.length ? 1 : 0, drugId);
    })();
    rebuildSearchIndex(db, drugId);
  }
  return { substanceIds: [...found].sort((a, b) => a - b), normalized: found.size > 0, degraded };
}
