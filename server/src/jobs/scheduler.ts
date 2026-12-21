import type { AppDeps } from '../core/deps.js';
import { materializeEvents } from '../modules/scheduling/service.js';
import { deliverDue, nextRound, planEscalations, planNotifications } from '../modules/notifications/delivery.js';
import { transition } from '../modules/adherence/intake.service.js';
import { purgeDeletedUsers } from '../modules/users/service.js';

export type TickReport = {
  skipped?: true;
  materialized: number;
  reminded: number;
  renotified: number;
  delivered: { sent: number; failed: number; retried: number; skipped: number };
  missed: number;
  escalated: number;
  purged: number;
};

/** Missed doses older than this are not escalated to caregivers (avoid spamming after a long outage). */
const ESCALATION_MAX_LATE_MS = 6 * 3600_000;

type EventRow = { id: string; planned_at: string; status: string; snoozed_until: string | null; grace_minutes: number };

/**
 * In-process scheduler (replaces BullMQ): every tick works only from SQLite state, so a restart simply catches up.
 * Order: materialise -> due reminders -> deliver -> MISSED sweep (+escalations) -> daily purge.
 */
export class Scheduler {
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastPurgeDay = '';

  constructor(private readonly d: AppDeps) {}

  async tick(now: Date = this.d.clock.now()): Promise<TickReport> {
    const empty: TickReport = { materialized: 0, reminded: 0, renotified: 0, delivered: { sent: 0, failed: 0, retried: 0, skipped: 0 }, missed: 0, escalated: 0, purged: 0 };
    if (this.running) return { ...empty, skipped: true }; // re-entrancy guard (double tick)
    this.running = true;
    try {
      const { db } = this.d;
      this.d.metrics.schedulerTicks.inc();
      const rep = empty;
      const nowIso = now.toISOString();

      // 1. materialise upcoming (and back-fill missed) events
      rep.materialized = materializeEvents(db, now).created;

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
        const deadline = new Date(e.planned_at).getTime() + e.grace_minutes * 60_000;
        if (now.getTime() > deadline) continue; // left for the MISSED sweep
        if (e.status === 'snoozed' && (!e.snoozed_until || e.snoozed_until > nowIso)) continue;
        db.transaction(() => {
          const round = e.status === 'snoozed' ? nextRound(db, e.id) : 0;
          planNotifications(db, e.id, now, round);
          transition(db, e.id, 'notified', { now });
        })();
        if (e.status === 'snoozed') rep.renotified++;
        else rep.reminded++;
      }

      // 3. deliver everything due (with retries)
      rep.delivered = await deliverDue(this.d, now);

      // 4. MISSED sweep + caregiver escalation
      const overdue = db
        .prepare(
          `SELECT e.id, e.planned_at, e.status, e.snoozed_until, s.grace_minutes
           FROM intake_events e JOIN schedules s ON s.id=e.schedule_id
           WHERE e.status IN ('planned','notified','snoozed') AND e.planned_at<=?`,
        )
        .all(nowIso) as EventRow[];
      for (const e of overdue) {
        const deadline = new Date(e.planned_at).getTime() + e.grace_minutes * 60_000;
        if (deadline > now.getTime()) continue;
        db.transaction(() => {
          transition(db, e.id, 'missed', { now });
          if (now.getTime() - deadline <= ESCALATION_MAX_LATE_MS) rep.escalated += planEscalations(db, e.id, now);
        })();
        rep.missed++;
      }
      if (rep.escalated > 0) {
        const more = await deliverDue(this.d, now);
        for (const k of ['sent', 'failed', 'retried', 'skipped'] as const) rep.delivered[k] += more[k];
      }

      // 5. daily purge of deleted accounts
      const day = nowIso.slice(0, 10);
      if (day !== this.lastPurgeDay) {
        rep.purged = purgeDeletedUsers(db, now);
        this.lastPurgeDay = day;
      }
      return rep;
    } finally {
      this.running = false;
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
