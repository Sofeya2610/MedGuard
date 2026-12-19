import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import type { Db } from '../../../db/connection.js';
import type { SafeHttp } from '../../../integrations/http.js';
import { normalizeQuery, rebuildSearchIndex } from '../../catalog/search.js';
import type { SyncStats } from './types.js';

/** Logical field -> CSV header. TODO-VERIFY: the real DRLZ open-data header names could not be fetched (see docs/DECISIONS.md). */
export type ColumnMap = { regNo: string; tradeName: string; form?: string; strength?: string; composition?: string; atc?: string; inn?: string };

/** Header synonyms tried (case-insensitive) when no explicit ColumnMap is given. */
const SYNONYMS: Record<keyof ColumnMap, string[]> = {
  regNo: ['reg_number', 'reg_no', 'registration_number', 'registration number', 'номер реєстраційного посвідчення', 'номер рп', 'рп', 'drlz_reg_no'],
  tradeName: ['trade_name', 'tradename', 'name', 'торгова назва', 'назва лікарського засобу', 'назва'],
  form: ['form', 'dosage_form', 'лікарська форма', 'форма випуску'],
  strength: ['strength', 'dosage', 'дозування'],
  composition: ['composition', 'active_substances', 'active_substance', 'склад', 'діючі речовини', 'діюча речовина', 'склад (діючі речовини)'],
  atc: ['atc', 'atc_code', 'код атх', 'атх'],
  inn: ['inn', 'мнн', 'міжнародна непатентована назва'],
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
  else if (source.path) text = new TextDecoder(source.encoding ?? 'utf-8').decode(readFileSync(source.path));
  else if (source.url) {
    if (!http) throw new Error('HTTP client is required for url sources');
    const r = await http.request(source.url, { headers: { Accept: 'text/csv,*/*' } });
    if (!r.ok) throw new Error(`DRLZ download failed: HTTP ${r.status}`);
    text = new TextDecoder(source.encoding ?? 'utf-8').decode(await r.arrayBuffer());
  } else throw new Error('No DRLZ source given (path, url or text)');

  const stats: SyncStats = { added: 0, updated: 0, skipped: 0, invalid: 0, unmatchedNames: [], coveragePercent: 0 };
  const rows: any[] = parse(text, {
    columns: true, skip_empty_lines: true, bom: true, relax_column_count: true, trim: true,
    delimiter: detectDelimiter(text),
  });
  if (!rows.length) return stats;
  const cols = resolveColumns(Object.keys(rows[0]), mapping);
  if (!cols.regNo || !cols.tradeName) throw new Error(`DRLZ columns not recognised (need registration number and trade name). Headers: ${Object.keys(rows[0]).join(' | ')}`);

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
  const now = new Date().toISOString();
  const unmatched = new Set<string>();
  const seen = new Set<string>();
  const matched = new Set<string>();
  const touched: number[] = [];

  db.transaction(() => {
    for (const r of rows) {
      const reg = String(r[cols.regNo!] ?? '').trim();
      const trade = String(r[cols.tradeName!] ?? '').trim();
      if (!reg || !trade) {
        stats.invalid++;
        stats.skipped++;
        continue;
      }
      const form = cols.form ? String(r[cols.form] ?? '').trim() || null : null;
      const strength = cols.strength ? String(r[cols.strength] ?? '').trim() || null : null;
      const atc = cols.atc ? String(r[cols.atc] ?? '').trim() || null : null;
      const names = extractSubstances(cols.composition ? r[cols.composition] : cols.inn ? r[cols.inn] : '');
      const inn = names.join(' + ') || (cols.inn ? String(r[cols.inn] ?? '').trim() || null : null);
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
          stats.updated++;
        }
      }
      let any = false;
      for (const n of names) {
        seen.add(n);
        const sid = byName.get(n);
        if (sid !== undefined) {
          link.run(id, sid);
          matched.add(n);
          any = true;
        } else unmatched.add(n);
      }
      if (any) db.prepare('UPDATE drugs SET normalized=1 WHERE id=?').run(id);
      touched.push(id);
    }
  })();
  for (const id of touched) rebuildSearchIndex(db, id);
  stats.unmatchedNames = [...unmatched].sort().slice(0, 500);
  stats.coveragePercent = seen.size ? Math.round((matched.size / seen.size) * 10000) / 100 : 0;
  return stats;
}
