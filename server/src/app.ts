import express, { type Express, type Router } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppDeps } from './core/deps.js';
import { errorHandler, notFoundHandler } from './core/errors.js';
import { apiLimiter, authLimiter } from './core/rate-limit.js';
import { healthRouter } from './modules/health/routes.js';
import { mountModules } from './modules/index.js';
import { DRLZ_UPLOAD_PATH } from './modules/admin/routes.js';
import { mountDocs } from './docs/serve.js';

export function buildApp(deps: AppDeps): Express {
  const { config } = deps;
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  app.set('trust proxy', config.trustProxy);
  app.locals.deps = deps;

  // request id first so every response (incl. errors) carries it
  app.use((req, res, next) => {
    const incoming = req.header('x-request-id');
    const id = incoming && /^[\w.-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    (req as any).id = id;
    res.setHeader('x-request-id', id);
    next();
  });
  app.use(pinoHttp({ logger: deps.logger, genReqId: (req) => (req as any).id, autoLogging: config.nodeEnv !== 'test' }));
  app.use(helmet());
  if (config.nodeEnv !== 'production') app.use(cors({ origin: config.appUrl, credentials: true }));
  app.use((req, res, next) => {
    res.on('finish', () => deps.metrics.httpRequests.inc({ method: req.method, status: String(res.statusCode) }));
    next();
  });
  const smallJson = express.json({ limit: '100kb' });
  // the register upload is parsed by its own route, after authentication
  app.use((req, res, next) => (req.path === `/api/v1${DRLZ_UPLOAD_PATH}` ? next() : smallJson(req, res, next)));
  app.use(cookieParser());

  app.use(healthRouter(deps));

  const api: Router = express.Router();
  api.use(apiLimiter(config, deps.clock));
  api.use('/auth', authLimiter(config));
  mountModules(api, deps);
  app.use('/api/v1', api);
  mountDocs(app, deps);

  // production: serve the built SPA from the same origin, with SPA fallback for non-API GET
  const webDist = config.webDistDir ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../client/dist');
  if (config.nodeEnv === 'production' && existsSync(join(webDist, 'index.html'))) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/|health|metrics).*/, (_req, res) => res.sendFile(join(webDist, 'index.html')));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

