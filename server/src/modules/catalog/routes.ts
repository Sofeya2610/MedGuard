import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../core/deps.js';
import { requireAuth } from '../../core/auth.js';
import { validate } from '../../core/validate.js';
import { searchConditions } from './conditions.js';
import { searchDrugs } from './search.js';
import { getDrug, getDrugLabel } from './service.js';

const SearchQuery = z.object({
  q: z.string().max(20000).default(''),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
const IdParams = z.object({ id: z.coerce.number().int().positive() });
const CondQuery = z.object({ q: z.string().max(100).default('') });

export function catalogRoutes(d: AppDeps): Router {
  const r = Router();
  r.use(['/drugs', '/conditions'], requireAuth);
  r.get('/drugs', validate(SearchQuery, 'query'), (req, res) => {
    const { q, limit } = req.query as unknown as z.infer<typeof SearchQuery>;
    const items = searchDrugs(d.db, q, limit);
    res.json({ items, total: items.length, page: 1, limit });
  });
  r.get('/drugs/:id', validate(IdParams, 'params'), (req, res) => void res.json(getDrug(d.db, Number(req.params.id))));
  r.get('/drugs/:id/label', validate(IdParams, 'params'), async (req, res) => {
    res.json(await getDrugLabel(d, Number(req.params.id)));
  });
  r.get('/conditions', validate(CondQuery, 'query'), (req, res) => {
    const items = searchConditions(d.db, (req.query as any).q);
    res.json({ items, total: items.length, page: 1, limit: 20 });
  });
  return r;
}
