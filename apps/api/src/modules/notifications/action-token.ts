import jwt from 'jsonwebtoken';
import { createHmac } from 'node:crypto';
import type { Config } from '../../config.js';

/** Dedicated signing key derived from the JWT secret so action tokens can never be used as access tokens. */
const key = (cfg: Config) => createHmac('sha256', cfg.jwtAccessSecret).update('intake-action-v1').digest();

export type ActionClaims = { eventId: string; action: 'take' | 'snooze' };

/** One-time-style signed token carried in push/telegram payloads (A5 #8). Valid only for one event and one action. */
export function signActionToken(eventId: string, action: 'take' | 'snooze', cfg: Config, now: Date, expiresAt?: Date): string {
  const iat = Math.floor(now.getTime() / 1000);
  const exp = Math.floor((expiresAt ?? new Date(now.getTime() + cfg.actionTokenTtlHours * 3600_000)).getTime() / 1000);
  return jwt.sign({ eid: eventId, act: action, iat, exp }, key(cfg), { algorithm: 'HS256', audience: 'intake-action' });
}

export function verifyActionToken(token: string, cfg: Config, now: Date): ActionClaims {
  const p = jwt.verify(token, key(cfg), {
    algorithms: ['HS256'],
    audience: 'intake-action',
    clockTimestamp: Math.floor(now.getTime() / 1000),
  }) as jwt.JwtPayload;
  if (typeof p.eid !== 'string' || (p.act !== 'take' && p.act !== 'snooze')) throw new Error('bad action token');
  return { eventId: p.eid, action: p.act };
}
