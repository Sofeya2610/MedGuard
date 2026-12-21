import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp } from '../../../test/helpers.js';

const PW = 'Str0ng-Password!';
const tokenFrom = (text: string) => /token=([\w-]+)/.exec(text)![1]!;

async function registerAndVerify(ctx: ReturnType<typeof createTestApp>, email = 'a@x.com') {
  const r = await request(ctx.app).post('/api/v1/auth/register').send({ email, password: PW, fullName: 'Test User' });
  expect(r.status).toBe(201);
  const mail = ctx.deps.mailer.last(email)!;
  const v = await request(ctx.app).post('/api/v1/auth/verify-email').send({ token: tokenFrom(mail.text) });
  expect(v.status).toBe(200);
}
const login = (ctx: ReturnType<typeof createTestApp>, email = 'a@x.com', password = PW) =>
  request(ctx.app).post('/api/v1/auth/login').send({ email, password });

describe('auth (TC-01, TC-02, TC-17)', () => {
  it('register -> verification mail; login blocked until verified; then OK with HttpOnly SameSite=Strict cookie', async () => {
    const ctx = createTestApp();
    const r = await request(ctx.app).post('/api/v1/auth/register').send({ email: 'a@x.com', password: PW, fullName: 'A' });
    expect(r.status).toBe(201);
    expect(ctx.deps.mailer.last('a@x.com')?.text).toContain('/verify-email?token=');
    const blocked = await login(ctx);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('email_not_verified');
    await request(ctx.app).post('/api/v1/auth/verify-email').send({ token: tokenFrom(ctx.deps.mailer.last('a@x.com')!.text) });
    const ok = await login(ctx);
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toBeTruthy();
    const cookie = (ok.headers['set-cookie'] as unknown as string[])[0]!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(JSON.stringify(ok.body)).not.toMatch(/password/i);
  });

  it('verification token is single use', async () => {
    const ctx = createTestApp();
    await request(ctx.app).post('/api/v1/auth/register').send({ email: 'a@x.com', password: PW, fullName: 'A' });
    const t = tokenFrom(ctx.deps.mailer.last('a@x.com')!.text);
    expect((await request(ctx.app).post('/api/v1/auth/verify-email').send({ token: t })).status).toBe(200);
    expect((await request(ctx.app).post('/api/v1/auth/verify-email').send({ token: t })).status).toBe(400);
  });

  it('GET /me works with access token, 401 when expired (+16 min)', async () => {
    const ctx = createTestApp();
    await registerAndVerify(ctx);
    const { body } = await login(ctx);
    const me = await request(ctx.app).get('/api/v1/me').set('Authorization', `Bearer ${body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.email).toBe('a@x.com');
    ctx.deps.clock.advance(16 * 60_000);
    const old = await request(ctx.app).get('/api/v1/me').set('Authorization', `Bearer ${body.accessToken}`);
    expect(old.status).toBe(401);
  });

  it('refresh rotates the cookie; replaying the old one revokes the whole family', async () => {
    const ctx = createTestApp();
    await registerAndVerify(ctx);
    const l = await login(ctx);
    const c1 = (l.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    const r1 = await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', c1);
    expect(r1.status).toBe(200);
    expect(r1.body.accessToken).toBeTruthy();
    const c2 = (r1.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    expect(c2).not.toBe(c1);
    // replay old
    expect((await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', c1)).status).toBe(401);
    // the new one is now revoked too (family)
    expect((await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', c2)).status).toBe(401);
  });

  it('refresh without cookie 401; logout revokes', async () => {
    const ctx = createTestApp();
    await registerAndVerify(ctx);
    expect((await request(ctx.app).post('/api/v1/auth/refresh')).status).toBe(401);
    const l = await login(ctx);
    const c = (l.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    expect((await request(ctx.app).post('/api/v1/auth/logout').set('Cookie', c)).status).toBe(204);
    expect((await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', c)).status).toBe(401);
  });

  it('refresh token expires after 30 days', async () => {
    const ctx = createTestApp();
    await registerAndVerify(ctx);
    const l = await login(ctx);
    const c = (l.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    ctx.deps.clock.advance(31 * 86_400_000);
    expect((await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', c)).status).toBe(401);
  });

  it('duplicate email 409; weak password 422; admin role rejected 422; wrong password 401', async () => {
    const ctx = createTestApp();
    await registerAndVerify(ctx);
    expect((await request(ctx.app).post('/api/v1/auth/register').send({ email: 'A@x.com', password: PW, fullName: 'A' })).status).toBe(409);
    expect((await request(ctx.app).post('/api/v1/auth/register').send({ email: 'b@x.com', password: 'short', fullName: 'B' })).status).toBe(422);
    expect((await request(ctx.app).post('/api/v1/auth/register').send({ email: 'c@x.com', password: PW, fullName: 'C', role: 'admin' })).status).toBe(422);
    expect((await login(ctx, 'a@x.com', 'Wrong-Password-1')).status).toBe(401);
    expect((await login(ctx, 'nobody@x.com')).status).toBe(401);
  });

  it('11 login attempts per minute -> 429', async () => {
    const ctx = createTestApp({}, { env: { AUTH_RATE_LIMIT_PER_MIN: '10' } });
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await login(ctx, 'x@x.com', 'whatever-123')).status;
    expect(last).toBe(429);
  });

  it('forgot-password never reveals whether the user exists; reset works once and kills refresh tokens', async () => {
    const ctx = createTestApp();
    await registerAndVerify(ctx);
    const l = await login(ctx);
    const cookie = (l.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    expect((await request(ctx.app).post('/api/v1/auth/forgot-password').send({ email: 'ghost@x.com' })).status).toBe(202);
    const before = ctx.deps.mailer.outbox.length;
    expect((await request(ctx.app).post('/api/v1/auth/forgot-password').send({ email: 'a@x.com' })).status).toBe(202);
    expect(ctx.deps.mailer.outbox.length).toBe(before + 1);
    const token = tokenFrom(ctx.deps.mailer.last('a@x.com')!.text);
    const NEW = 'Another-Passw0rd!';
    expect((await request(ctx.app).post('/api/v1/auth/reset-password').send({ token, password: NEW })).status).toBe(200);
    expect((await request(ctx.app).post('/api/v1/auth/reset-password').send({ token, password: NEW })).status).toBe(400);
    expect((await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(401);
    expect((await login(ctx, 'a@x.com', PW)).status).toBe(401);
    expect((await login(ctx, 'a@x.com', NEW)).status).toBe(200);
  });

  it('reset token expires after 15 minutes', async () => {
    const ctx = createTestApp();
    await registerAndVerify(ctx);
    await request(ctx.app).post('/api/v1/auth/forgot-password').send({ email: 'a@x.com' });
    const token = tokenFrom(ctx.deps.mailer.last('a@x.com')!.text);
    ctx.deps.clock.advance(16 * 60_000);
    expect((await request(ctx.app).post('/api/v1/auth/reset-password').send({ token, password: 'Another-Passw0rd!' })).status).toBe(400);
  });

  it('stores only hashes of refresh tokens; passwords hashed with configured cost', async () => {
    const ctx = createTestApp();
    await registerAndVerify(ctx);
    const l = await login(ctx);
    const raw = (l.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!.split('=')[1]!;
    const rows = ctx.deps.db.prepare('SELECT token_hash FROM refresh_tokens').all() as any[];
    expect(rows.every((r) => r.token_hash !== raw && r.token_hash.length === 64)).toBe(true);
    const u: any = ctx.deps.db.prepare('SELECT password_hash FROM users').get();
    expect(u.password_hash).toMatch(/^\$2[aby]\$04\$/);
  });

  it('caregiver invited before registering is linked on registration', async () => {
    const ctx = createTestApp();
    const p = await ctx.login('patient@x.com');
    ctx.deps.db
      .prepare(`INSERT INTO care_links(id,patient_id,invite_email,status,created_at) VALUES ('11111111-1111-4111-8111-111111111111',?,?,'pending',?)`)
      .run(p.id, 'cg@x.com', ctx.deps.clock.now().toISOString());
    await request(ctx.app).post('/api/v1/auth/register').send({ email: 'cg@x.com', password: PW, fullName: 'CG', role: 'caregiver' });
    const row: any = ctx.deps.db.prepare('SELECT caregiver_id FROM care_links').get();
    expect(row.caregiver_id).toBeTruthy();
  });
});
