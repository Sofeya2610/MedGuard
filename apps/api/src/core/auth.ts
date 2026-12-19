import type { Request, RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import type { Role } from '@medguard/shared';
import type { Config } from '../config.js';
import { getDeps } from './deps.js';
import { HttpError } from './errors.js';

export type AuthUser = { id: string; role: Role };

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
    actionToken?: { eventId: string; action: 'take' | 'snooze' };
  }
}

export function signAccessToken(u: { id: string; role: Role }, cfg: Config, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000);
  return jwt.sign({ sub: u.id, role: u.role, iat, exp: iat + cfg.accessTtlSeconds, typ: 'access' }, cfg.jwtAccessSecret, {
    algorithm: 'HS256',
  });
}

export function verifyAccessToken(token: string, cfg: Config, now: Date): AuthUser {
  const p = jwt.verify(token, cfg.jwtAccessSecret, {
    algorithms: ['HS256'],
    clockTimestamp: Math.floor(now.getTime() / 1000),
  }) as jwt.JwtPayload;
  if (p.typ !== 'access' || typeof p.sub !== 'string') throw new Error('not an access token');
  return { id: p.sub, role: p.role as Role };
}

export function bearerOf(req: Request): string | undefined {
  const h = req.headers.authorization;
  if (!h) return undefined;
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m?.[1];
}

/** Resolves req.user from a Bearer access token; rejects deleted users. */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const deps = getDeps(req);
  const token = bearerOf(req);
  if (!token) return next(new HttpError(401, 'unauthorized', 'Missing bearer token'));
  try {
    const u = verifyAccessToken(token, deps.config, deps.clock.now());
    const row = deps.db.prepare('SELECT role, deleted_at FROM users WHERE id = ?').get(u.id) as any;
    if (!row || row.deleted_at) return next(new HttpError(401, 'unauthorized', 'Account not available'));
    req.user = { id: u.id, role: row.role };
    next();
  } catch {
    next(new HttpError(401, 'unauthorized', 'Invalid or expired token'));
  }
};

/** Same as requireAuth but continues anonymously when no token is present. */
export const optionalAuth: RequestHandler = (req, res, next) => {
  if (!bearerOf(req)) return next();
  return requireAuth(req, res, next);
};
