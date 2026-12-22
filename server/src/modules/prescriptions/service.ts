import { createHash, randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { PrescriptionCreateBody, PrescriptionPatchBody, RxStatus, ScheduleInputT } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { HttpError } from '../../core/errors.js';
import { notifyCourseStatus } from '../notifications/inbox.js';
import { audit } from '../../core/audit.js';
import type { CompatibilityService, ComputedCheck } from '../interaction/service.js';
import { getDrug } from '../catalog/service.js';

type CreateBody = z.infer<typeof PrescriptionCreateBody>;
type PatchBody = z.infer<typeof PrescriptionPatchBody>;

/** Allowed status moves (completed/cancelled are terminal). */
export const RX_TRANSITIONS: Record<RxStatus, RxStatus[]> = {
  active: ['paused', 'completed', 'cancelled'],
  paused: ['active', 'completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export function scheduleRow(r: any) {
  return {
    id: r.id,
    prescriptionId: r.prescription_id,
    timeOfDay: r.time_of_day,
    daysOfWeek: JSON.parse(r.days_of_week) as number[],
    tz: r.tz,
    graceMinutes: r.grace_minutes,
    active: Boolean(r.active),
  };
}

export function prescriptionRow(db: AppDeps['db'], r: any) {
  const schedules = (db.prepare('SELECT * FROM schedules WHERE prescription_id=? ORDER BY time_of_day').all(r.id) as any[]).map(scheduleRow);
  const drug = db.prepare('SELECT trade_name, inn, form, strength FROM drugs WHERE id=?').get(r.drug_id) as any;
  return {
    id: r.id,
    drugId: r.drug_id,
    drugName: drug?.trade_name,
    inn: drug?.inn ?? null,
    form: drug?.form ?? null,
    strength: drug?.strength ?? null,
    doseAmount: r.dose_amount,
    doseUnit: r.dose_unit,
    withFood: Boolean(r.with_food),
    instructions: r.instructions,
    startDate: r.start_date,
    endDate: r.end_date,
    status: r.status as RxStatus,
    createdAt: r.created_at,
    schedules,
  };
}

export class PrescriptionService {
  constructor(
    private readonly d: AppDeps,
    private readonly compat: CompatibilityService,
  ) {}

  private own(userId: string, id: string): any {
    const r = this.d.db.prepare('SELECT * FROM prescriptions WHERE id=? AND patient_id=?').get(id, userId);
    if (!r) throw new HttpError(404, 'not_found', 'Prescription not found');
    return r;
  }

  get(userId: string, id: string) {
    return prescriptionRow(this.d.db, this.own(userId, id));
  }

  list(userId: string, status?: string, page = 1, limit = 50) {
    const where = status ? 'AND status=?' : '';
    const args: any[] = status ? [userId, status] : [userId];
    const total = (this.d.db.prepare(`SELECT count(*) c FROM prescriptions WHERE patient_id=? ${where}`).get(...args) as any).c as number;
    const rows = this.d.db
      .prepare(`SELECT * FROM prescriptions WHERE patient_id=? ${where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`)
      .all(...args, limit, (page - 1) * limit) as any[];
    return { items: rows.map((r) => prescriptionRow(this.d.db, r)), total, page, limit };
  }

  /** Creates course + schedules + compatibility check atomically (BR-02, FR-14, FR-15). */
  async create(userId: string, body: CreateBody, idempotencyKey?: string) {
    const { db, clock } = this.d;
    const reqHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    if (idempotencyKey) {
      const prev = db.prepare('SELECT * FROM idempotency_keys WHERE user_id=? AND key=?').get(userId, idempotencyKey) as any;
      if (prev) {
        if (prev.request_hash !== reqHash) throw new HttpError(409, 'idempotency_key_reused', 'Idempotency-Key was used with a different request');
        return { status: prev.response_status as number, body: JSON.parse(prev.response_body), replayed: true };
      }
    }
    getDrug(db, body.drugId); // 404 if unknown
    const dup = db.prepare("SELECT 1 FROM prescriptions WHERE patient_id=? AND drug_id=? AND status IN ('active','paused')").get(userId, body.drugId);
    if (dup) throw new HttpError(409, 'duplicate_prescription', 'An active course of this drug already exists');

    const computed = await this.compat.computeFull(userId, { extraDrugId: body.drugId });
    const ack = new Set(body.acknowledgedFindingIds);
    const unacked = computed.result.findings.filter((f) => f.severity === 'major' && !ack.has(f.fingerprint!));
    if (unacked.length)
      throw new HttpError(422, 'acknowledge_required', 'Major findings must be acknowledged before saving', undefined, { findings: unacked });
    if (computed.result.unverifiedDrugs.includes(body.drugId) && !body.acknowledgeUnverified)
      throw new HttpError(422, 'acknowledge_unverified_required', 'This drug could not be verified against the interaction database', undefined, {
        unverifiedDrugs: computed.result.unverifiedDrugs,
      });

    const id = randomUUID();
    const nowIso = clock.now().toISOString();
    const out = db.transaction(() => {
      db.prepare(
        `INSERT INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,with_food,instructions,start_date,end_date,status,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,'active',?)`,
      ).run(id, userId, body.drugId, body.doseAmount, body.doseUnit, body.withFood ? 1 : 0, body.instructions ?? null, body.startDate, body.endDate ?? null, nowIso);
      this.insertSchedules(id, body.schedules);
      const check = this.compat.storeCheck(userId, 'add_drug', computed, body.acknowledgedFindingIds);
      audit(db, { userId, action: 'prescription.create', entity: 'prescription', entityId: id, payload: { drugId: body.drugId, unverifiedAcknowledged: body.acknowledgeUnverified } }, clock.now());
      const payload = { prescription: prescriptionRow(db, db.prepare('SELECT * FROM prescriptions WHERE id=?').get(id)), check };
      if (idempotencyKey)
        db.prepare('INSERT INTO idempotency_keys(user_id,key,request_hash,response_status,response_body,created_at) VALUES (?,?,?,?,?,?)').run(
          userId, idempotencyKey, reqHash, 201, JSON.stringify(payload), nowIso,
        );
      return payload;
    })();
    this.d.events.emit('rx-changed', { userId, prescriptionId: id });
    return { status: 201, body: out, replayed: false };
  }

  insertSchedules(prescriptionId: string, schedules: ScheduleInputT[]) {
    const ins = this.d.db.prepare(
      'INSERT INTO schedules(id,prescription_id,time_of_day,days_of_week,tz,grace_minutes,active,effective_from) VALUES (?,?,?,?,?,?,1,?)',
    );
    const now = this.d.clock.now().toISOString();
    for (const s of schedules) ins.run(randomUUID(), prescriptionId, s.timeOfDay, JSON.stringify(s.daysOfWeek), s.tz, s.graceMinutes, now);
  }

  async patch(userId: string, id: string, body: PatchBody) {
    const { db, clock } = this.d;
    const cur = this.own(userId, id);
    if (body.status && body.status !== cur.status && !RX_TRANSITIONS[cur.status as RxStatus].includes(body.status))
      throw new HttpError(409, 'invalid_transition', `Cannot change status from ${cur.status} to ${body.status}`);
    if (['completed', 'cancelled'].includes(cur.status) && Object.keys(body).length)
      throw new HttpError(409, 'invalid_transition', 'A finished course cannot be edited');
    const endDate = body.endDate === undefined ? cur.end_date : body.endDate;
    if (endDate && endDate < cur.start_date) throw new HttpError(422, 'validation_failed', 'endDate must be >= startDate', [{ path: 'endDate', message: 'endDate must be >= startDate' }]);

    const doseChanged =
      (body.doseAmount !== undefined && body.doseAmount !== cur.dose_amount) || (body.doseUnit !== undefined && body.doseUnit !== cur.dose_unit);
    const reactivating = body.status === 'active' && cur.status === 'paused';

    let computed: ComputedCheck | undefined;
    if (doseChanged || reactivating) {
      // re-check the whole course including this drug (it may be paused and so not "active" yet)
      computed = await this.compat.computeFull(userId, { extraDrugId: cur.drug_id });
      const ack = new Set(body.acknowledgedFindingIds ?? []);
      if (reactivating) {
        const unacked = computed.result.findings.filter((f) => f.severity === 'major' && !ack.has(f.fingerprint!));
        if (unacked.length) throw new HttpError(422, 'acknowledge_required', 'Major findings must be acknowledged before resuming', undefined, { findings: unacked });
      }
    }
    const check = db.transaction(() => {
      db.prepare(
        `UPDATE prescriptions SET dose_amount=COALESCE(?,dose_amount), dose_unit=COALESCE(?,dose_unit),
           with_food=COALESCE(?,with_food), status=COALESCE(?,status) WHERE id=?`,
      ).run(body.doseAmount ?? null, body.doseUnit ?? null, body.withFood === undefined ? null : body.withFood ? 1 : 0, body.status ?? null, id);
      if (body.instructions !== undefined) db.prepare('UPDATE prescriptions SET instructions=? WHERE id=?').run(body.instructions, id);
      if (body.endDate !== undefined) db.prepare('UPDATE prescriptions SET end_date=? WHERE id=?').run(body.endDate, id);
      audit(db, { userId, action: body.status ? `prescription.${body.status}` : 'prescription.update', entity: 'prescription', entityId: id, payload: body }, clock.now());
      if (body.status && body.status !== cur.status) notifyCourseStatus(db, userId, id, body.status, clock.now());
      return computed ? this.compat.storeCheck(userId, 'manual', computed, body.acknowledgedFindingIds) : undefined;
    })();
    this.d.events.emit('rx-changed', { userId, prescriptionId: id });
    return { prescription: this.get(userId, id), ...(check ? { check } : {}) };
  }

  /** DELETE = cancel: history (intake events) is preserved. */
  cancel(userId: string, id: string) {
    const cur = this.own(userId, id);
    if (cur.status === 'cancelled') return;
    if (cur.status === 'completed') throw new HttpError(409, 'invalid_transition', 'A completed course cannot be cancelled');
    this.d.db.prepare("UPDATE prescriptions SET status='cancelled' WHERE id=?").run(id);
    notifyCourseStatus(this.d.db, userId, id, 'cancelled', this.d.clock.now());
    audit(this.d.db, { userId, action: 'prescription.cancelled', entity: 'prescription', entityId: id }, this.d.clock.now());
    this.d.events.emit('rx-changed', { userId, prescriptionId: id });
  }
}
