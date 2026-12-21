import { Router } from 'express';
import { z } from 'zod';
import { PrescriptionCreateBody, PrescriptionPatchBody, RX_STATUSES } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { requireAuth } from '../../core/auth.js';
import { requireConsent } from '../../core/consent.js';
import { requireRole } from '../../core/rbac.js';
import { validate } from '../../core/validate.js';
import { HttpError } from '../../core/errors.js';
import type { CompatibilityService } from '../interaction/service.js';
import { PrescriptionService } from './service.js';

const IdParams = z.object({ id: z.string().uuid() });
const ListQuery = z.object({
  status: z.enum(RX_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function prescriptionRoutes(d: AppDeps, compat: CompatibilityService, svc = new PrescriptionService(d, compat)): Router {
  const r = Router();
  const guard = [requireAuth, requireRole('patient'), requireConsent('health_data')];
  r.get('/prescriptions', ...guard, validate(ListQuery, 'query'), (req, res) => {
    const q = req.query as unknown as z.infer<typeof ListQuery>;
    res.json(svc.list(req.user!.id, q.status, q.page, q.limit));
  });
  r.post('/prescriptions', ...guard, validate(PrescriptionCreateBody, 'body'), async (req, res) => {
    const key = req.header('Idempotency-Key');
    if (key !== undefined && !/^[\w.:-]{8,100}$/.test(key)) throw new HttpError(422, 'validation_failed', 'Invalid Idempotency-Key');
    const out = await svc.create(req.user!.id, req.body, key);
    if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
    res.status(out.status).json(out.body);
  });
  r.get('/prescriptions/:id', ...guard, validate(IdParams, 'params'), (req, res) => void res.json(svc.get(req.user!.id, String(req.params.id))));
  r.patch('/prescriptions/:id', ...guard, validate(IdParams, 'params'), validate(PrescriptionPatchBody, 'body'), async (req, res) => {
    res.json(await svc.patch(req.user!.id, String(req.params.id), req.body));
  });
  r.delete('/prescriptions/:id', ...guard, validate(IdParams, 'params'), (req, res) => {
    svc.cancel(req.user!.id, String(req.params.id));
    res.status(204).end();
  });
  return r;
}
