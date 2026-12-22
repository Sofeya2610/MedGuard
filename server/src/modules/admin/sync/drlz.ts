import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import type { Db } from '../../../db/connection.js';
import type { SafeHttp } from '../../../integrations/http.js';
import { normalizeQuery, rebuildSearchIndex } from '../../catalog/search.js';
import { parseInn } from '../../catalog/inn.js';
import { canonicalSubstance } from '../../catalog/synonyms.js';
import type { SyncStats } from './types.js';

/**
 * Logical field -> CSV header. The real headers were verified on the Ministry of Health file `reestr.csv`
 * (data.gov.ua, 45 columns, windows-1251, ';'); see docs/DECISIONS.md.
 */
export type ColumnMap = {
  regNo: string;
  tradeName: string;
  form?: string;
  strength?: string;
  composition?: string;
  atc?: string;
  inn?: string;
  innType?: string;
  group?: string;
  terminated?: string;
  startDate?: string;
};

/** Header synonyms tried (case-insensitive) when no explicit ColumnMap is given. */
const SYNONYMS: Record<keyof ColumnMap, string[]> = {
  regNo: ['reg_number', 'reg_no', 'registration_number', 'registration number', 'номер реєстраційного посвідчення', 'номер рп', 'рп', 'drlz_reg_no'],
  tradeName: ['торгівельне найменування', 'trade_name', 'tradename', 'name', 'торгова назва', 'назва лікарського засобу', 'назва'],
  form: ['form', 'dosage_form', 'лікарська форма', 'форма випуску'],
  strength: ['strength', 'dosage', 'дозування'],
  composition: ['склад (діючі)', 'composition', 'active_substances', 'active_substance', 'склад', 'діючі речовини', 'діюча речовина', 'склад (діючі речовини)'],
  atc: ['код атс 1', 'atc', 'atc_code', 'код атх', 'атх'],
  inn: ['міжнародне непатентоване найменування', 'inn', 'мнн', 'міжнародна непатентована назва'],
  innType: ['тип мнн'],
  group: ['фармакотерапевтична група'],
  terminated: ['дострокове припинення'],
  startDate: ['дата початку дії'],
};

export function resolveColumns(headers: string[], explicit?: Partial<ColumnMap>): Partial<ColumnMap> {
  const lower = new Map(headers.map((h) => [h.trim().toLowerCase(), h]));
  const out: Partial<ColumnMap> = { ...explicit };
  for (const k of Object.keys(SYNONYMS) as (keyof ColumnMap)[]) {
    if (out[k]) continue;
    const hit = SYNONYMS[k].find((s) => lower.has(s));
    if (hit) out[k] = lower.get(hit);
  }
  return out;
}

const SALT_WORDS = [
  'hydrochloride', 'hydrochloridum', 'hydrobromide', 'sulfate', 'sulphate', 'sulfas', 'sodium', 'potassium', 'calcium', 'magnesium', 'maleate', 'maleas',
  'tartrate', 'tartras', 'besylate', 'mesylate', 'fumarate', 'succinate', 'phosphate', 'citrate', 'acetate', 'dihydrate', 'monohydrate', 'anhydrous',
  'гідрохлорид', 'сульфат', 'натрію', 'калію', 'кальцію', 'магнію', 'малеат', 'тартрат', 'безилат', 'мезилат', 'фумарат', 'сукцинат', 'фосфат', 'цитрат',
  'ацетат', 'дигідрат', 'моногідрат', 'безводний',
];
const SALT_RE = new RegExp(`(^|\\s)(${SALT_WORDS.join('|')})(?=\\s|$)`, 'giu');
// \b is ASCII-only in JS, so use an explicit "not followed by a letter" lookahead (Cyrillic units)
const UNIT_RE = /(\d+([.,]\d+)?\s*(mg|мг|g|г|mcg|µg|мкг|ml|мл|iu|ме|од\.?|%|units?)(?![\p{L}]).*)$/iu;
const PREFIX_RE = /^(діюч[аі]\s+речовин[аи]?|active\s+substances?|склад)\s*[:：-]?\s*/iu;

/** INN names from a composition string: no salts, quantities or parenthetical notes. */
export function extractSubstances(compositionText: string): string[] {
  const out = new Set<string>();
  const parts = String(compositionText ?? '')
    .replace(PREFIX_RE, '')
    .split(/[;\n\r]+|\s\+\s|,(?!\d)/);
  for (const raw of parts) {
    let s = raw.replace(PREFIX_RE, '').replace(/\([^)]*\)/g, ' ').replace(UNIT_RE, ' ');
    s = s.replace(/\d+([.,]\d+)?/g, ' ');
    s = normalizeQuery(s).replace(SALT_RE, ' ').replace(/\s+/g, ' ').trim();
    if (s.length >= 3) out.add(s);
  }
  return [...out];
}

const NUM = String.raw`\d[\d\u00a0 ]*(?:[.,]\d+)?`;
const DOSE = String.raw`(?:мг|мкг|г|%|млн\.?\s*(?:МО|ОД)|тис\.?\s*(?:МО|ОД)|МО|ОД|ммоль|мл)`;
// "5 мг", "0,5 мг/мл", "160 мг/12,5 мг/10 мг", "160/12,5 мг", "250 мг/5 мл"
const STRENGTH_RE = new RegExp(String.raw`${NUM}\s*(?:${DOSE}(?![\p{L}]))?(?:\s*[/+]\s*(?:${NUM}\s*)?(?:${DOSE}|доз[аиу]|годин[аиу]?)?(?![\p{L}]))*`, 'giu');
const SOLID_RE = /^(таблетк|капсул|супозитор|песар|драже|льодяник|пастилк)/iu;
const INJECTION_RE = /^(порошок|ліофіліз).*(ін.єкці|інфузі)/iu;

/**
 * The register keeps form, strength and packaging in one sentence:
 * "таблетки, вкриті плівковою оболонкою, по 10 мг; по 10 таблеток у блістері; …" -> form + strength.
 * The volume or weight of a package ("сироп по 100 мл", "мазь по 15 г", "порошок по 5 г у саше") is not a strength and is left out.
 */
export function describeForm(text: string): { form: string | null; strength: string | null } {
  const full = String(text ?? '').replace(/\s+/g, ' ').trim();
  const head = full.split(';')[0]!;
  const cut = head.search(/[,\s]+(?:по\s+)?(?:№\s*)?\d/u);
  const form = (cut > 0 ? head.slice(0, cut) : head).replace(/[,\s]+(по)?$/u, '').trim() || null;
  for (const m of head.matchAll(STRENGTH_RE)) {
    const s = m[0].trim();
    if (!new RegExp(DOSE, 'iu').test(s)) continue;
    const isPackage = /^[\d\s.,]+мл$/iu.test(s) || (/^[\d\s.,]+г$/iu.test(s) && !SOLID_RE.test(head) && !INJECTION_RE.test(head));
    if (!isPackage) return { form, strength: s };
  }
  return { form, strength: null };
}

/** Not medicines a patient takes: raw substances and unpacked ("in bulk") goods for manufacturers. */
function isIndustrial(name: string, form: string, group: string): boolean {
  return /субстанц/iu.test(`${form} ${group}`) || /in\s*bulk/iu.test(`${name} ${form}`);
}

/** dd.mm.yyyy -> sortable yyyymmdd */
const sortableDate = (s: unknown) => String(s ?? '').trim().split('.').reverse().join('');

/** One row per registration number: the register repeats a number when its record is reissued; a valid, newer record wins. */
function currentRecords(rows: any[], cols: Partial<ColumnMap>): any[] {
  if (!cols.terminated && !cols.startDate) return rows;
  const rank = (r: any) => `${cols.terminated && /^так$/iu.test(String(r[cols.terminated]).trim()) ? 0 : 1}${cols.startDate ? sortableDate(r[cols.startDate]) : ''}`;
  const best = new Map<string, any>();
  const noNumber: any[] = [];
  for (const r of rows) {
    const reg = String(r[cols.regNo!] ?? '').trim();
    if (!reg) noNumber.push(r);
    else if (!best.has(reg) || rank(r) > rank(best.get(reg))) best.set(reg, r);
  }
  return [...best.values(), ...noNumber];
}

/** UTF-8 when the bytes are valid UTF-8, otherwise windows-1251 (what the Ministry publishes). */
export function decodeCsv(bytes: Uint8Array | ArrayBuffer, encoding?: string): string {
  if (encoding) return new TextDecoder(encoding).decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1251').decode(bytes);
  }
}

/** Picks the delimiter that occurs most often in the header line. */
export function detectDelimiter(text: string): string {
  const head = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  const count = (c: string) => head.split(c).length - 1;
  return [';', '\t', ','].reduce((best, c) => (count(c) > count(best) ? c : best), ',');
}

export async function importDrlz(
  db: Db,
  source: { path?: string; url?: string; text?: string; encoding?: string },
  mapping?: Partial<ColumnMap>,
  http?: SafeHttp,
): Promise<SyncStats> {
  let text: string;
  if (source.text !== undefined) text = source.text;
  else if (source.path) text = decodeCsv(readFileSync(source.path), source.encoding);
  else if (source.url) {
    if (!http) throw new Error('HTTP client is required for url sources');
    const r = await http.request(source.url, { headers: { Accept: 'text/csv,*/*' } });
    if (!r.ok) throw new Error(`DRLZ download failed: HTTP ${r.status}`);
    text = decodeCsv(await r.arrayBuffer(), source.encoding);
  } else throw new Error('No DRLZ source given (path, url or text)');

  const stats: SyncStats = { added: 0, updated: 0, skipped: 0, invalid: 0, unmatchedNames: [], coveragePercent: 0 };
  const rows: any[] = parse(text, {
    columns: true, skip_empty_lines: true, bom: true, relax_column_count: true, trim: true,
    delimiter: detectDelimiter(text),
  });
  if (!rows.length) return stats;
  const cols = resolveColumns(Object.keys(rows[0]), mapping);
  if (!cols.regNo || !cols.tradeName) throw new Error(`DRLZ columns not recognised (need registration number and trade name). Headers: ${Object.keys(rows[0]).join(' | ')}`);

  // The real register has a dedicated INN column plus its type; simpler files are read from the composition text.
  const byInn = Boolean(cols.inn && cols.innType);
  const medicines = byInn
    ? rows.filter((r) => !isIndustrial(String(r[cols.tradeName!] ?? ''), String(cols.form ? r[cols.form] : ''), String(cols.group ? r[cols.group] : '')))
    : rows;
  const records = currentRecords(medicines, cols);
  stats.excluded = rows.length - records.length;
  stats.skipped += stats.excluded;
  stats.incomplete = 0;

  const byName = new Map<string, number>();
  for (const s of db.prepare('SELECT id,name,name_uk FROM active_substances').all() as any[]) {
    byName.set(normalizeQuery(s.name), s.id);
    if (s.name_uk) byName.set(normalizeQuery(s.name_uk), s.id);
  }
  const find = db.prepare('SELECT id, trade_name, form, strength, atc_code, inn FROM drugs WHERE drlz_reg_no=?');
  const ins = db.prepare(
    `INSERT INTO drugs(trade_name,inn,form,strength,atc_code,drlz_reg_no,source,normalized,updated_at) VALUES (?,?,?,?,?,?,'drlz',?,?)`,
  );
  const upd = db.prepare('UPDATE drugs SET trade_name=?, inn=?, form=?, strength=?, atc_code=?, updated_at=? WHERE id=?');
  const link = db.prepare('INSERT OR IGNORE INTO drug_substances(drug_id,substance_id) VALUES (?,?)');
  const unlink = db.prepare('DELETE FROM drug_substances WHERE drug_id=?');
  const setNormalized = db.prepare('UPDATE drugs SET normalized=? WHERE id=?');
  const addSubstance = db.prepare('INSERT INTO active_substances(name) VALUES (?)');
  const now = new Date().toISOString();
  const unmatched = new Set<string>();
  const seen = new Set<string>();
  const matched = new Set<string>();

  db.transaction(() => {
    for (const r of records) {
      const reg = String(r[cols.regNo!] ?? '').trim();
      const trade = String(r[cols.tradeName!] ?? '').trim();
      if (!reg || !trade) {
        stats.invalid++;
        stats.skipped++;
        continue;
      }
      const described = byInn && cols.form ? describeForm(r[cols.form]) : null;
      const form = described ? described.form : cols.form ? String(r[cols.form] ?? '').trim() || null : null;
      const strength = cols.strength ? String(r[cols.strength] ?? '').trim() || null : (described?.strength ?? null);
      const atc = cols.atc ? String(r[cols.atc] ?? '').trim() || null : null;
      const parsed = byInn
        ? parseInn(r[cols.inn!], !/^комбінован/iu.test(String(r[cols.innType!]).trim()))
        : { substances: extractSubstances(cols.composition ? r[cols.composition] : cols.inn ? r[cols.inn] : ''), complete: true };
      const names = byInn ? [...new Set(parsed.substances.map(canonicalSubstance))] : parsed.substances;
      const rawInn = cols.inn ? String(r[cols.inn] ?? '').replace(/\*/g, '').trim() : '';
      const inn = byInn ? (/^(mono|comb drug)?$/i.test(rawInn) ? null : rawInn) : names.join(' + ') || rawInn || null;
      const cur = find.get(reg) as any;
      let id: number;
      if (!cur) {
        id = Number(ins.run(trade, inn, form, strength, atc, reg, 0, now).lastInsertRowid);
        stats.added++;
      } else {
        id = cur.id;
        if (cur.trade_name === trade && cur.form === form && cur.strength === strength && cur.atc_code === atc && cur.inn === inn) stats.skipped++;
        else {
          upd.run(trade, inn, form, strength, atc, now, id);
          if (cur.inn !== inn) {
            unlink.run(id); // the composition changed: old links are no longer true
            setNormalized.run(0, id);
          }
          stats.updated++;
        }
      }
      let all = parsed.complete && names.length > 0;
      for (const n of names) {
        seen.add(n);
        let sid = byName.get(n);
        if (sid === undefined && byInn) {
          sid = Number(addSubstance.run(n).lastInsertRowid); // the INN column is authoritative
          byName.set(n, sid);
        }
        if (sid !== undefined) {
          link.run(id, sid);
          matched.add(n);
        } else {
          unmatched.add(n);
          all = false;
        }
      }
      // normalized=1 only when EVERY ingredient is known; never downgraded here, an admin may have mapped it by hand
      if (all) setNormalized.run(1, id);
      else stats.incomplete!++;
    }
  })();
  rebuildSearchIndex(db);
  stats.unmatchedNames = [...unmatched].sort().slice(0, 500);
  stats.coveragePercent = seen.size ? Math.round((matched.size / seen.size) * 10000) / 100 : 0;
  return stats;
}
