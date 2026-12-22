import { DateTime } from 'luxon';
import type { AppDeps } from '../core/deps.js';
import { materializeEvents } from '../modules/scheduling/service.js';
import { deliverDue, nextRound, planEscalations, planNotifications } from '../modules/notifications/delivery.js';
import { transition } from '../modules/adherence/intake.service.js';
import { deadlineMs } from '../modules/adherence/state.js';
import { addInbox, notifyCaregiversDose, notifyPatientDose, purgeInbox } from '../modules/notifications/inbox.js';
import { purgeDeletedUsers } from '../modules/users/service.js';

export type TickReport = {
  skipped?: true;
  materialized: number;
  upcoming: number;
  lastCalls: number;
  reminded: number;
  renotified: number;
  delivered: { sent: number; failed: number; retried: number; skipped: number };
  missed: number;
  escalated: number;
  purged: number;
};

/** Missed doses older than this are not escalated to caregivers (avoid spamming after a long outage). */
const ESCALATION_MAX_LATE_MS = 6 * 3600_000;
/** The in-app feed is quiet, so after an outage it is filled for a longer period. */
const FEED_MAX_LATE_MS = 24 * 3600_000;
/** "In an hour": the advance reminder. */
export const UPCOMING_LEAD_MS = 60 * 60_000;
/** A dose added minutes before its time gets only the reminder at the time itself. */
const UPCOMING_MIN_LEFT_MS = 10 * 60_000;
/** The final reminder to the patient, before the dose is reported as missed. */
export const LAST_CALL_MS = 15 * 60_000;
const LAST_CALL_MIN_GRACE = 30;
/** After a restart the main reminder may itself be late; do not send both at once. */
const LAST_CALL_AFTER_DUE_MS = 10 * 60_000;

type EventRow = { id: string; planned_at: string; status: string; snoozed_until: string | null; grace_minutes: number };

/**
 * In-process scheduler (replaces BullMQ): every tick works only from SQLite state, so a restart simply catches up.
 * Order: materialise -> one hour before -> due reminders -> last call -> deliver -> MISSED sweep (+escalations) -> ended courses -> daily purge.
 */
export class Scheduler {
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastPurgeDay = '';

  constructor(private readonly d: AppDeps) {}

  async tick(now: Date = this.d.clock.now()): Promise<TickReport> {
    const empty: TickReport = { materialized: 0, upcoming: 0, lastCalls: 0, reminded: 0, renotified: 0, delivered: { sent: 0, failed: 0, retried: 0, skipped: 0 }, missed: 0, escalated: 0, purged: 0 };
    if (this.running) return { ...empty, skipped: true }; // re-entrancy guard (double tick)
    this.running = true;
    try {
      const { db } = this.d;
      this.d.metrics.schedulerTicks.inc();
      const rep = empty;
      const nowIso = now.toISOString();

      // 1. materialise upcoming (and back-fill missed) events
      rep.materialized = materializeEvents(db, now).created;

      // 1a. advance reminder one hour before the dose (the event itself stays `planned`)
      const soon = db
        .prepare(
          `SELECT e.id FROM intake_events e JOIN schedules s ON s.id=e.schedule_id JOIN prescriptions p ON p.id=s.prescription_id JOIN users u ON u.id=e.patient_id
           WHERE e.status='planned' AND e.planned_at>? AND e.planned_at<=? AND p.status='active' AND u.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM inbox_notifications n WHERE n.event_id=e.id AND n.kind='dose_upcoming')`,
        )
        .all(new Date(now.getTime() + UPCOMING_MIN_LEFT_MS).toISOString(), new Date(now.getTime() + UPCOMING_LEAD_MS).toISOString()) as { id: string }[];
      for (const e of soon) {
        db.transaction(() => {
          if (!notifyPatientDose(db, e.id, 'dose_upcoming', now)) return;
          planNotifications(db, e.id, now, 0, 'upcoming');
          rep.upcoming++;
        })();
      }

      // 2. due reminders — only inside the grace window (never hours late)
      const open = db
        .prepare(
          `SELECT e.id, e.planned_at, e.status, e.snoozed_until, s.grace_minutes
           FROM intake_events e JOIN schedules s ON s.id=e.schedule_id JOIN prescriptions p ON p.id=s.prescription_id
           JOIN users u ON u.id=e.patient_id
           WHERE e.status IN ('planned','snoozed') AND e.planned_at<=? AND p.status='active' AND u.deleted_at IS NULL`,
        )
        .all(nowIso) as EventRow[];
      for (const e of open) {
        if (now.getTime() > deadlineMs(e)) continue; // left for the MISSED sweep
        if (e.status === 'snoozed' && (!e.snoozed_until || e.snoozed_until > nowIso)) continue;
        db.transaction(() => {
          const round = e.status === 'snoozed' ? nextRound(db, e.id) : 0;
          planNotifications(db, e.id, now, round);
          notifyPatientDose(db, e.id, 'dose_due', now, e.status === 'snoozed' ? now.getTime() : 0);
          transition(db, e.id, 'notified', { now });
        })();
        if (e.status === 'snoozed') rep.renotified++;
        else rep.reminded++;
      }

      // 2a. last call: the window is about to close and the dose is still not marked
      const waiting = db
        .prepare(
          `SELECT e.id, e.planned_at, e.status, e.snoozed_until, s.grace_minutes
           FROM intake_events e JOIN schedules s ON s.id=e.schedule_id JOIN prescriptions p ON p.id=s.prescription_id JOIN users u ON u.id=e.patient_id
           WHERE e.status='notified' AND s.grace_minutes>=? AND p.status='active' AND u.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM inbox_notifications n WHERE n.event_id=e.id AND n.kind='dose_last_call')
             AND NOT EXISTS (SELECT 1 FROM inbox_notifications n WHERE n.event_id=e.id AND n.kind='dose_due' AND n.created_at>?)`,
        )
        .all(LAST_CALL_MIN_GRACE, new Date(now.getTime() - LAST_CALL_AFTER_DUE_MS).toISOString()) as EventRow[];
      for (const e of waiting) {
        const left = deadlineMs(e) - now.getTime();
        if (left <= 0 || left > LAST_CALL_MS) continue;
        db.transaction(() => {
          if (!notifyPatientDose(db, e.id, 'dose_last_call', now)) return;
          planNotifications(db, e.id, now, 0, 'last_call');
          rep.lastCalls++;
        })();
      }

      // 3. deliver everything due (with retries)
      rep.delivered = await deliverDue(this.d, now);

      // 4. MISSED sweep + caregiver escalation
      const overdue = db
        .prepare(
          `SELECT e.id, e.planned_at, e.status, e.snoozed_until, s.grace_minutes, p.status rx_status
           FROM intake_events e JOIN schedules s ON s.id=e.schedule_id JOIN prescriptions p ON p.id=s.prescription_id
           WHERE e.status IN ('planned','notified','snoozed') AND e.planned_at<=?`,
        )
        .all(nowIso) as (EventRow & { rx_status: string })[];
      for (const e of overdue) {
        const deadline = deadlineMs(e);
        if (deadline > now.getTime()) continue;
        db.transaction(() => {
          transition(db, e.id, 'missed', { now });
          // a paused or finished course is not a forgotten dose: nobody is alarmed
          if (e.rx_status !== 'active') return;
          const late = now.getTime() - deadline;
          if (late <= FEED_MAX_LATE_MS) {
            notifyPatientDose(db, e.id, 'dose_missed', now);
            notifyCaregiversDose(db, e.id, 'missed', now);
          }
          if (late <= ESCALATION_MAX_LATE_MS) rep.escalated += planEscalations(db, e.id, now);
        })();
        rep.missed++;
      }
      if (rep.escalated > 0) {
        const more = await deliverDue(this.d, now);
        for (const k of ['sent', 'failed', 'retried', 'skipped'] as const) rep.delivered[k] += more[k];
      }

      // 5. courses whose end date has passed: remind the patient once
      this.notifyEndedCourses(now);

      // 6. daily purge of deleted accounts and old feed items
      const day = nowIso.slice(0, 10);
      if (day !== this.lastPurgeDay) {
        rep.purged = purgeDeletedUsers(db, now);
        purgeInbox(db, now);
        this.lastPurgeDay = day;
      }
      return rep;
    } finally {
      this.running = false;
    }
  }

  private notifyEndedCourses(now: Date): void {
    const { db } = this.d;
    const rows = db
      .prepare(
        `SELECT p.id, p.patient_id, p.end_date, u.timezone, d.trade_name FROM prescriptions p JOIN users u ON u.id=p.patient_id JOIN drugs d ON d.id=p.drug_id
         WHERE p.status='active' AND p.end_date IS NOT NULL AND p.end_date>=? AND u.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM consents c WHERE c.user_id=p.patient_id AND c.type='health_data' AND c.revoked_at IS NULL)`,
      )
      .all(new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10)) as any[];
    for (const r of rows) {
      const today = DateTime.fromMillis(now.getTime(), { zone: r.timezone }).toISODate()!;
      if (r.end_date >= today) continue; // the last day is not over yet for this patient
      addInbox(
        db,
        { userId: r.patient_id, kind: 'course_ended', key: `course_ended:${r.id}:${r.end_date}`, patientId: r.patient_id, data: { drug: r.trade_name, prescriptionId: r.id, endDate: r.end_date } },
        now,
      );
    }
  }

  /** First tick runs immediately (catch-up after a restart), then every SCHEDULER_TICK_SECONDS. */
  start(): void {
    if (this.timer) return;
    const run = () => this.tick().catch((e) => this.d.logger.error({ err: e }, 'scheduler tick failed'));
    void run();
    this.timer = setInterval(run, this.d.config.schedulerTickSeconds * 1000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
