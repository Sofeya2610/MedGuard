import { randomUUID } from 'node:crypto';
import type { AppDeps } from '../../core/deps.js';
import { HttpError } from '../../core/errors.js';
import { audit } from '../../core/audit.js';
import { getConsent } from '../../core/consent.js';
import { addInbox, forgetInvite, settleInvite } from '../notifications/inbox.js';

const linkDto = (r: any) => ({
  id: r.id as string,
  patientId: r.patient_id as string,
  patientName: r.patient_name as string | undefined,
  caregiverId: (r.caregiver_id ?? null) as string | null,
  inviteEmail: r.invite_email as string,
  status: r.status as 'pending' | 'accepted' | 'revoked',
  canViewHistory: Boolean(r.can_view_history),
  receiveMissedAlerts: Boolean(r.receive_missed_alerts),
  receiveIntakeAlerts: Boolean(r.receive_intake_alerts),
  createdAt: r.created_at as string,
});

export class CareService {
  constructor(private readonly d: AppDeps) {}

  private me(userId: string) {
    return this.d.db.prepare('SELECT id,email,role,full_name FROM users WHERE id=?').get(userId) as any;
  }

  async invite(patientId: string, body: { email: string; canViewHistory: boolean; receiveMissedAlerts: boolean; receiveIntakeAlerts: boolean }) {
    const { db, clock, mailer, config } = this.d;
    const patient = this.me(patientId);
    if (patient.email.toLowerCase() === body.email.toLowerCase())
      throw new HttpError(422, 'validation_failed', 'You cannot invite yourself', [{ path: 'email', message: 'cannot invite yourself' }]);
    const existing = db.prepare('SELECT * FROM care_links WHERE patient_id=? AND invite_email=?').get(patientId, body.email) as any;
    if (existing && existing.status !== 'revoked') throw new HttpError(409, 'link_exists', 'This person is already invited');
    const cg = db.prepare("SELECT id FROM users WHERE email=? AND role='caregiver' AND deleted_at IS NULL").get(body.email) as any;
    const id = existing?.id ?? randomUUID();
    if (existing)
      db.prepare("UPDATE care_links SET status='pending', caregiver_id=?, can_view_history=?, receive_missed_alerts=?, receive_intake_alerts=? WHERE id=?").run(
        cg?.id ?? null, body.canViewHistory ? 1 : 0, body.receiveMissedAlerts ? 1 : 0, body.receiveIntakeAlerts ? 1 : 0, id,
      );
    else
      db.prepare(
        `INSERT INTO care_links(id,patient_id,caregiver_id,invite_email,status,can_view_history,receive_missed_alerts,receive_intake_alerts,created_at) VALUES (?,?,?,?,'pending',?,?,?,?)`,
      ).run(id, patientId, cg?.id ?? null, body.email, body.canViewHistory ? 1 : 0, body.receiveMissedAlerts ? 1 : 0, body.receiveIntakeAlerts ? 1 : 0, clock.now().toISOString());
    forgetInvite(db, id); // a repeated invitation is a new event; the feed adds it when the caregiver opens it
    audit(db, { userId: patientId, action: 'care.invite', entity: 'care_link', entityId: id }, clock.now());
    try {
      await mailer.send({
        to: body.email,
        subject: 'MedGuard: запрошення стати опікуном',
        text: `${patient.full_name} запрошує вас стежити за дотриманням курсу прийому ліків у MedGuard.\nУвійдіть або зареєструйтеся як «опікун» і прийміть запрошення: ${config.appUrl}/care`,
      });
    } catch (e) {
      this.d.logger.warn({ err: e }, 'invite mail failed');
    }
    return linkDto(db.prepare('SELECT * FROM care_links WHERE id=?').get(id));
  }

  list(userId: string, role: string) {
    const { db } = this.d;
    if (role === 'patient') {
      return (db.prepare('SELECT * FROM care_links WHERE patient_id=? ORDER BY created_at').all(userId) as any[]).map(linkDto);
    }
    const u = this.me(userId);
    const rows = db
      .prepare(
        `SELECT l.*, p.full_name patient_name FROM care_links l JOIN users p ON p.id=l.patient_id
         WHERE (l.caregiver_id=? OR l.invite_email=?) AND l.status<>'revoked' AND p.deleted_at IS NULL ORDER BY l.created_at`,
      )
      .all(userId, u.email) as any[];
    return rows.map(linkDto);
  }

  patch(userId: string, role: string, linkId: string, body: { status?: 'accepted' | 'revoked'; canViewHistory?: boolean; receiveMissedAlerts?: boolean; receiveIntakeAlerts?: boolean }) {
    const { db, clock } = this.d;
    const link = db.prepare('SELECT * FROM care_links WHERE id=?').get(linkId) as any;
    const u = this.me(userId);
    const isPatient = link && link.patient_id === userId && role === 'patient';
    const isCaregiver = link && role === 'caregiver' && (link.caregiver_id === userId || link.invite_email.toLowerCase() === u.email.toLowerCase());
    if (!isPatient && !isCaregiver) throw new HttpError(404, 'not_found', 'Link not found');

    if (body.status === 'accepted') {
      if (!isCaregiver || link.status !== 'pending') throw new HttpError(409, 'invalid_transition', 'Only the invited caregiver can accept a pending invitation');
      db.prepare("UPDATE care_links SET status='accepted', caregiver_id=? WHERE id=?").run(userId, linkId);
      settleInvite(db, linkId, clock.now());
      addInbox(db, { userId: link.patient_id, kind: 'link_accepted', linkId, data: { caregiver: u.full_name, email: link.invite_email } }, clock.now());
    }
    if (body.status === 'revoked') {
      if (link.status === 'revoked') throw new HttpError(409, 'invalid_transition', 'Link already revoked');
      db.prepare("UPDATE care_links SET status='revoked' WHERE id=?").run(linkId);
      if (isCaregiver) {
        settleInvite(db, linkId, clock.now());
        const kind = link.status === 'pending' ? 'link_declined' : 'link_left';
        addInbox(db, { userId: link.patient_id, kind, linkId, data: { caregiver: u.full_name, email: link.invite_email } }, clock.now());
      } else if (link.status === 'accepted' && link.caregiver_id) {
        addInbox(db, { userId: link.caregiver_id, kind: 'care_revoked', patientId: link.patient_id, linkId }, clock.now());
      } else forgetInvite(db, linkId);
    }
    if (isPatient) {
      if (body.canViewHistory !== undefined) db.prepare('UPDATE care_links SET can_view_history=? WHERE id=?').run(body.canViewHistory ? 1 : 0, linkId);
      if (body.receiveMissedAlerts !== undefined) db.prepare('UPDATE care_links SET receive_missed_alerts=? WHERE id=?').run(body.receiveMissedAlerts ? 1 : 0, linkId);
      if (body.receiveIntakeAlerts !== undefined) db.prepare('UPDATE care_links SET receive_intake_alerts=? WHERE id=?').run(body.receiveIntakeAlerts ? 1 : 0, linkId);
    } else if (body.canViewHistory !== undefined || body.receiveMissedAlerts !== undefined || body.receiveIntakeAlerts !== undefined) {
      throw new HttpError(403, 'forbidden', 'Only the patient can change permissions');
    }
    audit(db, { userId, action: 'care.link_update', entity: 'care_link', entityId: linkId, payload: body }, clock.now());
    return linkDto(db.prepare('SELECT * FROM care_links WHERE id=?').get(linkId));
  }

  patients(caregiverId: string) {
    const rows = this.d.db
      .prepare(
        `SELECT l.*, p.full_name patient_name FROM care_links l JOIN users p ON p.id=l.patient_id
         WHERE l.caregiver_id=? AND l.status='accepted' AND p.deleted_at IS NULL ORDER BY p.full_name`,
      )
      .all(caregiverId) as any[];
    return rows.map(linkDto);
  }

  /** Authorises a caregiver read of a patient's history (BR-07, BR-08, TC-03). Throws 403 otherwise. */
  authorizeRead(caregiverId: string, patientId: string, what: string) {
    const { db, clock } = this.d;
    const link = db
      .prepare(
        `SELECT l.* FROM care_links l JOIN users p ON p.id=l.patient_id
         WHERE l.caregiver_id=? AND l.patient_id=? AND l.status='accepted' AND l.can_view_history=1 AND p.deleted_at IS NULL`,
      )
      .get(caregiverId, patientId) as any;
    if (!link) throw new HttpError(403, 'forbidden', 'No active permission to view this patient');
    if (!getConsent(db, patientId, 'health_data')) throw new HttpError(403, 'consent_required', 'The patient has not consented to data processing');
    audit(db, { userId: caregiverId, action: `care.read_${what}`, entity: 'user', entityId: patientId }, clock.now());
    return link;
  }
}
