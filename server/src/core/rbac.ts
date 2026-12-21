import type { RequestHandler } from 'express';
import type { Role } from '@medguard/shared';
import { HttpError } from './errors.js';

export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) return next(new HttpError(401, 'unauthorized'));
    if (!roles.includes(req.user.role)) return next(new HttpError(403, 'forbidden', 'Insufficient role'));
    next();
  };
