import type { Express, NextFunction, Request, Response } from 'express';
import swaggerUi from 'swagger-ui-express';
import type { AppDeps } from '../core/deps.js';
import { buildOpenApi } from './openapi.js';

/** GET /api/docs.json (OpenAPI 3.1 generated from the shared zod schemas) and GET /api/docs (Swagger UI). */
export function mountDocs(app: Express, _deps: AppDeps): void {
  let doc: Record<string, any> | undefined;
  const get = () => (doc ??= buildOpenApi());
  app.get('/api/docs.json', (_req, res) => void res.json(get()));
  // Swagger UI ships inline scripts/styles: relax CSP for this one path only
  app.use('/api/docs', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:");
    next();
  }, swaggerUi.serve, (req: Request, res: Response, next: NextFunction) => swaggerUi.setup(get(), { customSiteTitle: 'MedGuard API' })(req, res, next));
}
