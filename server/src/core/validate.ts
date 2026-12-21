import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { HttpError } from './errors.js';

export function validate<T>(schema: z.ZodType<T>, source: 'body' | 'query' | 'params'): RequestHandler {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req[source] ?? {});
    if (!parsed.success) {
      const errors = parsed.error.issues.map((i) => ({ path: i.path.join('.') || source, message: i.message }));
      return next(new HttpError(422, 'validation_failed', 'Request validation failed', errors));
    }
    if (source === 'body') req.body = parsed.data;
    else Object.defineProperty(req, source, { value: parsed.data, writable: true, configurable: true, enumerable: true });
    next();
  };
}
