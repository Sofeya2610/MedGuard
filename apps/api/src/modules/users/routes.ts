import { Router } from 'express';
import { ConsentBody, HealthProfileBody, UpdateMeBody } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { requireAuth } from '../../core/auth.js';
import { requireConsent } from '../../core/consent.js';
import { validate } from '../../core/validate.js';
import { HttpError } from '../../core/errors.js';
import {
  deleteAccount,
  getHealthProfile,
  getMe,
  grantConsent,
  listConsents,
  putHealthProfile,
  revokeConsent,
  updateMe,
} from './service.js';

export function userRoutes(d: AppDeps): Router {
  const r = Router();
  r.use('/me', requireAuth);
  r.get('/me', (req, res) => void res.json(getMe(d.db, req.user!.id)));
  r.patch('/me', validate(UpdateMeBody, 'body'), (req, res) => void res.json(updateMe(d, req.user!.id, req.body)));
  r.delete('/me', (req, res) => {
    deleteAccount(d, req.user!.id);
    res.clearCookie('mg_refresh', { path: '/api/v1/auth' });
    res.status(204).end();
  });

  r.get('/me/health-profile', requireConsent('health_data'), (req, res) => void res.json(getHealthProfile(d.db, req.user!.id)));
  r.put('/me/health-profile', requireConsent('health_data'), validate(HealthProfileBody, 'body'), (req, res) =>
    void res.json(putHealthProfile(d, req.user!.id, req.body)),
  );

  r.get('/me/consents', (req, res) => void res.json({ items: listConsents(d.db, req.user!.id) }));
  r.post('/me/consents', validate(ConsentBody, 'body'), (req, res) =>
    void res.json({ items: grantConsent(d, req.user!.id, req.body.type, req.body.version) }),
  );
  r.delete('/me/consents/:type', (req, res) => {
    const t = req.params.type;
    if (!['health_data', 'notifications', 'terms'].includes(t)) throw new HttpError(404, 'not_found');
    revokeConsent(d, req.user!.id, t);
    res.status(204).end();
  });
  return r;
}
