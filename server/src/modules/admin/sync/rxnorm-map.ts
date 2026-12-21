import type { AppDeps } from '../../../core/deps.js';
import { normalizeDrugToSubstances } from '../../catalog/service.js';
import type { SyncStats } from './types.js';

/** Tries to link still-unnormalised drugs to active substances through RxNorm (throttled by the client). */
export async function mapUnnormalizedDrugs(d: Pick<AppDeps, 'db' | 'rxnorm'>, limit = 200): Promise<SyncStats> {
  const stats: SyncStats = { added: 0, updated: 0, skipped: 0, invalid: 0, unmatchedNames: [], coveragePercent: 0 };
  const rows = d.db
    .prepare(
      `SELECT id, inn FROM drugs WHERE inn IS NOT NULL AND inn<>'' AND id NOT IN (SELECT drug_id FROM drug_substances) ORDER BY id LIMIT ?`,
    )
    .all(limit) as any[];
  for (const r of rows) {
    const out = await normalizeDrugToSubstances(d.db, d.rxnorm, r.id);
    if (out.normalized) stats.updated++;
    else {
      stats.skipped++;
      stats.unmatchedNames.push(r.inn);
    }
  }
  stats.coveragePercent = rows.length ? Math.round((stats.updated / rows.length) * 10000) / 100 : 0;
  return stats;
}
