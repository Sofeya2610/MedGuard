import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { z } from 'zod';
import type { RegisterBody } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { HttpError } from '../../core/errors.js';
import { audit } from '../../core/audit.js';
import { consumeOneTimeToken, createOneTimeToken, issueRefresh, revokeAllRefresh, sha256, signAccessToken } from './tokens.js';

const VERIFY_TTL_MS = 24 * 3600_000;
const RESET_TTL_MS = 15 * 60_000;
// A fixed hash so unknown-email logins cost the same as real ones (timing side channel)
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 4);

export type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  role: 'patient' | 'caregiver' | 'admin';
  timezone: string;
  locale: string;
  email_verified: number;
  deleted_at: string | null;
};

export class AuthService {
  constructor(private readonly d: AppDeps) {}

  async register(body: z.infer<typeof RegisterBody>): Promise<{ id: string; email: string }> {
    const { db, clock, config } = this.d;
    const now = clock.now();
    const exists = db.prepare('SELECT 1 FROM users WHERE email = ?').get(body.email);
    if (exists) throw new HttpError(409, 'email_taken', 'Email is already registered');
    const id = randomUUID();
    const hash = await bcrypt.hash(body.password, config.bcryptCost);
    db.transaction(() => {
      db.prepare(
        `INSERT INTO users(id,email,password_hash,full_name,role,timezone,locale,email_verified,created_at)
         VALUES (?,?,?,?,?,?,?,0,?)`,
      ).run(id, body.email, hash, body.fullName, body.role, body.timezone ?? 'Europe/Kyiv', body.locale ?? 'uk', now.toISOString());
      if (body.role === 'patient') db.prepare('INSERT INTO patient_profiles(user_id,updated_at) VALUES (?,?)').run(id, now.toISOString());
      // an invite may have been sent to this address before it registered
      db.prepare(`UPDATE care_links SET caregiver_id=? WHERE invite_email=? AND caregiver_id IS NULL`).run(id, body.email);
    })();
    audit(db, { userId: id, action: 'auth.register' }, now);
    await this.sendVerification(id, body.email);
    return { id, email: body.email };
  }

  private async sendVerification(userId: string, email: string): Promise<void> {
    const { db, clock, config, mailer } = this.d;
    const token = createOneTimeToken(db, userId, 'verify_email', VERIFY_TTL_MS, clock.now());
    const link = `${config.appUrl}/verify-email?token=${token}`;
    await mailer.send({
      to: email,
      subject: 'MedGuard: підтвердіть електронну пошту',
      text: `Підтвердіть адресу за посиланням (дійсне 24 години):\n${link}\n\nMedGuard — довідковий інструмент, а не медична консультація.`,
    });
  }

  verifyEmail(token: string): void {
    const { db, clock } = this.d;
    const r = consumeOneTimeToken(db, token, 'verify_email', clock.now());
    if (!r) throw new HttpError(400, 'invalid_token', 'Verification link is invalid or expired');
    db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(r.userId);
    // the verified account email becomes the default reminder channel
    const u = db.prepare('SELECT email, role FROM users WHERE id=?').get(r.userId) as any;
    if (u.role !== 'admin')
      db.prepare(
        `INSERT OR IGNORE INTO notification_channels(id,user_id,type,address,verified,enabled,created_at) VALUES (?,?, 'email',?,1,1,?)`,
      ).run(randomUUID(), r.userId, u.email, clock.now().toISOString());
    audit(db, { userId: r.userId, action: 'auth.verify_email' }, clock.now());
  }

  async login(email: string, password: string): Promise<{ user: UserRow; accessToken: string; refresh: string }> {
    const { db, clock, config } = this.d;
    const user = db.prepare('SELECT * FROM users WHERE email = ? AND deleted_at IS NULL').get(email) as UserRow | undefined;
    const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
    if (!user || !ok) {
      audit(db, { action: 'auth.login_failed', payload: { email } }, clock.now());
      throw new HttpError(401, 'invalid_credentials', 'Invalid email or password');
    }
    if (!user.email_verified) throw new HttpError(403, 'email_not_verified', 'Please verify your email first');
    const now = clock.now();
    const { token } = issueRefresh(db, user.id, undefined, now, config.refreshTtlDays);
    audit(db, { userId: user.id, action: 'auth.login' }, now);
    return { user, accessToken: signAccessToken(user, config, now), refresh: token };
  }

  refresh(token: string | undefined): { user: UserRow; accessToken: string; refresh: string } {
    const { db, clock, config } = this.d;
    const now = clock.now();
    if (!token) throw new HttpError(401, 'unauthorized', 'Missing refresh token');
    const row = db.prepare('SELECT * FROM refresh_tokens WHERE token_hash = ?').get(sha256(token)) as any;
    if (!row) throw new HttpError(401, 'unauthorized', 'Invalid refresh token');
    if (row.revoked_at) {
      // reuse of a revoked token => the whole family is compromised
      db.prepare('UPDATE refresh_tokens SET revoked_at=? WHERE family_id=? AND revoked_at IS NULL').run(now.toISOString(), row.family_id);
      audit(db, { userId: row.user_id, action: 'auth.refresh_reuse', entity: 'refresh_token', entityId: row.family_id }, now);
      throw new HttpError(401, 'unauthorized', 'Refresh token reuse detected');
    }
    if (row.expires_at <= now.toISOString()) throw new HttpError(401, 'unauthorized', 'Refresh token expired');
    const user = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').get(row.user_id) as UserRow | undefined;
    if (!user) throw new HttpError(401, 'unauthorized', 'Account not available');
    const next = db.transaction(() => {
      const r = db.prepare('UPDATE refresh_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL').run(now.toISOString(), row.id);
      if (r.changes !== 1) throw new HttpError(401, 'unauthorized', 'Refresh token already used');
      return issueRefresh(db, user.id, row.family_id, now, config.refreshTtlDays);
    })();
    return { user, accessToken: signAccessToken(user, config, now), refresh: next.token };
  }

  logout(token: string | undefined): void {
    if (!token) return;
    const { db, clock } = this.d;
    db.prepare('UPDATE refresh_tokens SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL').run(clock.now().toISOString(), sha256(token));
  }

  async forgotPassword(email: string): Promise<void> {
    const { db, clock, config, mailer } = this.d;
    const user = db.prepare('SELECT id,email_verified FROM users WHERE email=? AND deleted_at IS NULL').get(email) as any;
    if (!user) return; // no user enumeration: caller always answers 202
    const token = createOneTimeToken(db, user.id, 'reset_password', RESET_TTL_MS, clock.now());
    try {
      await mailer.send({
        to: email,
        subject: 'MedGuard: скидання пароля',
        text: `Щоб скинути пароль, перейдіть за посиланням (дійсне 15 хвилин):\n${config.appUrl}/reset-password?token=${token}`,
      });
    } catch (e) {
      this.d.logger.warn({ err: e }, 'reset mail failed');
    }
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const { db, clock, config } = this.d;
    const r = consumeOneTimeToken(db, token, 'reset_password', clock.now());
    if (!r) throw new HttpError(400, 'invalid_token', 'Reset link is invalid or expired');
    const hash = await bcrypt.hash(password, config.bcryptCost);
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash=?, email_verified=1 WHERE id=?').run(hash, r.userId);
      revokeAllRefresh(db, r.userId, clock.now());
    })();
    audit(db, { userId: r.userId, action: 'auth.reset_password' }, clock.now());
  }
}
