import { Router } from 'express';
import { z } from 'zod';
import { CheckCreateBody, Pagination, PrescriptionPreviewBody } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { requireAuth } from '../../core/auth.js';
import { requireConsent } from '../../core/consent.js';
import { requireRole } from '../../core/rbac.js';
import { validate } from '../../core/validate.js';
import { CompatibilityService, getCheck, listChecks } from './service.js';

const IdParams = z.object({ id: z.string().uuid() });

export function interactionRoutes(d: AppDeps, svc = new CompatibilityService(d)): Router {
  const r = Router();
  // patient-only: health data (admin and caregivers must never reach these, BR-08)
  const guard = [requireAuth, requireRole('patient'), requireConsent('health_data')];
  r.post('/prescriptions/preview-check', ...guard, validate(PrescriptionPreviewBody, 'body'), async (req, res) => {
    const out = await svc.preview(req.user!.id, req.body.drugId);
    res.setHeader('X-Cache', out.cached ? 'HIT' : 'MISS');
    const { cached: _c, ...rest } = out;
    res.json(rest);
  });
  r.post('/checks', ...guard, validate(CheckCreateBody, 'body'), async (req, res) => {
    res.status(201).json(await svc.runFull(req.user!.id, req.body.trigger));
  });
  r.get('/checks', ...guard, validate(Pagination, 'query'), (req, res) => {
    const { page, limit } = req.query as unknown as z.infer<typeof Pagination>;
    res.json(listChecks(d.db, req.user!.id, page, limit));
  });
  r.get('/checks/:id', ...guard, validate(IdParams, 'params'), (req, res) => void res.json(getCheck(d.db, req.user!.id, String(req.params.id))));
  r.post('/findings/:id/acknowledge', ...guard, validate(IdParams, 'params'), (req, res) =>
    void res.json(svc.acknowledge(req.user!.id, String(req.params.id))),
  );
  return r;
}
