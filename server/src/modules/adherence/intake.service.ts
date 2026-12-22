import { DateTime } from 'luxon';
import type { IntakeStatus } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import type { Db } from '../../db/connection.js';
import { HttpError } from '../../core/errors.js';
import { audit } from '../../core/audit.js';
import { canTransition, deadlineMs } from './state.js';
import { planCaregiverIntake } from '../notifications/delivery.js';
import { closeDoseReminders, notifyCaregiversDose } from '../notifications/inbox.js';
import { computeAdherence } from './adherence.js';

export type IntakeEventDto = ReturnType<typeof eventDto>;

const EVENT_SQL = `
  SELECT e.id, e.schedule_id, e.patient_id, e.planned_at, e.status, e.taken_at, e.snoozed_until, e.note,
         s.grace_minutes, p.id prescription_id, p.drug_id, p.dose_amount, p.dose_unit, p.with_food,
         d.trade_name, d.inn, d.form, d.strength
  FROM intake_events e JOIN schedules s ON s.id=e.schedule_id JOIN prescriptions p ON p.id=s.prescription_id JOIN drugs d ON d.id=p.drug_id`;

export function eventDto(r: any, now?: Date) {
  const deadline = deadlineMs(r);
  return {
    id: r.id as string,
    plannedAt: r.planned_at as string,
    status: r.status as IntakeStatus,
    takenAt: r.taken_at as string | null,
    snoozedUntil: (r.status === 'snoozed' ? r.snoozed_until : null) as string | null,
    note: r.note as string | null,
    graceMinutes: r.grace_minutes as number,
    deadlineAt: new Date(deadline).toISOString(),
    overdue: now ? ['planned', 'notified', 'snoozed'].includes(r.status) && now.getTime() > new Date(r.planned_at).getTime() : false,
    prescriptionId: r.prescription_id as string,
    drug: { id: r.drug_id as number, name: r.trade_name as string, inn: r.inn as string | null, form: r.form as string | null, strength: r.strength as string | null },
    dose: { amount: r.dose_amount as number, unit: r.dose_unit as string, withFood: Boolean(r.with_food) },
  };
}

export function getEventRow(db: Db, id: string): any {
  return db.prepare(`${EVENT_SQL} WHERE e.id=?`).get(id);
}

/** The single place where an intake event changes status. Illegal moves -> 409 (docx §2.4.4). */
export function transition(
  db: Db,
  eventId: string,
  to: IntakeStatus,
  ctx: { now: Date; snoozeMinutes?: 10 | 30 | 60; note?: string },
) {
  const cur = db.prepare('SELECT status FROM intake_events WHERE id=?').get(eventId) as any;
  if (!cur) throw new HttpError(404, 'not_found', 'Intake event not found');
  if (!canTransition(cur.status, to)) throw new HttpError(409, 'invalid_transition', `Cannot move intake from ${cur.status} to ${to}`);
  const nowIso = ctx.now.toISOString();
  if (to === 'snoozed') {
    if (![10, 30, 60].includes(ctx.snoozeMinutes as number)) throw new HttpError(422, 'validation_failed', 'Snooze must be 10, 30 or 60 minutes');
    db.prepare('UPDATE intake_events SET status=?, snoozed_until=? WHERE id=?').run(to, new Date(ctx.now.getTime() + ctx.snoozeMinutes! * 60_000).toISOString(), eventId);
  } else if (to === 'taken') {
    db.prepare('UPDATE intake_events SET status=?, taken_at=?, snoozed_until=NULL, note=COALESCE(?,note) WHERE id=?').run(to, nowIso, ctx.note ?? null, eventId);
  } else if (to === 'skipped') {
    db.prepare('UPDATE intake_events SET status=?, snoozed_until=NULL, note=COALESCE(?,note) WHERE id=?').run(to, ctx.note ?? null, eventId);
  } else if (to === 'notified') {
    // snoozed_until is kept: it still defines how long the dose may be marked after the repeated reminder
    db.prepare('UPDATE intake_events SET status=? WHERE id=?').run(to, eventId);
  } else {
    db.prepare('UPDATE intake_events SET status=?, snoozed_until=NULL WHERE id=?').run(to, eventId);
  }
  return eventDto(getEventRow(db, eventId), ctx.now);
}

/** User-initiated action (take / snooze / skip) with ownership check; also used by Telegram callbacks. */
export function applyUserAction(
  d: AppDeps,
  userId: string,
  eventId: string,
  action: 'take' | 'snooze' | 'skip',
  o: { minutes?: 10 | 30 | 60; note?: string } = {},
) {
  const own = d.db.prepare('SELECT patient_id FROM intake_events WHERE id=?').get(eventId) as any;
  if (!own || own.patient_id !== userId) throw new HttpError(404, 'not_found', 'Intake event not found');
  const to = (action === 'take' ? 'taken' : action === 'snooze' ? 'snoozed' : 'skipped') as 'taken' | 'snoozed' | 'skipped';
  const now = d.clock.now();
  return d.db.transaction(() => {
    const out = transition(d.db, eventId, to, { now, snoozeMinutes: o.minutes, note: o.note });
    audit(d.db, { userId, action: `intake.${action}`, entity: 'intake_event', entityId: eventId }, now);
    closeDoseReminders(d.db, eventId, now);
    if (to !== 'snoozed') {
      // the result is final, so the caregiver learns about it; a snooze is not a result yet
      notifyCaregiversDose(d.db, eventId, to, now);
      planCaregiverIntake(d.db, eventId, to, now); // sent by the next scheduler tick
    }
    return out;
  })();
}

export function listToday(d: AppDeps, userId: string) {
  const now = d.clock.now();
  const tz = (d.db.prepare('SELECT timezone FROM users WHERE id=?').get(userId) as any).timezone as string;
  const start = DateTime.fromMillis(now.getTime(), { zone: tz }).startOf('day');
  const rows = d.db
    .prepare(`${EVENT_SQL} WHERE e.patient_id=? AND e.planned_at>=? AND e.planned_at<? ORDER BY e.planned_at`)
    .all(userId, start.toUTC().toISO(), start.plus({ days: 1 }).toUTC().toISO()) as any[];
  return { date: start.toISODate(), timezone: tz, items: rows.map((r) => eventDto(r, now)) };
}

export function listIntake(db: Db, userId: string, q: { from?: string; to?: string; drugId?: number; page: number; limit: number }, now: Date) {
  const where = ['e.patient_id=?'];
  const args: any[] = [userId];
  if (q.from) {
    where.push('e.planned_at>=?');
    args.push(q.from);
  }
  if (q.to) {
    where.push('e.planned_at<?');
    args.push(q.to);
  }
  if (q.drugId) {
    where.push('p.drug_id=?');
    args.push(q.drugId);
  }
  const base = `FROM intake_events e JOIN schedules s ON s.id=e.schedule_id JOIN prescriptions p ON p.id=s.prescription_id WHERE ${where.join(' AND ')}`;
  const total = (db.prepare(`SELECT count(*) c ${base}`).get(...args) as any).c as number;
  const rows = db
    .prepare(`${EVENT_SQL} WHERE ${where.join(' AND ')} ORDER BY e.planned_at DESC LIMIT ? OFFSET ?`)
    .all(...args, q.limit, (q.page - 1) * q.limit) as any[];
  return { items: rows.map((r) => eventDto(r, now)), total, page: q.page, limit: q.limit };
}

export function adherenceFor(d: Pick<AppDeps, 'db' | 'clock'>, userId: string, days: number, drugId?: number) {
  const now = d.clock.now();
  const from = new Date(now.getTime() - days * 86_400_000).toISOString();
  const tz = (d.db.prepare('SELECT timezone FROM users WHERE id=?').get(userId) as any)?.timezone ?? 'UTC';
  const rows = d.db
    .prepare(
      `SELECT e.planned_at, e.status, e.taken_at, s.grace_minutes FROM intake_events e JOIN schedules s ON s.id=e.schedule_id
       JOIN prescriptions p ON p.id=s.prescription_id WHERE e.patient_id=? AND e.planned_at>=? AND e.planned_at<=? ${drugId ? 'AND p.drug_id=?' : ''}`,
    )
    .all(...(drugId ? [userId, from, now.toISOString(), drugId] : [userId, from, now.toISOString()])) as any[];
  const res = computeAdherence(
    rows.map((r) => ({ plannedAt: new Date(r.planned_at), graceMinutes: r.grace_minutes, status: r.status, takenAt: r.taken_at ? new Date(r.taken_at) : null })),
    now,
    tz,
  );
  return { days, ...res };
}
