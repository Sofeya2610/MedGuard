import type { Db } from '../../db/connection.js';
import { COMMON_NAMES } from './synonyms.js';

const MAX_QUERY_LEN = 100;

/** lowercase, NFKC, strip diacritics/punctuation, collapse spaces, cap 100 chars. */
export function normalizeQuery(q: string): string {
  const s = String(q ?? '')
    .slice(0, 2000) // cheap guard before heavy unicode work on huge inputs
    .replace(/[\p{S}\p{P}]+/gu, ' ') // drop symbols first: NFKC would turn "™" into the letters "TM"
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.slice(0, MAX_QUERY_LEN).trim();
}

/** pg_trgm-style trigram set: each word padded with two leading and one trailing space. */
export function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (const word of s.split(' ')) {
    if (!word) continue;
    const p = `  ${word} `;
    for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3));
  }
  return out;
}

/** |A∩B| / |A∪B| over trigram sets. */
export function similarity(a: string, b: string): number {
  const A = trigrams(a);
  const B = trigrams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

type DrugParts = { trade: string; inn: string; atc: string; aliases: string[]; substances: string[] };

function loadParts(db: Db, drugId?: number): Map<number, DrugParts> {
  // demo medicines are hidden from search after the real register has replaced them
  const hideDemo = db.prepare("SELECT 1 FROM app_meta WHERE key='demo_drugs' AND value='off'").get() ? "AND d.source<>'demo'" : '';
  const where = `WHERE 1=1 ${drugId === undefined ? '' : 'AND d.id = ?'} ${hideDemo}`;
  const args = drugId === undefined ? [] : [drugId];
  const map = new Map<number, DrugParts>();
  for (const r of db.prepare(`SELECT d.id, d.trade_name, d.inn, d.atc_code FROM drugs d ${where}`).all(...args) as any[]) {
    map.set(r.id, { trade: r.trade_name ?? '', inn: r.inn ?? '', atc: r.atc_code ?? '', aliases: [], substances: [] });
  }
  const aliasSql = `SELECT a.drug_id, a.alias FROM drug_aliases a ${drugId === undefined ? '' : 'WHERE a.drug_id = ?'}`;
  for (const r of db.prepare(aliasSql).all(...args) as any[]) map.get(r.drug_id)?.aliases.push(r.alias);
  const subSql = `SELECT ds.drug_id, s.name, s.name_uk FROM drug_substances ds JOIN active_substances s ON s.id = ds.substance_id ${
    drugId === undefined ? '' : 'WHERE ds.drug_id = ?'
  }`;
  for (const r of db.prepare(subSql).all(...args) as any[]) {
    const p = map.get(r.drug_id);
    if (!p) continue;
    p.substances.push(r.name, ...(COMMON_NAMES[r.name] ?? []));
    if (r.name_uk) p.substances.push(r.name_uk);
  }
  return map;
}

/** search_text = trade_name + inn + substance names(en/uk) + atc + aliases (all normalised). */
export function rebuildSearchIndex(db: Db, drugId?: number): void {
  const parts = loadParts(db, drugId);
  const run = db.transaction(() => {
    if (drugId === undefined) db.exec('DELETE FROM drug_search');
    else db.prepare('DELETE FROM drug_search WHERE rowid = ?').run(drugId);
    const ins = db.prepare('INSERT INTO drug_search(rowid, search_text) VALUES (?, ?)');
    for (const [id, p] of parts) {
      const text = [p.trade, p.inn, ...p.substances, p.atc, ...p.aliases].map(normalizeQuery).filter(Boolean).join(' ');
      ins.run(id, text);
    }
  });
  run();
}

export type DrugSearchHit = {
  id: number;
  tradeName: string;
  inn: string | null;
  form: string | null;
  strength: string | null;
  score: number;
};

const THRESHOLD = 0.2;
/** On equal similarity a medicine NAMED like the query goes before one that merely contains the substance. */
const TRADE_NAME_BONUS = 0.05;

function fieldScore(q: string, field: string): number {
  const f = normalizeQuery(field);
  if (!f) return 0;
  let best = similarity(q, f);
  for (const w of f.split(' ')) best = Math.max(best, similarity(q, w));
  if (f.startsWith(q)) best += 0.2;
  return best;
}

export function searchDrugs(db: Db, q: string, limit: number): DrugSearchHit[] {
  const nq = normalizeQuery(q);
  if (!nq) return [];
  const lim = Math.max(1, Math.min(100, Math.floor(limit) || 20));
  const cols = 'd.id, d.trade_name, d.inn, d.form, d.strength';

  // 1–2 chars: prefix match only (trigram index is useless below 3 chars)
  if ([...nq].length < 3) {
    const rows = db
      .prepare(
        `SELECT ${cols} FROM drug_search s JOIN drugs d ON d.id = s.rowid
         WHERE s.search_text LIKE ? OR s.search_text LIKE ?
         ORDER BY d.trade_name LIMIT ?`,
      )
      .all(`${nq}%`, `% ${nq}%`, lim) as any[];
    return rows.map((r) => toHit(r, 0.2));
  }

  // FTS5 OR-query built ONLY from quoted trigrams of the normalised query (never raw input)
  const grams = [...trigrams(nq)].filter((g) => !g.includes(' ')).slice(0, 60);
  if (grams.length === 0) return [];
  const match = grams.map((g) => `"${g.replace(/"/g, '""')}"`).join(' OR ');
  const cand = db
    .prepare(
      `SELECT ${cols} FROM drug_search s JOIN drugs d ON d.id = s.rowid
       WHERE drug_search MATCH ? ORDER BY rank LIMIT 200`,
    )
    .all(match) as any[];
  if (cand.length === 0) return [];

  const ids = cand.map((c) => c.id);
  const ph = ids.map(() => '?').join(',');
  const aliases = new Map<number, string[]>();
  for (const r of db.prepare(`SELECT drug_id, alias FROM drug_aliases WHERE drug_id IN (${ph})`).all(...ids) as any[]) {
    (aliases.get(r.drug_id) ?? aliases.set(r.drug_id, []).get(r.drug_id)!).push(r.alias);
  }
  const subs = new Map<number, string[]>();
  for (const r of db
    .prepare(
      `SELECT ds.drug_id, s.name, s.name_uk FROM drug_substances ds JOIN active_substances s ON s.id = ds.substance_id
       WHERE ds.drug_id IN (${ph})`,
    )
    .all(...ids) as any[]) {
    const arr = subs.get(r.drug_id) ?? subs.set(r.drug_id, []).get(r.drug_id)!;
    arr.push(r.name, ...(COMMON_NAMES[r.name] ?? []));
    if (r.name_uk) arr.push(r.name_uk);
  }

  const scored: DrugSearchHit[] = [];
  for (const c of cand) {
    const byTrade = fieldScore(nq, c.trade_name);
    const best = Math.max(
      byTrade,
      fieldScore(nq, c.inn ?? ''),
      ...(aliases.get(c.id) ?? []).map((a) => fieldScore(nq, a)),
      ...(subs.get(c.id) ?? []).map((a) => fieldScore(nq, a)),
    );
    if (best < THRESHOLD) continue;
    let score = byTrade === best ? best + TRADE_NAME_BONUS : best;
    if (c.inn && normalizeQuery(c.inn) === nq) score += 0.1;
    scored.push(toHit(c, Math.round(score * 1000) / 1000));
  }
  scored.sort((a, b) => b.score - a.score || a.tradeName.localeCompare(b.tradeName));
  return scored.slice(0, lim);
}

function toHit(r: any, score: number): DrugSearchHit {
  return { id: r.id, tradeName: r.trade_name, inn: r.inn, form: r.form, strength: r.strength, score };
}
