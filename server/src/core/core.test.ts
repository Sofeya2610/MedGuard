import { describe, expect, it } from 'vitest';
import request from 'supertest';
import express from 'express';
import { createTestApp } from '../../test/helpers.js';
import { TtlCache } from './cache.js';
import { FakeClock } from './clock.js';
import { HttpError } from './errors.js';
import { validate } from './validate.js';
import { z } from 'zod';

describe('http core', () => {
  it('unknown route -> 404 problem details', async () => {
    const { app } = createTestApp();
    const r = await request(app).get('/api/v1/nope');
    expect(r.status).toBe(404);
    expect(r.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(r.body).toMatchObject({ status: 404, title: 'Not Found' });
    expect(r.body.type).toBeTruthy();
  });

  it('request id, no x-powered-by, helmet headers', async () => {
    const { app } = createTestApp();
    const r = await request(app).get('/health');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'ok', db: 'ok' });
    expect(r.headers['x-request-id']).toBeTruthy();
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['strict-transport-security']).toBeTruthy();
  });

  it('metrics expose http_requests_total', async () => {
    const { app } = createTestApp();
    await request(app).get('/health');
    const r = await request(app).get('/metrics');
    expect(r.text).toContain('http_requests_total');
  });

  it('malformed JSON -> 400, never 500', async () => {
    const { app } = createTestApp();
    const r = await request(app).post('/api/v1/nope').set('Content-Type', 'application/json').send('{bad');
    expect(r.status).toBe(400);
  });

  it('zod failure -> 422 with errors[].path; HttpError status preserved; unhandled -> 500 without stack', async () => {
    const ctx = createTestApp();
    // extra routes mounted via a throwaway app sharing the real error handler
    const { errorHandler } = await import('./errors.js');
    const app = express();
    app.locals.deps = ctx.deps;
    app.use(express.json());
    app.post('/v', validate(z.object({ a: z.number() }), 'body'), (_q, s) => void s.json({ ok: true }));
    app.get('/c', () => {
      throw new HttpError(409, 'dup', 'duplicate');
    });
    app.get('/x', () => {
      throw new Error('secret internals');
    });
    app.use(errorHandler);
    const v = await request(app).post('/v').send({ a: 'x' });
    expect(v.status).toBe(422);
    expect(v.body.errors[0].path).toBe('a');
    expect((await request(app).get('/c')).status).toBe(409);
    const x = await request(app).get('/x');
    expect(x.status).toBe(500);
    expect(JSON.stringify(x.body)).not.toMatch(/secret internals|at .*\.ts/);
  });

  it('TtlCache expires with FakeClock and evicts oldest at maxEntries', () => {
    const clock = new FakeClock();
    const c = new TtlCache<number>({ ttlMs: 1000, maxEntries: 2, clock });
    c.set('a', 1);
    c.set('b', 2);
    c.set('c', 3);
    expect(c.get('a')).toBeUndefined();
    expect(c.size()).toBe(2);
    clock.advance(1001);
    expect(c.get('b')).toBeUndefined();
  });

  it('requireRole(admin) rejects a patient token, requireAuth rejects missing/expired token', async () => {
    const ctx = createTestApp();
    const { requireAuth } = await import('./auth.js');
    const { requireRole } = await import('./rbac.js');
    const app = express();
    app.locals.deps = ctx.deps;
    const { errorHandler } = await import('./errors.js');
    app.get('/admin', requireAuth, requireRole('admin'), (_q, s) => void s.json({ ok: 1 }));
    app.use(errorHandler);
    const p = await ctx.login('p@x.com');
    expect((await request(app).get('/admin')).status).toBe(401);
    expect((await request(app).get('/admin').set('Authorization', `Bearer ${p.token}`)).status).toBe(403);
    const a = await ctx.login('a@x.com', { role: 'admin' });
    expect((await request(app).get('/admin').set('Authorization', `Bearer ${a.token}`)).status).toBe(200);
    ctx.deps.clock.advance(16 * 60_000);
    expect((await request(app).get('/admin').set('Authorization', `Bearer ${a.token}`)).status).toBe(401);
  });

  it('11th call to /auth/* within a minute -> 429', async () => {
    const { app } = createTestApp({}, { env: { AUTH_RATE_LIMIT_PER_MIN: '10' } });
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await request(app).post('/api/v1/auth/ping')).status;
    expect(last).toBe(429);
  });
});
