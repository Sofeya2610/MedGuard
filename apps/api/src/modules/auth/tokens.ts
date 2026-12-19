import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Db } from '../../db/connection.js';

export { signAccessToken, verifyAccessToken } from '../../core/auth.js';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const newToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** Creates a refresh token (stores only its sha256). A new family is started unless familyId is given (rotation). */
export function issueRefresh(
  db: Db,
  userId: string,
  familyId?: string,
  now: Date = new Date(),
  ttlDays = 30,
): { token: string; familyId: string } {
  const token = newToken(48);
  const family = familyId ?? randomUUID();
  db.prepare(
    'INSERT INTO refresh_tokens(id,user_id,family_id,token_hash,expires_at,created_at) VALUES (?,?,?,?,?,?)',
  ).run(randomUUID(), userId, family, sha256(token), new Date(now.getTime() + ttlDays * 86_400_000).toISOString(), now.toISOString());
  return { token, familyId: family };
}

/** Single-use token. For telegram_link a short human-typeable code is used. */
export function createOneTimeToken(
  db: Db,
  userId: string,
  type: 'verify_email' | 'verify_channel' | 'reset_password' | 'telegram_link',
  ttlMs: number,
  now: Date,
  meta?: unknown,
): string {
  const token = type === 'telegram_link' ? randomBytes(5).toString('hex').toUpperCase() : newToken(32);
  db.prepare(
    'INSERT INTO one_time_tokens(id,user_id,type,token_hash,meta,expires_at,created_at) VALUES (?,?,?,?,?,?,?)',
  ).run(randomUUID(), userId, type, sha256(token), meta === undefined ? null : JSON.stringify(meta), new Date(now.getTime() + ttlMs).toISOString(), now.toISOString());
  return token;
}

export function consumeOneTimeToken(db: Db, token: string, type: string, now: Date): { userId: string; meta?: any } | null {
  const row = db
    .prepare('SELECT id,user_id,meta,expires_at,consumed_at FROM one_time_tokens WHERE token_hash=? AND type=?')
    .get(sha256(token), type) as any;
  if (!row || row.consumed_at || row.expires_at <= now.toISOString()) return null;
  // atomic single-use: only one concurrent consumer wins
  const res = db.prepare('UPDATE one_time_tokens SET consumed_at=? WHERE id=? AND consumed_at IS NULL').run(now.toISOString(), row.id);
  if (res.changes !== 1) return null;
  return { userId: row.user_id, meta: row.meta ? JSON.parse(row.meta) : undefined };
}

export function revokeAllRefresh(db: Db, userId: string, now: Date): void {
  db.prepare('UPDATE refresh_tokens SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now.toISOString(), userId);
}
