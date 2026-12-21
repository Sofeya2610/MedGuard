import { DateTime } from 'luxon';
import { DISCLAIMER_UK } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { HttpError } from '../../core/errors.js';
import { getDataVersion } from '../interaction/data-version.js';
import { computeAdherence } from '../adherence/adherence.js';
import { toCsv } from './csv.js';
import { STATUS_WORD, buildAdherencePdf, buildCoursePdf } from './pdf.js';

const MAX_DAYS = 366;

/** Resolves [from, to) in the patient's zone. Dates are local calendar days; `to` is inclusive. */
export function resolveRange(tz: string, fromQ: string | undefined, toQ: string | undefined, now: Date) {
  const parse = (s: string | undefined, fallback: DateTime) => {
    if (!s) return fallback;
    const dt = /^\d{4}-\d{2}-\d{2}$/.test(s) ? DateTime.fromISO(s, { zone: tz }) : DateTime.fromISO(s, { setZone: false }).setZone(tz);
    if (!dt.isValid) throw new HttpError(422, 'validation_failed', 'Invalid date', [{ path: 'from/to', message: 'invalid date' }]);
    return dt;
  };
  const nowLocal = DateTime.fromMillis(now.getTime(), { zone: tz });
  const from = parse(fromQ, nowLocal.minus({ days: 30 })).startOf('day');
  const toIncl = parse(toQ, nowLocal).startOf('day');
  const toExcl = toIncl.plus({ days: 1 });
  if (toExcl <= from) throw new HttpError(422, 'validation_failed', 'to must not be before from', [{ path: 'to', message: 'to must not be before from' }]);
  if (toExcl.diff(from, 'days').days > MAX_DAYS) throw new HttpError(422, 'validation_failed', `Range must not exceed ${MAX_DAYS} days`, [{ path: 'to', message: 'range too long' }]);
  return { from, toExcl, label: { from: from.toISODate()!, to: toIncl.toISODate()! } };
}

export class ReportService {
  constructor(private readonly d: AppDeps) {}

  private user(id: string) {
    return this.d.db.prepare('SELECT full_name, timezone FROM users WHERE id=?').get(id) as any;
  }

  private events(patientId: string, fromIso: string, toIso: string) {
    return this.d.db
      .prepare(
        `SELECT e.planned_at, e.status, e.taken_at, e.note, d.trade_name, p.dose_amount, p.dose_unit
         FROM intake_events e JOIN schedules s ON s.id=e.schedule_id JOIN prescriptions p ON p.id=s.prescription_id JOIN drugs d ON d.id=p.drug_id
         WHERE e.patient_id=? AND e.planned_at>=? AND e.planned_at<? ORDER BY e.planned_at`,
      )
      .all(patientId, fromIso, toIso) as any[];
  }

  async adherencePdf(patientId: string, fromQ?: string, toQ?: string) {
    const u = this.user(patientId);
    const now = this.d.clock.now();
    const r = resolveRange(u.timezone, fromQ, toQ, now);
    const rows = this.events(patientId, r.from.toUTC().toISO()!, r.toExcl.toUTC().toISO()!);
    // adherence over exactly the report window
    const summary = computeAdherence(
      rows.map((e) => ({ plannedAt: new Date(e.planned_at), graceMinutes: this.graceOf(patientId, e.planned_at), status: e.status, takenAt: e.taken_at ? new Date(e.taken_at) : null })),
      now,
      u.timezone,
    );
    return buildAdherencePdf({
      patientName: u.full_name, tz: u.timezone, from: r.label.from, to: r.label.to, generatedAt: now.toISOString(), dataVersion: getDataVersion(this.d.db),
      summary,
      events: rows.map((e) => ({ plannedAt: e.planned_at, drug: e.trade_name, dose: `${e.dose_amount} ${e.dose_unit}`, status: e.status, takenAt: e.taken_at })),
    });
  }

  private graceOf(patientId: string, plannedAt: string): number {
    const g = this.d.db
      .prepare(
        `SELECT s.grace_minutes g FROM intake_events e JOIN schedules s ON s.id=e.schedule_id WHERE e.patient_id=? AND e.planned_at=? LIMIT 1`,
      )
      .get(patientId, plannedAt) as any;
    return g?.g ?? this.d.config.defaultGraceMinutes;
  }

  intakeCsv(patientId: string, fromQ?: string, toQ?: string): string {
    const u = this.user(patientId);
    const r = resolveRange(u.timezone, fromQ, toQ, this.d.clock.now());
    const rows = this.events(patientId, r.from.toUTC().toISO()!, r.toExcl.toUTC().toISO()!);
    const local = (iso: string | null) => (iso ? DateTime.fromISO(iso, { zone: u.timezone }).toFormat("yyyy-MM-dd'T'HH:mm") : '');
    return toCsv(
      ['planned_local', 'planned_utc', 'drug', 'dose', 'status', 'status_uk', 'taken_local', 'note'],
      rows.map((e) => [local(e.planned_at), e.planned_at, e.trade_name, `${e.dose_amount} ${e.dose_unit}`, e.status, STATUS_WORD[e.status] ?? e.status, local(e.taken_at), e.note ?? '']),
    );
  }

  async coursePdf(patientId: string) {
    const { db, clock } = this.d;
    const u = this.user(patientId);
    const rx = db
      .prepare(
        `SELECT p.id, p.dose_amount, p.dose_unit, p.start_date, p.end_date, p.status, d.trade_name FROM prescriptions p JOIN drugs d ON d.id=p.drug_id
         WHERE p.patient_id=? AND p.status IN ('active','paused') ORDER BY d.trade_name`,
      )
      .all(patientId) as any[];
    const scheds = db.prepare('SELECT time_of_day, days_of_week FROM schedules WHERE prescription_id=? AND active=1 ORDER BY time_of_day');
    const chk = db.prepare('SELECT * FROM compatibility_checks WHERE patient_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(patientId) as any;
    let check = null;
    if (chk) {
      const f = db.prepare('SELECT * FROM compat_findings WHERE check_id=?').all(chk.id) as any[];
      const order = { major: 0, moderate: 1, minor: 2, unknown: 3 } as Record<string, number>;
      f.sort((a, b) => order[a.severity]! - order[b.severity]!);
      const unverified = (JSON.parse(chk.unverified_drugs) as number[]).map((id) => (db.prepare('SELECT trade_name FROM drugs WHERE id=?').get(id) as any)?.trade_name ?? `#${id}`);
      check = {
        createdAt: chk.created_at, maxSeverity: chk.max_severity, dataVersion: chk.data_version, unverified,
        findings: f.map((x) => ({ severity: x.severity, message: x.message, recommendation: x.recommendation, source: x.source, acknowledged: Boolean(x.acknowledged_at) })),
      };
    }
    return buildCoursePdf({
      patientName: u.full_name, tz: u.timezone, generatedAt: clock.now().toISOString(), dataVersion: check?.dataVersion ?? getDataVersion(db),
      prescriptions: rx.map((p) => ({
        drug: p.trade_name, dose: `${p.dose_amount} ${p.dose_unit}`, startDate: p.start_date, endDate: p.end_date, status: p.status,
        schedules: (scheds.all(p.id) as any[]).map((s) => `${s.time_of_day}${JSON.parse(s.days_of_week).length === 7 ? '' : ` (дні: ${JSON.parse(s.days_of_week).join(',')})`}`),
      })),
      check,
    });
  }
}
export { DISCLAIMER_UK };
