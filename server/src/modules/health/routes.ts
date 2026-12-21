import { Router } from 'express';
import type { AppDeps } from '../../core/deps.js';
import { OffsetClock } from '../../core/clock.js';

export function healthRouter(deps: AppDeps): Router {
  const r = Router();
  const health = (_req: any, res: any) => {
    let db = 'ok';
    try {
      deps.db.prepare('SELECT 1').get();
    } catch {
      db = 'error';
    }
    res.status(db === 'ok' ? 200 : 503).json({ status: db === 'ok' ? 'ok' : 'degraded', db });
  };
  r.get('/health', health);
  r.get('/api/v1/health', health);
  r.get('/metrics', async (_req, res) => {
    res.type(deps.metrics.registry.contentType).send(await deps.metrics.registry.metrics());
  });
  // development convenience: read back mails captured by the console mail driver (never in production)
  if (deps.config.nodeEnv !== 'production') {
    r.get('/api/v1/dev/outbox', (_req, res) => {
      res.json({ mail: (deps.mailer as any).outbox ?? [] });
    });
  }
  // e2e only (NODE_ENV=test): shift the server clock so reminder / MISSED scenarios run in seconds
  if (deps.config.nodeEnv === 'test' && deps.clock instanceof OffsetClock) {
    const clock = deps.clock;
    r.post('/api/v1/dev/clock', (req, res) => {
      const ms = Number(req.body?.offsetMs);
      if (!Number.isFinite(ms) || Math.abs(ms) > 400 * 86_400_000) return void res.status(422).json({ detail: 'offsetMs out of range' });
      clock.offsetMs = ms;
      res.json({ offsetMs: ms, now: clock.now().toISOString() });
    });
  }
  return r;
}
