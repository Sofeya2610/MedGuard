import { randomUUID } from 'node:crypto';
import type { InboxKind } from '@medguard/shared';
import type { Db } from '../../db/connection.js';
import { getConsent } from '../../core/consent.js';
import { HttpError } from '../../core/errors.js';

/** The feed inside the app. It stores facts (kind + data); the wording lives in the client, in the reader's language. */

const RETENTION_DAYS = 90;
/** Reminders about one dose replace each other, so a patient has at most one unread item per dose. */
const DOSE_REMINDERS = "('dose_upcoming','dose_due','dose_last_call')";

type NewItem = {
  userId: string;
  kind: InboxKind;
  /** the same key is stored only once, whatever the number of ticks or processes */
  key?: string;
  patientId?: string;
  eventId?: string;
  linkId?: string;
  data?: Record<string, unknown>;
};

export function addInbox(db: Db, n: NewItem, now: Date): boolean {
  const id = randomUUID();
  return (
    db
      .prepare(
        `INSERT OR IGNORE INTO inbox_notifications(id,user_id,kind,patient_id,event_id,link_id,data,dedupe_key,created_at)
         SELECT ?,u.id,?,?,?,?,?,?,? FROM users u WHERE u.id=? AND u.deleted_at IS NULL`,
      )
      .run(id, n.kind, n.patientId ?? null, n.eventId ?? null, n.linkId ?? null, JSON.stringify(n.data ?? {}), n.key ?? id, now.toISOString(), n.userId).changes === 1
  );
}

type Caregiver = { linkId: string; caregiverId: string };

/** Accepted caregivers the patient allowed to receive this kind of alert (BR-07). */
export function caregiversOf(db: Db, patientId: string, permission: 'missed' | 'intake'): Caregiver[] {
  const col = permission === 'missed' ? 'receive_missed_alerts' : 'receive_intake_alerts';
  return db
    .prepare(
      `SELECT l.id linkId, l.caregiver_id caregiverId FROM care_links l JOIN users u ON u.id=l.caregiver_id
       WHERE l.patient_id=? AND l.status='accepted' AND l.${col}=1 AND u.deleted_at IS NULL`,
    )
    .all(patientId) as Caregiver[];
}

function doseOf(db: Db, eventId: string) {
  const r = db
    .prepare(
      `SELECT e.patient_id, e.planned_at, e.taken_at, e.snoozed_until, s.grace_minutes, p.dose_amount, p.dose_unit, p.with_food, p.status rx_status, d.trade_name
       FROM intake_events e JOIN schedules s ON s.id=e.schedule_id JOIN prescriptions p ON p.id=s.prescription_id JOIN drugs d ON d.id=p.drug_id WHERE e.id=?`,
    )
    .get(eventId) as any;
  if (!r) return null;
  return {
    patientId: r.patient_id as string,
    courseActive: r.rx_status === 'active',
    data: { drug: r.trade_name as string, doseAmount: r.dose_amount as number, doseUnit: r.dose_unit as string, withFood: Boolean(r.with_food), plannedAt: r.planned_at as string },
    late: r.taken_at ? new Date(r.taken_at).getTime() > new Date(r.planned_at).getTime() + r.grace_minutes * 60_000 : false,
    takenAt: r.taken_at as string | null,
  };
}

/** A reminder for the patient. Consent revoked (BR-09) => nothing. Returns true when the item is new. */
export function notifyPatientDose(db: Db, eventId: string, kind: 'dose_upcoming' | 'dose_due' | 'dose_last_call' | 'dose_missed', now: Date, round = 0): boolean {
  const dose = doseOf(db, eventId);
  if (!dose || !getConsent(db, dose.patientId, 'health_data')) return false;
  const added = addInbox(
    db,
    { userId: dose.patientId, kind, key: `${kind}:${eventId}:${round}`, patientId: dose.patientId, eventId, data: { ...dose.data, ...(round ? { repeated: true } : {}) } },
    now,
  );
  if (added)
    db.prepare(`UPDATE inbox_notifications SET read_at=? WHERE event_id=? AND user_id=? AND kind IN ${DOSE_REMINDERS} AND read_at IS NULL AND dedupe_key<>?`).run(
      now.toISOString(), eventId, dose.patientId, `${kind}:${eventId}:${round}`,
    );
  return added;
}

/** The dose is settled: its reminders no longer need attention. */
export function closeDoseReminders(db: Db, eventId: string, now: Date): void {
  db.prepare(`UPDATE inbox_notifications SET read_at=? WHERE event_id=? AND kind IN (${DOSE_REMINDERS.slice(1, -1)},'dose_missed') AND read_at IS NULL`).run(now.toISOString(), eventId);
}

/** Tells caregivers how a dose ended. */
export function notifyCaregiversDose(db: Db, eventId: string, outcome: 'taken' | 'skipped' | 'missed', now: Date): number {
  const dose = doseOf(db, eventId);
  if (!dose || !getConsent(db, dose.patientId, 'health_data')) return 0;
  let n = 0;
  for (const c of caregiversOf(db, dose.patientId, outcome === 'missed' ? 'missed' : 'intake')) {
    const item: NewItem = {
      userId: c.caregiverId, kind: `care_${outcome}`, key: `care_${outcome}:${eventId}:${c.caregiverId}`, patientId: dose.patientId, eventId, linkId: c.linkId,
      data: { ...dose.data, ...(outcome === 'taken' ? { takenAt: dose.takenAt, late: dose.late } : {}) },
    };
    if (addInbox(db, item, now)) n++;
  }
  return n;
}

/** A paused or finished course explains to the caregiver why dose alerts stop. */
export function notifyCourseStatus(db: Db, patientId: string, prescriptionId: string, status: 'active' | 'paused' | 'completed' | 'cancelled', now: Date): void {
  if (!getConsent(db, patientId, 'health_data')) return;
  const rx = db.prepare('SELECT d.trade_name FROM prescriptions p JOIN drugs d ON d.id=p.drug_id WHERE p.id=?').get(prescriptionId) as any;
  for (const c of caregiversOf(db, patientId, 'intake'))
    addInbox(db, { userId: c.caregiverId, kind: 'care_course', patientId, linkId: c.linkId, data: { drug: rx?.trade_name, status } }, now);
}

/** Pending invitations reach the feed even when the caregiver registered after being invited. */
function ensureInvites(db: Db, userId: string, now: Date): void {
  const rows = db
    .prepare(
      `SELECT l.id, l.patient_id FROM care_links l JOIN users me ON me.id=? AND me.role='caregiver' JOIN users p ON p.id=l.patient_id AND p.deleted_at IS NULL
       WHERE l.status='pending' AND (l.caregiver_id=me.id OR l.invite_email=me.email)`,
    )
    .all(userId) as any[];
  for (const r of rows) addInbox(db, { userId, kind: 'care_invite', key: `invite:${r.id}`, patientId: r.patient_id, linkId: r.id }, now);
}

/** A repeated invitation must be shown again. */
export const forgetInvite = (db: Db, linkId: string) => db.prepare('DELETE FROM inbox_notifications WHERE dedupe_key=?').run(`invite:${linkId}`);
export const settleInvite = (db: Db, linkId: string, now: Date) =>
  db.prepare('UPDATE inbox_notifications SET read_at=COALESCE(read_at,?) WHERE dedupe_key=?').run(now.toISOString(), `invite:${linkId}`);

/**
 * What the reader may still see. Permissions are applied on READ: after access or consent is revoked, a caregiver
 * no longer sees earlier alerts about that patient (BR-07), and the patient's own dose items follow the consent (BR-09).
 */
const VISIBLE = `n.user_id=@user AND (
    n.kind IN ('care_invite','care_revoked','link_accepted','link_declined','link_left')
    OR (EXISTS (SELECT 1 FROM consents c WHERE c.user_id=n.patient_id AND c.type='health_data' AND c.revoked_at IS NULL)
        AND (n.patient_id=n.user_id
             OR EXISTS (SELECT 1 FROM care_links l WHERE l.id=n.link_id AND l.caregiver_id=n.user_id AND l.status='accepted'
                        AND (CASE WHEN n.kind='care_missed' THEN l.receive_missed_alerts ELSE l.receive_intake_alerts END)=1))))`;

export function listInbox(db: Db, userId: string, q: { page: number; limit: number; unread?: boolean }, now: Date) {
  ensureInvites(db, userId, now);
  const where = `${VISIBLE} ${q.unread ? 'AND n.read_at IS NULL' : ''}`;
  const count = (w: string) => (db.prepare(`SELECT count(*) c FROM inbox_notifications n WHERE ${w}`).get({ user: userId }) as any).c as number;
  const rows = db
    .prepare(
      `SELECT n.*, p.full_name patient_name, e.status event_status, cl.status link_status, cl.can_view_history
       FROM inbox_notifications n LEFT JOIN users p ON p.id=n.patient_id LEFT JOIN intake_events e ON e.id=n.event_id LEFT JOIN care_links cl ON cl.id=n.link_id
       WHERE ${where} ORDER BY n.created_at DESC, n.rowid DESC LIMIT @limit OFFSET @offset`,
    )
    .all({ user: userId, limit: q.limit, offset: (q.page - 1) * q.limit }) as any[];
  return {
    items: rows.map((r) => ({
      id: r.id as string,
      kind: r.kind as InboxKind,
      createdAt: r.created_at as string,
      readAt: r.read_at as string | null,
      patient: r.patient_id && r.patient_id !== userId ? { id: r.patient_id as string, name: r.patient_name as string, canOpen: r.link_status === 'accepted' && r.can_view_history === 1 } : null,
      eventStatus: (r.event_status ?? null) as string | null,
      linkStatus: (r.link_status ?? null) as string | null,
      data: JSON.parse(r.data) as Record<string, unknown>,
    })),
    total: count(where),
    unread: count(`${VISIBLE} AND n.read_at IS NULL`),
    page: q.page,
    limit: q.limit,
  };
}

export function markRead(db: Db, userId: string, id: string, now: Date): void {
  const r = db.prepare('UPDATE inbox_notifications SET read_at=COALESCE(read_at,?) WHERE id=? AND user_id=?').run(now.toISOString(), id, userId);
  if (r.changes === 0) throw new HttpError(404, 'not_found', 'Notification not found');
}

export function markAllRead(db: Db, userId: string, now: Date): number {
  return db.prepare('UPDATE inbox_notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(now.toISOString(), userId).changes;
}

export function purgeInbox(db: Db, now: Date): number {
  return db.prepare('DELETE FROM inbox_notifications WHERE created_at<?').run(new Date(now.getTime() - RETENTION_DAYS * 86_400_000).toISOString()).changes;
}
