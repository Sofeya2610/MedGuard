import type { Db } from '../../db/connection.js';
import type { Clock } from '../../core/clock.js';
import type { TtlCache } from '../../core/cache.js';

export function getDataVersion(db: Db): string {
  const r = db.prepare("SELECT value FROM app_meta WHERE key='data_version'").get() as any;
  return r?.value ?? 'unversioned#0';
}

/** New dataset version 'source@YYYY-MM-DD#n'; cached check results are keyed by version so they all become stale. */
export function bumpDataVersion(db: Db, clock: Clock, source = 'manual', cache?: TtlCache): string {
  const prev = getDataVersion(db);
  const n = Number(/#(\d+)$/.exec(prev)?.[1] ?? 0) + 1;
  const next = `${source}@${clock.now().toISOString().slice(0, 10)}#${n}`;
  db.prepare("INSERT INTO app_meta(key,value) VALUES ('data_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(next);
  cache?.clear();
  return next;
}
