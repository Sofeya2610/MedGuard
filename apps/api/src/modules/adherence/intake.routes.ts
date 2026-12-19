import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { SkipBody, SnoozeBody, TakeBody, Pagination } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { bearerOf, verifyAccessToken } from '../../core/auth.js';
import { requireConsent } from '../../core/consent.js';
import { requireRole } from '../../core/rbac.js';
import { validate } from '../../core/validate.js';
import { HttpError } from '../../core/errors.js';
import { requireAuth } from '../../core/auth.js';
import { verifyActionToken } from '../notifications/action-token.js';
import { adherenceFor, applyUserAction, listIntake, listToday } from './intake.service.js';

const IdParams = z.object({ id: z.string().uuid() });
const HistoryQuery = Pagination.extend({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  drugId: z.coerce.number().int().positive().optional(),
});
const AdherenceQuery = z.object({
  days: z.coerce.number().int().refine((n) => [7, 30, 90].includes(n), 'days must be 7, 30 or 90').default(7),
  drugId: z.coerce.number().int().positive().optional(),
});

export function intakeRoutes(d: AppDeps): Router {
  const r = Router();
  const guard = [requireAuth, requireRole('patient'), requireConsent('health_data')];

  r.get('/intake/today', ...guard, (req, res) => void res.json(listToday(d, req.user!.id)));
  r.get('/intake', ...guard, validate(HistoryQuery, 'query'), (req, res) => {
    const q = req.query as unknown as z.infer<typeof HistoryQuery>;
    res.json(listIntake(d.db, req.user!.id, q, d.clock.now()));
  });
  r.get('/adherence', ...guard, validate(AdherenceQuery, 'query'), (req, res) => {
    const q = req.query as unknown as z.infer<typeof AdherenceQuery>;
    res.json(adherenceFor(d, req.user!.id, q.days, q.drugId));
  });

  /**
   * Accepts a Bearer ACCESS token (patient) or a signed ACTION token from a push/Telegram payload (A5 #8).
   * An action token is valid for exactly one event and one action kind.
   */
  const actionAuth =
    (kind: 'take' | 'snooze' | 'skip'): RequestHandler =>
    (req, res, next) => {
      const token = bearerOf(req);
      if (!token) return next(new HttpError(401, 'unauthorized', 'Missing bearer token'));
      try {
        verifyAccessToken(token, d.config, d.clock.now());
        return requireAuth(req, res, (err?: any) => {
          if (err) return next(err);
          requireRole('patient')(req, res, (e2?: any) => (e2 ? next(e2) : requireConsent('health_data')(req, res, next)));
        });
      } catch {
        /* not an access token — try an action token */
      }
      try {
        const claims = verifyActionToken(token, d.config, d.clock.now());
        if (claims.eventId !== req.params.id || (kind === 'skip') || claims.action !== kind)
          return next(new HttpError(403, 'forbidden', 'Action token does not allow this operation'));
        const ev = d.db.prepare('SELECT patient_id FROM intake_events WHERE id=?').get(claims.eventId) as any;
        const owner = ev && (d.db.prepare('SELECT id, role FROM users WHERE id=? AND deleted_at IS NULL').get(ev.patient_id) as any);
        if (!owner) return next(new HttpError(404, 'not_found', 'Intake event not found'));
        req.user = { id: owner.id, role: owner.role };
        req.actionToken = claims;
        return requireConsent('health_data')(req, res, next);
      } catch {
        return next(new HttpError(401, 'unauthorized', 'Invalid or expired token'));
      }
    };

  r.post('/intake/:id/take', validate(IdParams, 'params'), actionAuth('take'), validate(TakeBody as any, 'body'), (req, res) =>
    void res.json(applyUserAction(d, req.user!.id, String(req.params.id), 'take', { note: req.body?.note })),
  );
  r.post('/intake/:id/snooze', validate(IdParams, 'params'), actionAuth('snooze'), validate(SnoozeBody, 'body'), (req, res) =>
    void res.json(applyUserAction(d, req.user!.id, String(req.params.id), 'snooze', { minutes: req.body.minutes })),
  );
  r.post('/intake/:id/skip', validate(IdParams, 'params'), actionAuth('skip'), validate(SkipBody, 'body'), (req, res) =>
    void res.json(applyUserAction(d, req.user!.id, String(req.params.id), 'skip', { note: req.body.note })),
  );
  return r;
}
