import type { z } from 'zod';
import type { AdminRuleBody, DrugMappingPutBody } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { HttpError } from '../../core/errors.js';
import { audit } from '../../core/audit.js';
import { bumpDataVersion } from '../interaction/data-version.js';
import { canonicalSubstance } from '../catalog/synonyms.js';
import { rebuildSearchIndex } from '../catalog/search.js';
import { isKnownCondition, normalizeConditionCode } from '../catalog/conditions.js';
import { runRow } from './sync/run.js';

export function listSyncRuns(d: AppDeps, page: number, limit: number) {
  const total = (d.db.prepare('SELECT count(*) c FROM sync_runs').get() as any).c as number;
  const rows = d.db.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, (page - 1) * limit) as any[];
  return { items: rows.map(runRow), total, page, limit };
}

/** Drugs whose active substances are unknown or only partly known (unverified in checks) — what an admin maps by hand. */
export function listUnmapped(d: AppDeps, page: number, limit: number) {
  const where = '(normalized=0 OR id NOT IN (SELECT drug_id FROM drug_substances))';
  const total = (d.db.prepare(`SELECT count(*) c FROM drugs WHERE ${where}`).get() as any).c as number;
  const rows = d.db
    .prepare(`SELECT id, trade_name, inn, form, strength, source FROM drugs WHERE ${where} ORDER BY id LIMIT ? OFFSET ?`)
    .all(limit, (page - 1) * limit) as any[];
  return { items: rows.map((r) => ({ id: r.id, tradeName: r.trade_name, inn: r.inn, form: r.form, strength: r.strength, source: r.source })), total, page, limit };
}

function substanceId(d: AppDeps, name: string, create: boolean): number {
  const n = canonicalSubstance(name);
  const row = d.db.prepare('SELECT id FROM active_substances WHERE name=? COLLATE NOCASE OR name_uk=? COLLATE NOCASE').get(n, name.trim()) as any;
  if (row) return row.id;
  if (!create) throw new HttpError(422, 'validation_failed', `Unknown substance: ${name}`, [{ path: 'substance', message: `unknown substance ${name}` }]);
  return Number(d.db.prepare('INSERT INTO active_substances(name) VALUES (?)').run(n).lastInsertRowid);
}

export function putDrugMapping(d: AppDeps, adminId: string, body: z.infer<typeof DrugMappingPutBody>) {
  const drug = d.db.prepare('SELECT id FROM drugs WHERE id=?').get(body.drugId);
  if (!drug) throw new HttpError(404, 'not_found', 'Drug not found');
  d.db.transaction(() => {
    const ids = body.substances.map((s) => substanceId(d, s, true));
    d.db.prepare('DELETE FROM drug_substances WHERE drug_id=?').run(body.drugId);
    for (const id of new Set(ids)) d.db.prepare('INSERT INTO drug_substances(drug_id,substance_id) VALUES (?,?)').run(body.drugId, id);
    d.db.prepare('UPDATE drugs SET normalized=1 WHERE id=?').run(body.drugId);
    audit(d.db, { userId: adminId, action: 'admin.drug_mapping', entity: 'drug', entityId: String(body.drugId), payload: body.substances }, d.clock.now());
  })();
  rebuildSearchIndex(d.db, body.drugId);
  bumpDataVersion(d.db, d.clock, 'manual', d.cache);
  return { drugId: body.drugId, substances: body.substances };
}

export function listRules(d: AppDeps) {
  const inter = d.db
    .prepare(
      `SELECT i.id, i.severity, i.mechanism, i.recommendation, i.source, sa.name a, sb.name b FROM interactions i
       JOIN active_substances sa ON sa.id=i.substance_a_id JOIN active_substances sb ON sb.id=i.substance_b_id WHERE i.source='manual' ORDER BY i.id DESC LIMIT 500`,
    )
    .all() as any[];
  const contra = d.db
    .prepare(
      `SELECT c.id, c.condition_code, c.severity, c.note, c.source, s.name a FROM contraindications c JOIN active_substances s ON s.id=c.substance_id
       WHERE c.source='manual' ORDER BY c.id DESC LIMIT 500`,
    )
    .all() as any[];
  return {
    items: [
      ...inter.map((r) => ({ id: `i-${r.id}`, kind: 'interaction' as const, substanceA: r.a, substanceB: r.b, severity: r.severity, mechanism: r.mechanism, recommendation: r.recommendation, source: r.source })),
      ...contra.map((r) => ({ id: `c-${r.id}`, kind: 'contraindication' as const, substanceA: r.a, conditionCode: r.condition_code, severity: r.severity, note: r.note, source: r.source })),
    ],
  };
}

export function addRule(d: AppDeps, adminId: string, b: z.infer<typeof AdminRuleBody>) {
  let id: string;
  d.db.transaction(() => {
    if (b.kind === 'interaction') {
      if (!b.substanceB) throw new HttpError(422, 'validation_failed', 'substanceB is required', [{ path: 'substanceB', message: 'required' }]);
      const x = substanceId(d, b.substanceA, false);
      const y = substanceId(d, b.substanceB, false);
      if (x === y) throw new HttpError(422, 'validation_failed', 'Substances must differ', [{ path: 'substanceB', message: 'must differ' }]);
      const [a, c] = x < y ? [x, y] : [y, x];
      const r = d.db
        .prepare(
          `INSERT INTO interactions(substance_a_id,substance_b_id,severity,mechanism,recommendation,source,license) VALUES (?,?,?,?,?,'manual','admin')
           ON CONFLICT(substance_a_id,substance_b_id,source) DO UPDATE SET severity=excluded.severity, mechanism=excluded.mechanism, recommendation=excluded.recommendation`,
        )
        .run(a, c, b.severity, b.mechanism ?? null, b.recommendation ?? null);
      const row = d.db.prepare("SELECT id FROM interactions WHERE substance_a_id=? AND substance_b_id=? AND source='manual'").get(a, c) as any;
      id = `i-${row.id ?? r.lastInsertRowid}`;
    } else {
      if (!b.conditionCode) throw new HttpError(422, 'validation_failed', 'conditionCode is required', [{ path: 'conditionCode', message: 'required' }]);
      const code = normalizeConditionCode(b.conditionCode);
      if (!isKnownCondition(d.db, code) && !/^[A-Z]\d{1,2}$/.test(code))
        throw new HttpError(422, 'validation_failed', 'Unknown ICD-10 code', [{ path: 'conditionCode', message: 'unknown ICD-10 code' }]);
      const sid = substanceId(d, b.substanceA, false);
      const r = d.db
        .prepare(`INSERT INTO contraindications(substance_id,condition_code,severity,note,source) VALUES (?,?,?,?, 'manual')`)
        .run(sid, code, b.severity, b.note ?? null);
      id = `c-${r.lastInsertRowid}`;
    }
    audit(d.db, { userId: adminId, action: 'admin.rule_add', entity: 'rule', entityId: id, payload: b }, d.clock.now());
  })();
  bumpDataVersion(d.db, d.clock, 'manual', d.cache);
  return { id: id! };
}

export function deleteRule(d: AppDeps, adminId: string, ruleId: string) {
  const m = /^([ic])-(\d+)$/.exec(ruleId);
  if (!m) throw new HttpError(404, 'not_found', 'Rule not found');
  const table = m[1] === 'i' ? 'interactions' : 'contraindications';
  // only hand-entered rules are deletable; imported data is managed by sync
  const r = d.db.prepare(`DELETE FROM ${table} WHERE id=? AND source='manual'`).run(Number(m[2]));
  if (r.changes === 0) throw new HttpError(404, 'not_found', 'Rule not found or not manual');
  audit(d.db, { userId: adminId, action: 'admin.rule_delete', entity: 'rule', entityId: ruleId }, d.clock.now());
  bumpDataVersion(d.db, d.clock, 'manual', d.cache);
}
