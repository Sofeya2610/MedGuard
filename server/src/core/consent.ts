import type { RequestHandler } from 'express';
import type { Db } from '../db/connection.js';
import { getDeps } from './deps.js';
import { HttpError } from './errors.js';

export function getConsent(db: Db, userId: string, type: 'health_data' | 'notifications' | 'terms' = 'health_data'): boolean {
  const r = db
    .prepare('SELECT 1 FROM consents WHERE user_id=? AND type=? AND revoked_at IS NULL LIMIT 1')
    .get(userId, type);
  return Boolean(r);
}

export const requireConsent =
  (type: 'health_data'): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) return next(new HttpError(401, 'unauthorized'));
    if (!getConsent(getDeps(req).db, req.user.id, type))
      return next(new HttpError(403, 'consent_required', 'Consent to process health data is required'));
    next();
  };
