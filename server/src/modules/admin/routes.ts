import express, { Router } from 'express';
import { z } from 'zod';
import { AdminRuleBody, DrugMappingPutBody, Pagination } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { requireAuth } from '../../core/auth.js';
import { requireRole } from '../../core/rbac.js';
import { validate } from '../../core/validate.js';
import { HttpError } from '../../core/errors.js';
import { SYNC_SOURCES, runSync, type SyncSource } from './sync/run.js';
import { addRule, deleteRule, listRules, listSyncRuns, listUnmapped, putDrugMapping } from './service.js';

const SourceParams = z.object({ source: z.enum(SYNC_SOURCES) });
const SyncBody = z
  .object({
    path: z.string().max(500).optional(),
    url: z.string().url().max(500).optional(),
    text: z.string().max(20_000_000).optional(),
    encoding: z.string().max(30).optional(),
    download: z.boolean().optional(),
    createMissing: z.boolean().optional(),
    replaceDemo: z.boolean().optional(),
  })
  .default({});

/** The register CSV (~12 MB) is posted as JSON text, so this one route has its own limit, applied AFTER the admin check. */
export const DRLZ_UPLOAD_PATH = '/admin/sync/drlz';
const uploadJson = express.json({ limit: '40mb' });

/** Reference-data administration. The admin role has NO access to patient data (BR-08). */
export function adminRoutes(d: AppDeps): Router {
  const r = Router();
  const guard = [requireAuth, requireRole('admin')];

  r.post(DRLZ_UPLOAD_PATH, ...guard, uploadJson, (_req, _res, next) => next());
  r.post('/admin/sync/:source', ...guard, validate(SourceParams, 'params'), validate(SyncBody, 'body'), async (req, res) => {
    const run = await runSync(d, String(req.params.source) as SyncSource, req.body, req.user!.id);
    res.json(run);
  });
  r.get('/admin/sync-runs', ...guard, validate(Pagination, 'query'), (req, res) => {
    const q = req.query as unknown as z.infer<typeof Pagination>;
    res.json(listSyncRuns(d, q.page, q.limit));
  });
  r.get('/admin/drug-mapping', ...guard, validate(Pagination, 'query'), (req, res) => {
    const q = req.query as unknown as z.infer<typeof Pagination>;
    res.json(listUnmapped(d, q.page, q.limit));
  });
  r.put('/admin/drug-mapping', ...guard, validate(DrugMappingPutBody, 'body'), (req, res) => void res.json(putDrugMapping(d, req.user!.id, req.body)));
  r.get('/admin/rules', ...guard, (_req, res) => void res.json(listRules(d)));
  r.post('/admin/rules', ...guard, validate(AdminRuleBody, 'body'), (req, res) => void res.status(201).json(addRule(d, req.user!.id, req.body)));
  r.delete('/admin/rules/:id', ...guard, (req, res) => {
    const id = String(req.params.id);
    if (!/^[ic]-\d+$/.test(id)) throw new HttpError(404, 'not_found');
    deleteRule(d, req.user!.id, id);
    res.status(204).end();
  });
  return r;
}
