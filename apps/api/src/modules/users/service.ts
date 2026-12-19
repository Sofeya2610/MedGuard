import { randomUUID } from 'node:crypto';
import type { AppDeps } from '../../core/deps.js';
import type { Db } from '../../db/connection.js';
import { HttpError } from '../../core/errors.js';
import { audit } from '../../core/audit.js';
import { isKnownCondition, normalizeConditionCode } from '../catalog/conditions.js';

export { getConsent } from '../../core/consent.js';

export function getMe(db: Db, userId: string) {
  const u = db.prepare('SELECT id,email,full_name,role,timezone,locale,email_verified,created_at FROM users WHERE id=?').get(userId) as any;
  if (!u) throw new HttpError(404, 'not_found');
  const consents = db
    .prepare('SELECT type,version,granted_at FROM consents WHERE user_id=? AND revoked_at IS NULL ORDER BY granted_at')
    .all(userId) as any[];
  return {
    id: u.id,
    email: u.email,
    fullName: u.full_name,
    role: u.role,
    timezone: u.timezone,
    locale: u.locale,
    emailVerified: Boolean(u.email_verified),
    createdAt: u.created_at,
    consents: consents.map((c) => ({ type: c.type, version: c.version, grantedAt: c.granted_at })),
  };
}

export function updateMe(d: AppDeps, userId: string, body: { fullName?: string; timezone?: string; locale?: string }) {
  const cur = d.db.prepare('SELECT timezone FROM users WHERE id=?').get(userId) as any;
  d.db
    .prepare('UPDATE users SET full_name=COALESCE(?,full_name), timezone=COALESCE(?,timezone), locale=COALESCE(?,locale) WHERE id=?')
    .run(body.fullName ?? null, body.timezone ?? null, body.locale ?? null, userId);
  if (body.timezone && body.timezone !== cur.timezone) {
    audit(d.db, { userId, action: 'user.timezone_changed', payload: { from: cur.timezone, to: body.timezone } }, d.clock.now());
    d.events.emit('tz-changed', { userId, tz: body.timezone });
  }
  return getMe(d.db, userId);
}

export function getHealthProfile(db: Db, userId: string) {
  const p = db.prepare('SELECT * FROM patient_profiles WHERE user_id=?').get(userId) as any;
  if (!p) return { birthDate: null, sex: null, conditions: [], allergies: [], updatedAt: null };
  return {
    birthDate: p.birth_date,
    sex: p.sex,
    conditions: JSON.parse(p.conditions),
    allergies: JSON.parse(p.allergies),
    updatedAt: p.updated_at,
  };
}

export function putHealthProfile(
  d: AppDeps,
  userId: string,
  body: { birthDate?: string | null; sex?: 'F' | 'M' | 'O' | null; conditions: string[]; allergies: string[] },
) {
  const conditions = [...new Set(body.conditions.map(normalizeConditionCode))];
  const bad = conditions.filter((c) => !isKnownCondition(d.db, c));
  if (bad.length)
    throw new HttpError(422, 'validation_failed', 'Unknown ICD-10 condition code', bad.map((c) => ({ path: 'conditions', message: `unknown code ${c}` })));
  const now = d.clock.now().toISOString();
  d.db
    .prepare(
      `INSERT INTO patient_profiles(user_id,birth_date,sex,conditions,allergies,updated_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET birth_date=excluded.birth_date, sex=excluded.sex, conditions=excluded.conditions,
         allergies=excluded.allergies, updated_at=excluded.updated_at`,
    )
    .run(userId, body.birthDate ?? null, body.sex ?? null, JSON.stringify(conditions), JSON.stringify(body.allergies), now);
  audit(d.db, { userId, action: 'profile.update', entity: 'patient_profile', entityId: userId }, d.clock.now());
  // a profile change invalidates compatibility conclusions; Task 7 subscribes
  d.events.emit('profile-changed', { userId });
  return getHealthProfile(d.db, userId);
}

export function listConsents(db: Db, userId: string) {
  return (db.prepare('SELECT id,type,version,granted_at,revoked_at FROM consents WHERE user_id=? ORDER BY granted_at').all(userId) as any[]).map(
    (c) => ({ id: c.id, type: c.type, version: c.version, grantedAt: c.granted_at, revokedAt: c.revoked_at }),
  );
}

export function grantConsent(d: AppDeps, userId: string, type: string, version: string) {
  const now = d.clock.now().toISOString();
  const active = d.db.prepare('SELECT id FROM consents WHERE user_id=? AND type=? AND revoked_at IS NULL').get(userId, type) as any;
  if (active) d.db.prepare('UPDATE consents SET version=? WHERE id=?').run(version, active.id);
  else d.db.prepare('INSERT INTO consents(id,user_id,type,version,granted_at) VALUES (?,?,?,?,?)').run(randomUUID(), userId, type, version, now);
  audit(d.db, { userId, action: 'consent.grant', entity: 'consent', entityId: type, payload: { version } }, d.clock.now());
  return listConsents(d.db, userId).filter((c) => !c.revokedAt);
}

export function revokeConsent(d: AppDeps, userId: string, type: string) {
  const r = d.db
    .prepare('UPDATE consents SET revoked_at=? WHERE user_id=? AND type=? AND revoked_at IS NULL')
    .run(d.clock.now().toISOString(), userId, type);
  if (r.changes === 0) throw new HttpError(404, 'not_found', 'No active consent of this type');
  audit(d.db, { userId, action: 'consent.revoke', entity: 'consent', entityId: type }, d.clock.now());
}

export function deleteAccount(d: AppDeps, userId: string) {
  const now = d.clock.now().toISOString();
  d.db.transaction(() => {
    d.db.prepare('UPDATE users SET deleted_at=? WHERE id=? AND deleted_at IS NULL').run(now, userId);
    d.db.prepare('UPDATE refresh_tokens SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now, userId);
    d.db.prepare('UPDATE notification_channels SET enabled=0 WHERE user_id=?').run(userId);
  })();
  audit(d.db, { userId, action: 'user.delete_requested' }, d.clock.now());
}

/** Hard-deletes accounts soft-deleted more than `retentionDays` ago; FK cascades remove every child row. */
export function purgeDeletedUsers(db: Db, now: Date, retentionDays = 30): number {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000).toISOString();
  const ids = (db.prepare('SELECT id FROM users WHERE deleted_at IS NOT NULL AND deleted_at <= ?').all(cutoff) as any[]).map((r) => r.id);
  if (!ids.length) return 0;
  db.transaction(() => {
    for (const id of ids) {
      db.prepare('DELETE FROM users WHERE id=?').run(id);
      db.prepare('UPDATE audit_log SET user_id=NULL, payload=NULL WHERE user_id=?').run(id);
      audit(db, { action: 'user.purged', entity: 'user', entityId: id }, now);
    }
  })();
  return ids.length;
}
