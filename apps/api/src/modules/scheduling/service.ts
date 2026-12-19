import { randomUUID } from 'node:crypto';
import type { ScheduleInputT } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import type { Db } from '../../db/connection.js';
import { HttpError } from '../../core/errors.js';
import { audit } from '../../core/audit.js';
import { occurrencesBetween } from './occurrences.js';

const BACKFILL_MS = 3 * 86_400_000;

/**
 * Creates intake_events for the next `horizonHours` (and back-fills missed slots after downtime, at most 3 days,
 * never before a schedule's effective_from). Idempotent: INSERT OR IGNORE on UNIQUE(schedule_id, planned_at).
 */
export function materializeEvents(db: Db, now: Date, horizonHours = 48, opts: { userId?: string } = {}): { created: number } {
  const rows = db
    .prepare(
      `SELECT s.id, s.time_of_day, s.days_of_week, s.tz, s.effective_from, p.patient_id, p.start_date, p.end_date
       FROM schedules s JOIN prescriptions p ON p.id=s.prescription_id JOIN users u ON u.id=p.patient_id
       WHERE s.active=1 AND p.status='active' AND u.deleted_at IS NULL ${opts.userId ? 'AND p.patient_id=?' : ''}`,
    )
    .all(...(opts.userId ? [opts.userId] : [])) as any[];
  const ins = db.prepare('INSERT OR IGNORE INTO intake_events(id,schedule_id,patient_id,planned_at,status) VALUES (?,?,?,?,?)');
  const to = new Date(now.getTime() + horizonHours * 3600_000);
  let created = 0;
  db.transaction(() => {
    for (const r of rows) {
      const from = new Date(Math.max(now.getTime() - BACKFILL_MS, new Date(r.effective_from).getTime()));
      const occ = occurrencesBetween(
        { timeOfDay: r.time_of_day, daysOfWeek: JSON.parse(r.days_of_week), tz: r.tz },
        from,
        to,
        { startDate: r.start_date, endDate: r.end_date },
      );
      for (const o of occ) created += ins.run(randomUUID(), r.id, r.patient_id, o.toISOString(), 'planned').changes;
    }
  })();
  return { created };
}

/** User changed time zone: keep history, recompute future PLANNED events in the new zone (TC-20). */
export function rescheduleUser(db: Db, userId: string, newTz: string, now: Date): void {
  db.transaction(() => {
    db.prepare(
      `UPDATE schedules SET tz=?, effective_from=? WHERE prescription_id IN (SELECT id FROM prescriptions WHERE patient_id=?) AND active=1`,
    ).run(newTz, now.toISOString(), userId);
    db.prepare("DELETE FROM intake_events WHERE patient_id=? AND status='planned' AND planned_at>?").run(userId, now.toISOString());
  })();
  materializeEvents(db, now, 48, { userId });
}

/** Paused/completed/cancelled courses must not keep future reminders. */
export function dropFuturePlannedForInactive(db: Db, userId: string, now: Date): number {
  return db
    .prepare(
      `DELETE FROM intake_events WHERE patient_id=? AND status='planned' AND planned_at>?
       AND schedule_id IN (SELECT s.id FROM schedules s JOIN prescriptions p ON p.id=s.prescription_id WHERE p.status<>'active' OR s.active=0)`,
    )
    .run(userId, now.toISOString()).changes;
}

export function registerSchedulingListeners(d: AppDeps): void {
  d.events.on('tz-changed', ({ userId, tz }: { userId: string; tz: string }) => rescheduleUser(d.db, userId, tz, d.clock.now()));
  d.events.on('rx-changed', ({ userId }: { userId: string }) => {
    dropFuturePlannedForInactive(d.db, userId, d.clock.now());
    materializeEvents(d.db, d.clock.now(), 48, { userId });
  });
}

const key = (s: { timeOfDay: string; daysOfWeek: number[]; tz: string; graceMinutes: number }) =>
  `${s.timeOfDay}|${[...s.daysOfWeek].sort().join(',')}|${s.tz}|${s.graceMinutes}`;

/** Replaces the schedule set; old schedules are deactivated (history stays), only FUTURE planned events are dropped. */
export function replaceSchedules(d: AppDeps, userId: string, prescriptionId: string, schedules: ScheduleInputT[]) {
  const rx = d.db.prepare('SELECT status FROM prescriptions WHERE id=? AND patient_id=?').get(prescriptionId, userId) as any;
  if (!rx) throw new HttpError(404, 'not_found', 'Prescription not found');
  if (!['active', 'paused'].includes(rx.status)) throw new HttpError(409, 'invalid_transition', 'A finished course cannot be rescheduled');
  const now = d.clock.now().toISOString();
  d.db.transaction(() => {
    const current = d.db.prepare('SELECT * FROM schedules WHERE prescription_id=? AND active=1').all(prescriptionId) as any[];
    const wanted = new Map(schedules.map((s) => [key(s), s]));
    const kept = new Set<string>();
    for (const c of current) {
      const k = key({ timeOfDay: c.time_of_day, daysOfWeek: JSON.parse(c.days_of_week), tz: c.tz, graceMinutes: c.grace_minutes });
      if (wanted.has(k) && !kept.has(k)) {
        kept.add(k);
        continue;
      }
      d.db.prepare('UPDATE schedules SET active=0 WHERE id=?').run(c.id);
      d.db.prepare("DELETE FROM intake_events WHERE schedule_id=? AND status='planned' AND planned_at>?").run(c.id, now);
    }
    const ins = d.db.prepare(
      'INSERT INTO schedules(id,prescription_id,time_of_day,days_of_week,tz,grace_minutes,active,effective_from) VALUES (?,?,?,?,?,?,1,?)',
    );
    for (const [k, s] of wanted) if (!kept.has(k)) ins.run(randomUUID(), prescriptionId, s.timeOfDay, JSON.stringify(s.daysOfWeek), s.tz, s.graceMinutes, now);
    audit(d.db, { userId, action: 'schedule.replace', entity: 'prescription', entityId: prescriptionId, payload: { count: schedules.length } }, d.clock.now());
  })();
  d.events.emit('rx-changed', { userId, prescriptionId });
}
