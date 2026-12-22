import { randomUUID } from 'node:crypto';
import { DISCLAIMER_UK, compareSeverityDesc, maxSeverity, type CheckResult, type CheckTrigger, type Finding } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import type { Db } from '../../db/connection.js';
import { HttpError } from '../../core/errors.js';
import { audit } from '../../core/audit.js';
import { normalizeDrugToSubstances, substanceIdsOfDrug } from '../catalog/service.js';
import { cacheKey, evaluate, type RuleLookup } from './engine.js';
import { getDataVersion } from './data-version.js';

/** SQLite-backed rules: ONE query for all pairs, ONE for contraindications. */
export function sqliteRules(db: Db): RuleLookup {
  return {
    interactions(pairs) {
      if (!pairs.length) return [];
      const values = pairs.map(() => '(?,?)').join(',');
      const rows = db
        .prepare(
          `WITH p(a,b) AS (VALUES ${values})
           SELECT i.id, i.substance_a_id a, i.substance_b_id b, i.severity, i.mechanism, i.recommendation, i.source,
                  sa.name aName, sb.name bName
           FROM interactions i JOIN p ON i.substance_a_id=p.a AND i.substance_b_id=p.b
           JOIN active_substances sa ON sa.id=i.substance_a_id JOIN active_substances sb ON sb.id=i.substance_b_id`,
        )
        .all(...pairs.flat()) as any[];
      return rows.map((r) => ({ ...r, mechanism: r.mechanism ?? undefined, recommendation: r.recommendation ?? undefined }));
    },
    contraindications(ids) {
      if (!ids.length) return [];
      const rows = db
        .prepare(
          `SELECT c.id, c.substance_id substanceId, c.condition_code conditionCode, c.severity, c.note, c.source, s.name substanceName
           FROM contraindications c JOIN active_substances s ON s.id=c.substance_id
           WHERE c.substance_id IN (${ids.map(() => '?').join(',')})`,
        )
        .all(...ids) as any[];
      return rows.map((r) => ({ ...r, note: r.note ?? undefined }));
    },
  };
}

/** verified=false: some ingredient is unknown or absent from the interaction dataset, so the check cannot be complete. */
type DrugCtx = { drugId: number; substances: number[]; verified: boolean };
export type ComputedCheck = { result: CheckResult; inputHash: string };

export class CompatibilityService {
  constructor(
    private readonly d: Pick<AppDeps, 'db' | 'cache' | 'clock' | 'rxnorm'>,
    private readonly rules: RuleLookup = sqliteRules(d.db),
  ) {}

  private conditionsOf(userId: string): string[] {
    const p = this.d.db.prepare('SELECT conditions FROM patient_profiles WHERE user_id=?').get(userId) as any;
    return p ? (JSON.parse(p.conditions) as string[]) : [];
  }

  private context(drugId: number, substances: number[]): DrugCtx {
    const { db } = this.d;
    const known = substances.length > 0 && Boolean(db.prepare('SELECT 1 FROM drugs WHERE id=? AND normalized=1').get(drugId));
    if (!known || !db.prepare("SELECT 1 FROM interactions WHERE source='ddinter' LIMIT 1").get()) return { drugId, substances, verified: known };
    const uncovered = db
      .prepare(
        `SELECT 1 FROM active_substances s WHERE s.id IN (${substances.map(() => '?').join(',')}) AND s.ddinter_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM interactions i WHERE i.substance_a_id=s.id)
         AND NOT EXISTS (SELECT 1 FROM interactions i WHERE i.substance_b_id=s.id) LIMIT 1`,
      )
      .get(...substances);
    return { drugId, substances, verified: !uncovered };
  }

  private activeDrugs(userId: string, excludePrescriptionId?: string): DrugCtx[] {
    const rows = this.d.db
      .prepare(`SELECT drug_id FROM prescriptions WHERE patient_id=? AND status='active' ${excludePrescriptionId ? 'AND id<>?' : ''}`)
      .all(...(excludePrescriptionId ? [userId, excludePrescriptionId] : [userId])) as any[];
    const seen = new Set<number>();
    const out: DrugCtx[] = [];
    for (const r of rows) {
      if (seen.has(r.drug_id)) continue; // two prescriptions of the same drug are one drug for the check
      seen.add(r.drug_id);
      out.push(this.context(r.drug_id, substanceIdsOfDrug(this.d.db, r.drug_id)));
    }
    return out;
  }

  private async resolveDrug(drugId: number): Promise<{ ctx: DrugCtx; degraded: boolean }> {
    const exists = this.d.db.prepare('SELECT 1 FROM drugs WHERE id=?').get(drugId);
    if (!exists) throw new HttpError(404, 'not_found', 'Drug not found');
    const n = await normalizeDrugToSubstances(this.d.db, this.d.rxnorm, drugId);
    return { ctx: this.context(drugId, n.substanceIds), degraded: n.degraded };
  }

  private result(findings: Finding[], unverified: number[], dataVersion: string, degraded: boolean): CheckResult {
    return {
      maxSeverity: maxSeverity(findings.map((f) => f.severity)),
      findings,
      dataVersion,
      disclaimer: DISCLAIMER_UK,
      ...(degraded ? { degraded: true } : {}),
      unverifiedDrugs: unverified,
    };
  }

  /** Pre-save check of a candidate drug against the user's active course. Writes nothing. */
  async preview(userId: string, drugId: number, opts: { excludePrescriptionId?: string } = {}): Promise<CheckResult & { cached?: boolean }> {
    const { ctx: cand, degraded } = await this.resolveDrug(drugId);
    const active = this.activeDrugs(userId, opts.excludePrescriptionId);
    const conditions = this.conditionsOf(userId);
    const dataVersion = getDataVersion(this.d.db);
    const key = cacheKey(
      [`n:${cand.drugId}:${cand.substances.join(',')}`, ...active.map((a) => `a:${a.drugId}:${a.substances.join(',')}`)],
      conditions,
      dataVersion,
    );
    const hit = this.d.cache.get(key) as CheckResult | undefined;
    if (hit) return { ...hit, cached: true };
    const unverified = [cand, ...active].filter((x) => !x.verified).map((x) => x.drugId);
    const findings = cand.substances.length
      ? evaluate(
          { newSubstances: cand.substances, newDrugId: cand.drugId, active: active.filter((a) => a.substances.length), conditions },
          this.rules,
        )
      : [];
    const res = this.result(findings, [...new Set(unverified)], dataVersion, degraded);
    // never cache a degraded answer: the external service may recover
    if (!degraded) this.d.cache.set(key, res);
    return res;
  }

  /** Computes (no writes) a full pairwise check of the active course, optionally plus a candidate drug. */
  async computeFull(userId: string, opts: { extraDrugId?: number; excludePrescriptionId?: string } = {}): Promise<ComputedCheck> {
    let degraded = false;
    const drugs = this.activeDrugs(userId, opts.excludePrescriptionId);
    if (opts.extraDrugId !== undefined && !drugs.some((x) => x.drugId === opts.extraDrugId)) {
      const r = await this.resolveDrug(opts.extraDrugId);
      degraded = r.degraded;
      drugs.push(r.ctx);
    }
    const conditions = this.conditionsOf(userId);
    const dataVersion = getDataVersion(this.d.db);
    const findings: Finding[] = [];
    drugs.forEach((drug, i) => {
      if (!drug.substances.length) return;
      findings.push(
        ...evaluate(
          { newSubstances: drug.substances, newDrugId: drug.drugId, active: drugs.slice(i + 1).filter((x) => x.substances.length), conditions },
          this.rules,
        ),
      );
    });
    const unique = new Map(findings.map((f) => [f.fingerprint!, f]));
    const unverified = drugs.filter((x) => !x.verified).map((x) => x.drugId);
    const result = this.result(sortBySeverity([...unique.values()]), unverified, dataVersion, degraded);
    const inputHash = cacheKey(drugs.map((x) => `d:${x.drugId}:${x.substances.join(',')}`), conditions, dataVersion);
    return { result, inputHash };
  }

  /** Persists a computed check + snapshot findings. Synchronous, so it can join an outer transaction. */
  storeCheck(userId: string, trigger: CheckTrigger, c: ComputedCheck, ackFingerprints: string[] = []): { checkId: string } & CheckResult {
    const { result, inputHash } = c;
    const checkId = randomUUID();
    const nowIso = this.d.clock.now().toISOString();
    const ack = new Set(ackFingerprints);
    const findings = result.findings.map((f) => ({ ...f }));
    this.d.db.transaction(() => {
      this.d.db
        .prepare(
          `INSERT INTO compatibility_checks(id,patient_id,trigger,max_severity,input_hash,data_version,unverified_drugs,created_at)
           VALUES (?,?,?,?,?,?,?,?)`,
        )
        .run(checkId, userId, trigger, result.maxSeverity, inputHash, result.dataVersion, JSON.stringify(result.unverifiedDrugs), nowIso);
      const ins = this.d.db.prepare(
        `INSERT INTO compat_findings(id,check_id,kind,interaction_id,contra_id,drug_a_id,drug_b_id,severity,message,mechanism,recommendation,source,acknowledged_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      );
      for (const f of findings) {
        f.id = randomUUID();
        const acked = ack.has(f.fingerprint!);
        f.acknowledgedAt = acked ? nowIso : null;
        ins.run(f.id, checkId, f.kind, f.interactionId ?? null, f.contraId ?? null, f.drugA ?? null, f.drugB ?? null, f.severity, f.message, f.mechanism ?? null, f.recommendation ?? null, f.source, f.acknowledgedAt);
        if (acked) audit(this.d.db, { userId, action: 'finding.acknowledge', entity: 'compat_finding', entityId: f.id, payload: { severity: f.severity } }, this.d.clock.now());
      }
    })();
    return { checkId, ...result, findings };
  }

  async runFull(
    userId: string,
    trigger: CheckTrigger,
    opts: { acknowledgedFingerprints?: string[]; extraDrugId?: number; excludePrescriptionId?: string } = {},
  ): Promise<{ checkId: string } & CheckResult> {
    const computed = await this.computeFull(userId, opts);
    return this.storeCheck(userId, trigger, computed, opts.acknowledgedFingerprints);
  }

  acknowledge(userId: string, findingId: string): Finding {
    const row = this.d.db
      .prepare(
        `SELECT f.*, c.patient_id FROM compat_findings f JOIN compatibility_checks c ON c.id=f.check_id WHERE f.id=?`,
      )
      .get(findingId) as any;
    if (!row || row.patient_id !== userId) throw new HttpError(404, 'not_found', 'Finding not found');
    const now = this.d.clock.now().toISOString();
    this.d.db.prepare('UPDATE compat_findings SET acknowledged_at=COALESCE(acknowledged_at,?) WHERE id=?').run(now, findingId);
    audit(this.d.db, { userId, action: 'finding.acknowledge', entity: 'compat_finding', entityId: findingId, payload: { severity: row.severity } }, this.d.clock.now());
    return rowToFinding({ ...row, acknowledged_at: row.acknowledged_at ?? now });
  }
}

function sortBySeverity(f: Finding[]): Finding[] {
  return [...f].sort((a, b) => compareSeverityDesc(a.severity, b.severity));
}

export function rowToFinding(r: any): Finding {
  return {
    id: r.id,
    kind: r.kind,
    severity: r.severity,
    drugA: r.drug_a_id ?? undefined,
    drugB: r.drug_b_id ?? undefined,
    interactionId: r.interaction_id ?? undefined,
    contraId: r.contra_id ?? undefined,
    message: r.message,
    mechanism: r.mechanism ?? undefined,
    recommendation: r.recommendation ?? undefined,
    source: r.source,
    acknowledgedAt: r.acknowledged_at ?? null,
  };
}

export function listChecks(db: Db, userId: string, page: number, limit: number) {
  const total = (db.prepare('SELECT count(*) c FROM compatibility_checks WHERE patient_id=?').get(userId) as any).c as number;
  const rows = db
    .prepare(
      `SELECT c.id, c.trigger, c.max_severity, c.data_version, c.created_at,
              (SELECT count(*) FROM compat_findings f WHERE f.check_id=c.id) findings
       FROM compatibility_checks c WHERE c.patient_id=? ORDER BY c.created_at DESC, c.rowid DESC LIMIT ? OFFSET ?`,
    )
    .all(userId, limit, (page - 1) * limit) as any[];
  return {
    items: rows.map((r) => ({ id: r.id, trigger: r.trigger, maxSeverity: r.max_severity, dataVersion: r.data_version, createdAt: r.created_at, findingsCount: r.findings })),
    total,
    page,
    limit,
  };
}

export function getCheck(db: Db, userId: string, checkId: string) {
  const c = db.prepare('SELECT * FROM compatibility_checks WHERE id=? AND patient_id=?').get(checkId, userId) as any;
  if (!c) throw new HttpError(404, 'not_found', 'Check not found');
  const f = db.prepare('SELECT * FROM compat_findings WHERE check_id=?').all(checkId) as any[];
  const findings = sortBySeverity(f.map(rowToFinding));
  return {
    checkId: c.id,
    trigger: c.trigger,
    createdAt: c.created_at,
    maxSeverity: c.max_severity,
    findings,
    dataVersion: c.data_version,
    disclaimer: DISCLAIMER_UK,
    unverifiedDrugs: JSON.parse(c.unverified_drugs) as number[],
  };
}
