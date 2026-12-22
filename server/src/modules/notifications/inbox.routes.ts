import { Router } from 'express';
import { z } from 'zod';
import { Pagination } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { requireAuth } from '../../core/auth.js';
import { requireRole } from '../../core/rbac.js';
import { validate } from '../../core/validate.js';
import { listInbox, markAllRead, markRead } from './inbox.js';

const IdParams = z.object({ id: z.string().uuid() });
const ListQuery = Pagination.extend({ unread: z.enum(['true', 'false']).optional() });

/** The in-app feed. Administrators have no feed: it carries medical data (BR-08). */
export function inboxRoutes(d: AppDeps): Router {
  const r = Router();
  const guard = [requireAuth, requireRole('patient', 'caregiver')];
  r.get('/notifications', ...guard, validate(ListQuery, 'query'), (req, res) => {
    const q = req.query as unknown as z.infer<typeof ListQuery>;
    res.json(listInbox(d.db, req.user!.id, { page: q.page, limit: q.limit, unread: q.unread === 'true' }, d.clock.now()));
  });
  r.post('/notifications/read-all', ...guard, (req, res) => void res.json({ updated: markAllRead(d.db, req.user!.id, d.clock.now()) }));
  r.post('/notifications/:id/read', ...guard, validate(IdParams, 'params'), (req, res) => {
    markRead(d.db, req.user!.id, String(req.params.id), d.clock.now());
    res.status(204).end();
  });
  return r;
}
