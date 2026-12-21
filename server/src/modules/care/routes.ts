import { Router } from 'express';
import { z } from 'zod';
import { CareInviteBody, CareLinkPatchBody, Pagination } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { requireAuth } from '../../core/auth.js';
import { requireRole } from '../../core/rbac.js';
import { validate } from '../../core/validate.js';
import { adherenceFor, listIntake } from '../adherence/intake.service.js';
import { CareService } from './service.js';

const IdParams = z.object({ id: z.string().uuid() });
const Days = z.object({ days: z.coerce.number().int().refine((n) => [7, 30, 90].includes(n), 'days must be 7, 30 or 90').default(7) });
const HistoryQuery = Pagination.extend({ from: z.string().datetime().optional(), to: z.string().datetime().optional() });

export function careRoutes(d: AppDeps, svc = new CareService(d)): Router {
  const r = Router();
  r.post('/care/links', requireAuth, requireRole('patient'), validate(CareInviteBody, 'body'), async (req, res) =>
    void res.status(201).json(await svc.invite(req.user!.id, req.body)),
  );
  r.get('/care/links', requireAuth, requireRole('patient', 'caregiver'), (req, res) =>
    void res.json({ items: svc.list(req.user!.id, req.user!.role) }),
  );
  r.patch('/care/links/:id', requireAuth, requireRole('patient', 'caregiver'), validate(IdParams, 'params'), validate(CareLinkPatchBody, 'body'), (req, res) =>
    void res.json(svc.patch(req.user!.id, req.user!.role, String(req.params.id), req.body)),
  );
  r.get('/care/patients', requireAuth, requireRole('caregiver'), (req, res) => void res.json({ items: svc.patients(req.user!.id) }));
  r.get('/care/patients/:id/adherence', requireAuth, requireRole('caregiver'), validate(IdParams, 'params'), validate(Days, 'query'), (req, res) => {
    svc.authorizeRead(req.user!.id, String(req.params.id), 'adherence');
    res.json(adherenceFor(d, String(req.params.id), (req.query as any).days));
  });
  r.get('/care/patients/:id/intake', requireAuth, requireRole('caregiver'), validate(IdParams, 'params'), validate(HistoryQuery, 'query'), (req, res) => {
    svc.authorizeRead(req.user!.id, String(req.params.id), 'intake');
    res.json(listIntake(d.db, String(req.params.id), req.query as any, d.clock.now()));
  });
  return r;
}
