import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import { compareSeverityDesc, type Severity } from '@medguard/shared';
import type { Db } from '../../../db/connection.js';
import type { SafeHttp } from '../../../integrations/http.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeQuery } from '../../catalog/search.js';
import { canonicalSubstance } from '../../catalog/synonyms.js';
import type { SyncStats } from './types.js';

/** Real columns (verified against ddinter2.scbdd.com downloads on 2026-12-19): DDInterID_A, Drug_A, DDInterID_B, Drug_B, Level. */
export const DDINTER_FILES = ['A', 'B', 'D', 'H', 'L', 'P', 'R', 'V'].map((c) => `ddinter_downloads_code_${c}.csv`);
export const DDINTER_LICENSE = 'CC BY-NC-SA 4.0';
export const DDINTER_BASE_URL = 'https://ddinter2.scbdd.com/static/media/download';

/** DDInter lists some medicines per route: "Xylometazoline (nasal)". */
const ROUTE_RE = /\s*\((?:nasal|ophthalmic|topical|otic|rectal|vaginal|inhalation)\)$/i;

export function mapLevel(level: string): Severity {
  const l = String(level ?? '').trim().toLowerCase();
  return l === 'major' ? 'major' : l === 'moderate' ? 'moderate' : l === 'minor' ? 'minor' : 'unknown';
}

export async function downloadDdinter(dir: string, http: SafeHttp, baseUrl = DDINTER_BASE_URL): Promise<string[]> {
  mkdirSync(dir, { recursive: true });
  const out: string[] = [];
  for (const f of DDINTER_FILES) {
    const r = await http.request(`${baseUrl}/${f}`, { headers: { Accept: 'text/csv,*/*' } });
    if (!r.ok) throw new Error(`DDInter download failed: ${f} -> HTTP ${r.status}`);
    const p = join(dir, f);
    writeFileSync(p, Buffer.from(await r.arrayBuffer()));
    out.push(p);
  }
  return out;
}

export function importDdinter(db: Db, csvFiles: string[], opts: { createMissing?: boolean; readText?: (p: string) => string } = {}): Promise<SyncStats> {
  const read = opts.readText ?? ((p: string) => readFileSync(p, 'utf8'));
  const stats: SyncStats = { added: 0, updated: 0, skipped: 0, invalid: 0, unmatchedNames: [], coveragePercent: 0 };
  const byName = new Map<string, number>();
  for (const s of db.prepare('SELECT id,name,name_uk FROM active_substances').all() as any[]) {
    byName.set(normalizeQuery(s.name), s.id);
    if (s.name_uk) byName.set(normalizeQuery(s.name_uk), s.id);
  }
  const insSub = db.prepare('INSERT INTO active_substances(name,ddinter_id) VALUES (?,?)');
  const setDdId = db.prepare('UPDATE active_substances SET ddinter_id=COALESCE(ddinter_id,?) WHERE id=?');
  const resolve = (name: string, ddId: string): number | null => {
    let key = canonicalSubstance(name);
    if (!key) return null;
    let id = byName.get(key);
    if (id === undefined && ROUTE_RE.test(name)) {
      key = canonicalSubstance(name.replace(ROUTE_RE, ''));
      id = byName.get(key);
    }
    if (id === undefined && opts.createMissing) {
      id = Number(insSub.run(key, ddId || null).lastInsertRowid);
      byName.set(key, id);
    }
    if (id !== undefined && ddId) setDdId.run(ddId, id);
    return id ?? null;
  };

  const find = db.prepare('SELECT id, severity FROM interactions WHERE substance_a_id=? AND substance_b_id=? AND source=?');
  const ins = db.prepare(
    `INSERT INTO interactions(substance_a_id,substance_b_id,severity,mechanism,recommendation,source,license) VALUES (?,?,?,NULL,NULL,'ddinter',?)`,
  );
  const upd = db.prepare('UPDATE interactions SET severity=?, license=? WHERE id=?');
  const seenNames = new Set<string>();
  const matchedNames = new Set<string>();
  const unmatched = new Set<string>();

  /** Several DDInter records can describe one local pair (duplicated files, routes, salts): the highest severity wins (BR-04). */
  const pairs = new Map<string, { x: number; y: number; sev: Severity }>();

  db.transaction(() => {
    for (const file of csvFiles) {
      let rows: any[];
      try {
        rows = parse(read(file), { columns: true, skip_empty_lines: true, bom: true, relax_column_count: true, trim: true });
      } catch (e: any) {
        throw new Error(`Cannot parse ${file}: ${e.message}`);
      }
      for (const r of rows) {
        const a = r.Drug_A as string | undefined;
        const b = r.Drug_B as string | undefined;
        if (!a || !b || !r.Level) {
          stats.invalid++;
          stats.skipped++;
          continue;
        }
        seenNames.add(normalizeQuery(a));
        seenNames.add(normalizeQuery(b));
        const ia = resolve(a, r.DDInterID_A ?? '');
        const ib = resolve(b, r.DDInterID_B ?? '');
        if (ia === null) unmatched.add(a);
        else matchedNames.add(normalizeQuery(a));
        if (ib === null) unmatched.add(b);
        else matchedNames.add(normalizeQuery(b));
        if (ia === null || ib === null || ia === ib) {
          stats.skipped++;
          continue;
        }
        const [x, y] = ia < ib ? [ia, ib] : [ib, ia]; // canonical pair order
        const sev = mapLevel(r.Level);
        const seen = pairs.get(`${x}:${y}`);
        if (!seen) pairs.set(`${x}:${y}`, { x, y, sev });
        else {
          if (compareSeverityDesc(sev, seen.sev) < 0) seen.sev = sev;
          stats.skipped++;
        }
      }
    }
    for (const { x, y, sev } of pairs.values()) {
      const cur = find.get(x, y, 'ddinter') as any;
      if (!cur) {
        ins.run(x, y, sev, DDINTER_LICENSE);
        stats.added++;
      } else if (cur.severity !== sev) {
        upd.run(sev, DDINTER_LICENSE, cur.id);
        stats.updated++;
      } else stats.skipped++;
    }
  })();
  stats.unmatchedNames = [...unmatched].sort().slice(0, 500);
  stats.coveragePercent = seenNames.size ? Math.round((matchedNames.size / seenNames.size) * 10000) / 100 : 0;
  return Promise.resolve(stats);
}
