import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import type { Request, RequestHandler } from 'express';
import type { Config } from '../config.js';
import { bearerOf, verifyAccessToken } from './auth.js';
import { HttpError } from './errors.js';
import type { Clock } from './clock.js';

function make(limit: number, key: (req: Request) => string): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => key(req as Request),
    handler: (_req, _res, next) => next(new HttpError(429, 'rate_limited', 'Too many requests, slow down')),
  });
}

/** 100 req/min per authenticated user (falls back to IP when anonymous). */
export function apiLimiter(cfg: Config, clock: Clock): RequestHandler {
  return make(cfg.apiRateLimitPerMin, (req) => {
    const t = bearerOf(req);
    if (t) {
      try {
        return `u:${verifyAccessToken(t, cfg, clock.now()).id}`;
      } catch {
        /* fall through to IP */
      }
    }
    return `ip:${ipKeyGenerator(req.ip ?? '0.0.0.0')}`;
  });
}

/** 10 req/min per IP on /auth/*. */
export function authLimiter(cfg: Config): RequestHandler {
  return make(cfg.authRateLimitPerMin, (req) => `ip:${ipKeyGenerator(req.ip ?? '0.0.0.0')}`);
}
