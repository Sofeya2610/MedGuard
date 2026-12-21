import { Router, type Request } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../core/deps.js';
import { requireAuth } from '../../core/auth.js';
import { requireRole } from '../../core/rbac.js';
import { getConsent } from '../../core/consent.js';
import { validate } from '../../core/validate.js';
import { HttpError } from '../../core/errors.js';
import { CareService } from '../care/service.js';
import { ReportService } from './service.js';

const RangeQuery = z.object({
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  patientId: z.string().uuid().optional(),
});

export function reportRoutes(d: AppDeps, svc = new ReportService(d), care = new CareService(d)): Router {
  const r = Router();
  const guard = [requireAuth, requireRole('patient', 'caregiver')];

  /** Patients export their own data; caregivers only for an accepted link with can_view_history. */
  const subject = (req: Request, what: string): string => {
    const q = req.query as z.infer<typeof RangeQuery>;
    if (req.user!.role === 'caregiver') {
      if (!q.patientId) throw new HttpError(422, 'validation_failed', 'patientId is required for caregivers', [{ path: 'patientId', message: 'required' }]);
      care.authorizeRead(req.user!.id, q.patientId, `report_${what}`);
      return q.patientId;
    }
    if (q.patientId && q.patientId !== req.user!.id) throw new HttpError(403, 'forbidden', 'You can only export your own data');
    if (!getConsent(d.db, req.user!.id, 'health_data')) throw new HttpError(403, 'consent_required', 'Consent to process health data is required');
    return req.user!.id;
  };
  const noStore = (res: any) => res.setHeader('Cache-Control', 'no-store');

  r.get('/reports/adherence.pdf', ...guard, validate(RangeQuery, 'query'), async (req, res) => {
    const id = subject(req, 'adherence');
    const q = req.query as z.infer<typeof RangeQuery>;
    const buf = await svc.adherencePdf(id, q.from, q.to);
    noStore(res);
    res.type('application/pdf').setHeader('Content-Disposition', 'attachment; filename="medguard-adherence.pdf"');
    res.send(buf);
  });
  r.get('/reports/course.pdf', ...guard, validate(RangeQuery, 'query'), async (req, res) => {
    const id = subject(req, 'course');
    const buf = await svc.coursePdf(id);
    noStore(res);
    res.type('application/pdf').setHeader('Content-Disposition', 'attachment; filename="medguard-course.pdf"');
    res.send(buf);
  });
  r.get('/reports/intake.csv', ...guard, validate(RangeQuery, 'query'), (req, res) => {
    const id = subject(req, 'intake');
    const q = req.query as z.infer<typeof RangeQuery>;
    const csv = svc.intakeCsv(id, q.from, q.to);
    noStore(res);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8').setHeader('Content-Disposition', 'attachment; filename="medguard-intake.csv"');
    res.send(csv);
  });
  return r;
}
