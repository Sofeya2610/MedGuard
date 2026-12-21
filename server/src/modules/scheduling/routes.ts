import { Router } from 'express';
import { z } from 'zod';
import { SchedulesPutBody } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { requireAuth } from '../../core/auth.js';
import { requireConsent } from '../../core/consent.js';
import { requireRole } from '../../core/rbac.js';
import { validate } from '../../core/validate.js';
import { HttpError } from '../../core/errors.js';
import { scheduleRow } from '../prescriptions/service.js';
import { replaceSchedules } from './service.js';

const IdParams = z.object({ id: z.string().uuid() });

export function schedulingRoutes(d: AppDeps): Router {
  const r = Router();
  const guard = [requireAuth, requireRole('patient'), requireConsent('health_data')];
  const list = (userId: string, id: string) => {
    const rx = d.db.prepare('SELECT 1 FROM prescriptions WHERE id=? AND patient_id=?').get(id, userId);
    if (!rx) throw new HttpError(404, 'not_found', 'Prescription not found');
    return (d.db.prepare('SELECT * FROM schedules WHERE prescription_id=? AND active=1 ORDER BY time_of_day').all(id) as any[]).map(scheduleRow);
  };
  r.get('/prescriptions/:id/schedules', ...guard, validate(IdParams, 'params'), (req, res) =>
    void res.json({ items: list(req.user!.id, String(req.params.id)) }),
  );
  r.put('/prescriptions/:id/schedules', ...guard, validate(IdParams, 'params'), validate(SchedulesPutBody, 'body'), (req, res) => {
    replaceSchedules(d, req.user!.id, String(req.params.id), req.body.schedules);
    res.json({ items: list(req.user!.id, String(req.params.id)) });
  });
  return r;
}
