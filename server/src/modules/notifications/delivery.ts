import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import type { AppDeps } from '../../core/deps.js';
import type { Db } from '../../db/connection.js';
import { getConsent } from '../../core/consent.js';
import { PermanentDeliveryError } from '../../integrations/webpush.js';
import { signActionToken } from './action-token.js';
import { deadlineMs } from '../adherence/state.js';
import { caregiversOf } from './inbox.js';

export const MAX_ATTEMPTS = 5;
const LEASE_MS = 2 * 60_000;
const BATCH = 500;
export const OPEN_STATUSES = ['planned', 'notified', 'snoozed'];

/** 30 s · 2^(attempt-1), attempt 1..5 -> 30, 60, 120, 240, 480 s. */
export function backoffMs(attempt: number): number {
  const a = Math.min(Math.max(Math.trunc(attempt), 1), MAX_ATTEMPTS);
  return 30_000 * 2 ** (a - 1);
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

/** Quiet-hours check in the user's zone; ranges may cross midnight (22:00–07:00). */
export function isQuiet(ch: { quietFrom?: string | null; quietTo?: string | null }, at: Date, tz: string): boolean {
  if (!ch.quietFrom || !ch.quietTo) return false;
  const from = toMin(ch.quietFrom);
  const to = toMin(ch.quietTo);
  if (from === to) return false;
  const local = DateTime.fromMillis(at.getTime(), { zone: tz });
  const t = local.hour * 60 + local.minute;
  return from < to ? t >= from && t < to : t >= from || t < to;
}

function eligibleChannels(db: Db, userId: string, now: Date) {
  const u = db.prepare('SELECT timezone FROM users WHERE id=? AND deleted_at IS NULL').get(userId) as any;
  if (!u) return [];
  const chans = db.prepare('SELECT * FROM notification_channels WHERE user_id=? AND enabled=1 AND verified=1').all(userId) as any[];
  return chans.filter((c) => !isQuiet({ quietFrom: c.quiet_from, quietTo: c.quiet_to }, now, u.timezone));
}

const insNotif = (db: Db) =>
  db.prepare(
    `INSERT OR IGNORE INTO notifications(id,event_id,channel_id,recipient_user_id,kind,round,status,attempts,next_attempt_at,created_at)
     VALUES (?,?,?,?,?,?,'queued',0,?,?)`,
  );

/** Next reminder round for an event (0 for the first notification, +1 after each snooze). */
export function nextRound(db: Db, eventId: string): number {
  const r = db.prepare("SELECT MAX(round) m FROM notifications WHERE event_id=? AND kind='reminder'").get(eventId) as any;
  return r.m === null || r.m === undefined ? 0 : r.m + 1;
}

/** Queues reminder rows for the patient's eligible channels. Consent revoked (BR-09) / deleted user => nothing. */
export function planNotifications(db: Db, eventId: string, now: Date, round = 0, kind: 'upcoming' | 'reminder' | 'last_call' = 'reminder'): number {
  const ev = db.prepare('SELECT patient_id FROM intake_events WHERE id=?').get(eventId) as any;
  if (!ev || !getConsent(db, ev.patient_id, 'health_data')) return 0;
  const ins = insNotif(db);
  let n = 0;
  for (const c of eligibleChannels(db, ev.patient_id, now)) {
    n += ins.run(randomUUID(), eventId, c.id, ev.patient_id, kind, round, now.toISOString(), now.toISOString()).changes;
  }
  return n;
}

/** Missed-dose escalation to caregivers with an ACCEPTED link and receive_missed_alerts (BR-07, FR-41). */
export function planEscalations(db: Db, eventId: string, now: Date): number {
  const ev = db.prepare('SELECT patient_id FROM intake_events WHERE id=?').get(eventId) as any;
  if (!ev || !getConsent(db, ev.patient_id, 'health_data')) return 0;
  const ins = insNotif(db);
  let n = 0;
  for (const { caregiverId } of caregiversOf(db, ev.patient_id, 'missed')) {
    for (const c of eligibleChannels(db, caregiverId, now)) {
      n += ins.run(randomUUID(), eventId, c.id, caregiverId, 'escalation', 0, now.toISOString(), now.toISOString()).changes;
    }
  }
  return n;
}

/** Taken / skipped doses for caregivers. Routine "taken" news is not mailed: several letters a day would bury the alerts. */
export function planCaregiverIntake(db: Db, eventId: string, kind: 'taken' | 'skipped', now: Date): number {
  const ev = db.prepare('SELECT patient_id FROM intake_events WHERE id=?').get(eventId) as any;
  if (!ev || !getConsent(db, ev.patient_id, 'health_data')) return 0;
  const ins = insNotif(db);
  let n = 0;
  for (const { caregiverId } of caregiversOf(db, ev.patient_id, 'intake')) {
    for (const c of eligibleChannels(db, caregiverId, now)) {
      if (kind === 'taken' && c.type === 'email') continue;
      n += ins.run(randomUUID(), eventId, c.id, caregiverId, kind, 0, now.toISOString(), now.toISOString()).changes;
    }
  }
  return n;
}

type Row = {
  id: string; event_id: string; kind: 'upcoming' | 'reminder' | 'last_call' | 'escalation' | 'taken' | 'skipped'; attempts: number;
  type: 'email' | 'push' | 'telegram'; address: string; push_subscription: string | null; channel_id: string;
  planned_at: string; ev_status: string; grace_minutes: number; trade_name: string; dose_amount: number; dose_unit: string;
  taken_at: string | null; snoozed_until: string | null; patient_id: string; recipient_user_id: string;
  patient_name: string; patient_tz: string; recipient_tz: string;
};

const PATIENT_KINDS = ['upcoming', 'reminder', 'last_call'];

/** Why a queued message must not be sent any more; null = still relevant. */
function staleReason(db: Db, r: Row, now: Date): string | null {
  if (PATIENT_KINDS.includes(r.kind)) {
    if (!OPEN_STATUSES.includes(r.ev_status) || now.getTime() > deadlineMs(r)) return 'reminder no longer relevant';
    if (r.kind === 'upcoming' && now.getTime() >= new Date(r.planned_at).getTime()) return 'the dose time has already come';
    return null;
  }
  // access may have been revoked while the message was waiting for a retry
  if (!getConsent(db, r.patient_id, 'health_data')) return 'consent revoked';
  if (!caregiversOf(db, r.patient_id, r.kind === 'escalation' ? 'missed' : 'intake').some((c) => c.caregiverId === r.recipient_user_id)) return 'caregiver access revoked';
  if (r.kind === 'escalation' && ['taken', 'skipped'].includes(r.ev_status)) return 'the dose is already settled';
  return null;
}

function compose(d: AppDeps, r: Row, now: Date) {
  const local = DateTime.fromISO(r.planned_at, { zone: r.recipient_tz }).setLocale('uk').toFormat('HH:mm, d LLL');
  /** For the end of a sentence: the shortened month already has a dot. */
  const localEnd = local.replace(/\.$/, '');
  const dose = `${r.dose_amount} ${r.dose_unit}`;
  if (r.kind === 'escalation') {
    return {
      title: 'MedGuard: пропущений прийом',
      body: `${r.patient_name} не відзначив(ла) прийом: ${r.trade_name}, ${dose} (план: ${local}). Це довідкове сповіщення, а не медична порада.`,
      actions: undefined,
    };
  }
  if (r.kind === 'taken' || r.kind === 'skipped') {
    const at = r.taken_at ? DateTime.fromISO(r.taken_at, { zone: r.recipient_tz }).toFormat('HH:mm') : '';
    return {
      title: r.kind === 'taken' ? 'MedGuard: ліки прийнято' : 'MedGuard: прийом свідомо пропущено',
      body:
        r.kind === 'taken'
          ? `${r.patient_name}: ${r.trade_name}, ${dose}, прийнято о ${at} (план: ${local}).`
          : `${r.patient_name} позначив(ла), що не прийматиме дозу: ${r.trade_name}, ${dose} (план: ${local}). Це довідкове сповіщення, а не медична порада.`,
      actions: undefined,
    };
  }
  if (r.kind === 'upcoming') {
    return {
      title: 'MedGuard: незабаром прийом ліків',
      body: `${r.trade_name}, ${dose} — ${localEnd}. Ми нагадаємо ще раз, коли настане час.`,
      actions: undefined,
    };
  }
  const expires = new Date(deadlineMs(r) + 60 * 60_000);
  const take = signActionToken(r.event_id, 'take', d.config, now, expires);
  const snooze = signActionToken(r.event_id, 'snooze', d.config, now, expires);
  return {
    title: r.kind === 'last_call' ? 'MedGuard: прийом ще не відмічено' : 'MedGuard: час прийняти ліки',
    body: `${r.trade_name}, ${dose} — ${localEnd}.${r.kind === 'last_call' ? ` Відмітьте до ${DateTime.fromMillis(deadlineMs(r), { zone: r.recipient_tz }).toFormat('HH:mm')}.` : ''} Не змінюйте дозування самостійно; питання — до лікаря.`,
    actions: { take, snooze },
  };
}

export async function deliverDue(
  d: AppDeps,
  now: Date,
): Promise<{ sent: number; failed: number; retried: number; skipped: number }> {
  const res = { sent: 0, failed: 0, retried: 0, skipped: 0 };
  for (let i = 0; i < 40; i++) {
    const n = await deliverBatch(d, now, res);
    if (n < BATCH) break;
  }
  return res;
}

async function deliverBatch(d: AppDeps, now: Date, res: { sent: number; failed: number; retried: number; skipped: number }): Promise<number> {
  const due = d.db
    .prepare(
      `SELECT n.id, n.event_id, n.kind, n.attempts, n.channel_id, c.type, c.address, c.push_subscription,
              n.recipient_user_id, e.patient_id, e.taken_at, e.snoozed_until, e.planned_at, e.status ev_status, s.grace_minutes, dr.trade_name, p.dose_amount, p.dose_unit,
              pu.full_name patient_name, pu.timezone patient_tz, ru.timezone recipient_tz
       FROM notifications n
       JOIN notification_channels c ON c.id=n.channel_id
       JOIN intake_events e ON e.id=n.event_id
       JOIN schedules s ON s.id=e.schedule_id
       JOIN prescriptions p ON p.id=s.prescription_id
       JOIN drugs dr ON dr.id=p.drug_id
       JOIN users pu ON pu.id=e.patient_id
       JOIN users ru ON ru.id=n.recipient_user_id
       WHERE n.status='queued' AND n.next_attempt_at<=? ORDER BY n.next_attempt_at LIMIT ${BATCH}`,
    )
    .all(now.toISOString()) as Row[];

  const nowIso = now.toISOString();
  const claim = d.db.prepare("UPDATE notifications SET next_attempt_at=? WHERE id=? AND status='queued' AND next_attempt_at<=?");
  const close = d.db.prepare('UPDATE notifications SET status=?, error=?, next_attempt_at=NULL WHERE id=?');

  for (const r of due) {
    // lease: a concurrent/overlapping run cannot pick the same row up
    if (claim.run(new Date(now.getTime() + LEASE_MS).toISOString(), r.id, nowIso).changes !== 1) continue;

    const stale = staleReason(d.db, r, now);
    if (stale) {
      close.run('failed', `skipped: ${stale}`, r.id);
      res.skipped++;
      continue;
    }
    try {
      const msg = compose(d, r, now);
      const path = PATIENT_KINDS.includes(r.kind) ? '/today' : '/notifications';
      let providerMsgId: string | undefined;
      if (r.type === 'email') {
        providerMsgId = (await d.mailer.send({ to: r.address, subject: msg.title, text: `${msg.body}\n\n${d.config.appUrl}${path}` })).providerMsgId;
      } else if (r.type === 'push') {
        await d.push.send(JSON.parse(r.push_subscription ?? '{}'), {
          title: msg.title, body: msg.body, eventId: r.event_id, kind: r.kind, url: path,
          ...(msg.actions ? { actionToken: msg.actions.take, snoozeToken: msg.actions.snooze, actions: ['take', 'snooze'] } : {}),
        });
      } else {
        const buttons = msg.actions
          ? [
              { text: '✅ Прийняв(ла)', callbackData: `take:${r.event_id}` },
              { text: '⏰ Відкласти 30 хв', callbackData: `snooze:${r.event_id}:30` },
            ]
          : undefined;
        providerMsgId = (await d.telegram.sendMessage(r.address, `${msg.title}\n${msg.body}`, buttons)).messageId;
      }
      d.db
        .prepare("UPDATE notifications SET status='sent', sent_at=?, provider_msg_id=?, attempts=attempts+1, error=NULL, next_attempt_at=NULL WHERE id=?")
        .run(nowIso, providerMsgId ?? null, r.id);
      d.metrics.remindersSent.inc();
      res.sent++;
    } catch (e: any) {
      const attempts = r.attempts + 1;
      const message = String(e?.message ?? e).slice(0, 500);
      if (e instanceof PermanentDeliveryError) {
        d.db.prepare("UPDATE notifications SET status='failed', attempts=?, error=?, next_attempt_at=NULL WHERE id=?").run(attempts, message, r.id);
        d.db.prepare('UPDATE notification_channels SET enabled=0 WHERE id=?').run(r.channel_id);
        d.metrics.remindersFailed.inc();
        res.failed++;
      } else if (attempts >= MAX_ATTEMPTS) {
        d.db.prepare("UPDATE notifications SET status='failed', attempts=?, error=?, next_attempt_at=NULL WHERE id=?").run(attempts, message, r.id);
        d.metrics.remindersFailed.inc();
        res.failed++;
      } else {
        d.db
          .prepare("UPDATE notifications SET attempts=?, error=?, next_attempt_at=? WHERE id=?")
          .run(attempts, message, new Date(now.getTime() + backoffMs(attempts)).toISOString(), r.id);
        res.retried++;
      }
    }
  }
  return due.length;
}
