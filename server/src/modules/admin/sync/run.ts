import { dirname, resolve, sep } from 'node:path';
import { readdirSync } from 'node:fs';
import type { AppDeps } from '../../../core/deps.js';
import { HttpError } from '../../../core/errors.js';
import { audit } from '../../../core/audit.js';
import { SafeHttp, hostOf } from '../../../integrations/http.js';
import { bumpDataVersion, getDataVersion } from '../../interaction/data-version.js';
import { DDINTER_FILES, downloadDdinter, importDdinter } from './ddinter.js';
import { importDrlz } from './drlz.js';
import { retireDemoDrugs, retireDemoInteractions } from './demo.js';
import { mapUnnormalizedDrugs } from './rxnorm-map.js';
import type { SyncStats } from './types.js';

export const SYNC_SOURCES = ['drlz', 'ddinter', 'rxnorm-map'] as const;
export type SyncSource = (typeof SYNC_SOURCES)[number];
export type SyncOptions = { path?: string; url?: string; text?: string; encoding?: string; download?: boolean; createMissing?: boolean; replaceDemo?: boolean; ddinterBaseUrl?: string };

const STALE_RUN_MS = 30 * 60_000;

export function runRow(r: any) {
  return {
    id: r.id as number,
    source: r.source as string,
    status: r.status as 'running' | 'success' | 'failed',
    startedAt: r.started_at as string,
    finishedAt: (r.finished_at ?? null) as string | null,
    rowsAdded: r.rows_added as number,
    rowsUpdated: r.rows_updated as number,
    rowsSkipped: r.rows_skipped as number,
    stats: r.stats ? JSON.parse(r.stats) : null,
    error: (r.error ?? null) as string | null,
  };
}

/** Local files an admin may import from: anything inside the data directory next to the database. */
function assertInsideDataDir(d: AppDeps, p: string): string {
  const root = resolve(dirname(d.config.databasePath === ':memory:' ? './data/x' : d.config.databasePath));
  const abs = resolve(p);
  const ddinterDir = resolve(d.config.ddinterCsvDir);
  if (!(abs === root || abs.startsWith(root + sep) || abs === ddinterDir || abs.startsWith(ddinterDir + sep)))
    throw new HttpError(422, 'validation_failed', 'path must be inside the data directory', [{ path: 'path', message: 'outside data directory' }]);
  return abs;
}

export async function runSync(d: AppDeps, source: SyncSource, opts: SyncOptions = {}, actorId?: string) {
  const { db, clock } = d;
  const now = () => clock.now().toISOString();
  const running = db.prepare("SELECT id, started_at FROM sync_runs WHERE source=? AND status='running'").all(source) as any[];
  const live = running.filter((r) => clock.now().getTime() - new Date(r.started_at).getTime() < STALE_RUN_MS);
  if (live.length) throw new HttpError(409, 'sync_running', `A ${source} synchronisation is already running`);
  for (const r of running) db.prepare("UPDATE sync_runs SET status='failed', finished_at=?, error='abandoned (process restarted?)' WHERE id=?").run(now(), r.id);

  const id = Number(db.prepare("INSERT INTO sync_runs(source,started_at,status) VALUES (?,?, 'running')").run(source, now()).lastInsertRowid);
  audit(db, { userId: actorId, action: 'admin.sync_start', entity: 'sync_run', entityId: String(id), payload: { source } }, clock.now());
  try {
    let stats: SyncStats;
    if (source === 'ddinter') {
      let files: string[];
      if (opts.download) {
        const http = new SafeHttp({ allowedHosts: [hostOf(opts.ddinterBaseUrl ?? 'https://ddinter2.scbdd.com')], timeoutMs: Math.max(d.config.externalHttpTimeoutMs, 60_000) });
        files = await downloadDdinter(d.config.ddinterCsvDir, http, opts.ddinterBaseUrl);
      } else {
        const dir = opts.path ? assertInsideDataDir(d, opts.path) : resolve(d.config.ddinterCsvDir);
        let names: string[];
        try {
          names = readdirSync(dir);
        } catch {
          throw new Error(`DDInter directory not found: ${dir} (run with download=true or place ${DDINTER_FILES[0]} etc. there)`);
        }
        files = names.filter((n) => /\.csv$/i.test(n)).map((n) => resolve(dir, n));
        if (!files.length) throw new Error(`No CSV files in ${dir}`);
      }
      stats = await importDdinter(db, files, { createMissing: opts.createMissing });
      if (opts.replaceDemo) stats.demoRemoved = retireDemoInteractions(db);
    } else if (source === 'drlz') {
      const url = opts.url ?? (!opts.path && opts.text === undefined ? d.config.drlzDatasetUrl : undefined);
      const http = url ? new SafeHttp({ allowedHosts: [hostOf(url)], timeoutMs: Math.max(d.config.externalHttpTimeoutMs, 60_000) }) : undefined;
      stats = await importDrlz(db, { path: opts.path ? assertInsideDataDir(d, opts.path) : undefined, url, text: opts.text, encoding: opts.encoding }, undefined, http);
      if (opts.replaceDemo) stats.demoRemoved = retireDemoDrugs(db);
    } else {
      stats = await mapUnnormalizedDrugs(d);
    }
    // dataset changed -> every cached compatibility result is stale (TC-19, TC-09)
    const changed = stats.added + stats.updated + (stats.demoRemoved ?? 0) > 0;
    const version = changed ? bumpDataVersion(db, clock, source, d.cache) : getDataVersion(db);
    db.prepare("UPDATE sync_runs SET status='success', finished_at=?, rows_added=?, rows_updated=?, rows_skipped=?, stats=? WHERE id=?").run(
      now(), stats.added, stats.updated, stats.skipped, JSON.stringify({ ...stats, dataVersion: version }), id,
    );
  } catch (e: any) {
    if (e instanceof HttpError && e.status === 422) {
      db.prepare("UPDATE sync_runs SET status='failed', finished_at=?, error=? WHERE id=?").run(now(), e.message, id);
      throw e;
    }
    db.prepare("UPDATE sync_runs SET status='failed', finished_at=?, error=? WHERE id=?").run(now(), String(e?.message ?? e).slice(0, 1000), id);
  }
  return runRow(db.prepare('SELECT * FROM sync_runs WHERE id=?').get(id));
}
