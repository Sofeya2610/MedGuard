import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { addChannel, createTestApp, FakeTelegram, makeEvent } from '../../../test/helpers.js';

const tok = (t: string) => /token=([\w-]+)/.exec(t)![1]!;

describe('channels (FR-31..34, TC-11, TC-16)', () => {
  it('email channel needs verification via mailed token before verified=1', async () => {
    const ctx = createTestApp();
    const u = await ctx.login('p@x.com');
    const r = await u.agent.post('/api/v1/channels').send({ type: 'email', address: 'other@x.com' });
    expect(r.status).toBe(201);
    expect(r.body.verified).toBe(false);
    const mail = ctx.deps.mailer.last('other@x.com')!;
    expect((await u.agent.post('/api/v1/channels').send({ type: 'email', address: 'other@x.com' })).status).toBe(409);
    expect((await request(ctx.app).post('/api/v1/channels/verify-email').send({ token: tok(mail.text) })).status).toBe(200);
    const list = await u.agent.get('/api/v1/channels');
    expect(list.body.items.find((c: any) => c.address === 'other@x.com').verified).toBe(true);
    expect((await request(ctx.app).post('/api/v1/channels/verify-email').send({ token: tok(mail.text) })).status).toBe(400);
  });

  it('account email verification creates a default verified email channel', async () => {
    const ctx = createTestApp();
    await request(ctx.app).post('/api/v1/auth/register').send({ email: 'n@x.com', password: 'Str0ng-Password!', fullName: 'N' });
    await request(ctx.app).post('/api/v1/auth/verify-email').send({ token: tok(ctx.deps.mailer.last('n@x.com')!.text) });
    const row: any = ctx.deps.db.prepare("SELECT verified,enabled FROM notification_channels WHERE address='n@x.com'").get();
    expect(row).toEqual({ verified: 1, enabled: 1 });
  });

  it('push subscribe stores {endpoint,keys}; re-subscribe updates; public key endpoint', async () => {
    const ctx = createTestApp({}, { env: { VAPID_PUBLIC_KEY: 'PUBKEY', VAPID_PRIVATE_KEY: 'PRIV' } });
    const u = await ctx.login('p@x.com');
    const sub = { endpoint: 'https://push.example/abc', keys: { p256dh: 'k1', auth: 'k2' } };
    expect((await u.agent.post('/api/v1/channels/push/subscribe').send(sub)).status).toBe(201);
    expect((await u.agent.post('/api/v1/channels/push/subscribe').send({ ...sub, keys: { p256dh: 'k9', auth: 'k2' } })).status).toBe(201);
    const row: any = ctx.deps.db.prepare("SELECT push_subscription, verified FROM notification_channels WHERE type='push'").get();
    expect(JSON.parse(row.push_subscription).keys.p256dh).toBe('k9');
    expect((ctx.deps.db.prepare("SELECT count(*) c FROM notification_channels WHERE type='push'").get() as any).c).toBe(1);
    expect(row.verified).toBe(1);
    expect((await u.agent.get('/api/v1/channels/push/public-key')).body.publicKey).toBe('PUBKEY');
    expect((await u.agent.post('/api/v1/channels/push/subscribe').send({ endpoint: 'not a url', keys: {} })).status).toBe(422);
  });

  it('Telegram: link code is single-use and binds chat id via /start; wrong webhook secret -> 404; replayed update_id ignored', async () => {
    const ctx = createTestApp({}, { env: { TELEGRAM_MODE: 'webhook', TELEGRAM_WEBHOOK_SECRET: 's3cret-webhook' } });
    const u = await ctx.login('p@x.com');
    const { body } = await u.agent.post('/api/v1/channels/telegram/link-code');
    expect(body.code).toMatch(/^[0-9A-F]{10}$/);
    const upd = (id: number, text: string) => ({ update_id: id, message: { text, chat: { id: 4242 } } });
    expect((await request(ctx.app).post('/api/v1/telegram/webhook/wrong').send(upd(1, `/start ${body.code}`))).status).toBe(404);
    expect((await request(ctx.app).post('/api/v1/telegram/webhook/s3cret-webhook').send(upd(1, `/start ${body.code}`))).status).toBe(200);
    const ch: any = ctx.deps.db.prepare("SELECT address, verified FROM notification_channels WHERE type='telegram'").get();
    expect(ch).toEqual({ address: '4242', verified: 1 });
    expect(ctx.deps.telegram.sent).toHaveLength(1);
    // replayed update id is ignored (no second message)
    await request(ctx.app).post('/api/v1/telegram/webhook/s3cret-webhook').send(upd(1, `/start ${body.code}`));
    expect(ctx.deps.telegram.sent).toHaveLength(1);
    // code cannot be reused
    await request(ctx.app).post('/api/v1/telegram/webhook/s3cret-webhook').send(upd(2, `/start ${body.code}`));
    expect(ctx.deps.telegram.sent[1]!.text).toMatch(/недійсний/);
    expect((ctx.deps.db.prepare("SELECT count(*) c FROM notification_channels WHERE type='telegram'").get() as any).c).toBe(1);
  });

  it('Telegram code expires after 10 minutes', async () => {
    const ctx = createTestApp({}, { env: { TELEGRAM_MODE: 'webhook', TELEGRAM_WEBHOOK_SECRET: 's3cret-webhook' } });
    const u = await ctx.login('p@x.com');
    const { body } = await u.agent.post('/api/v1/channels/telegram/link-code');
    ctx.deps.clock.advance(11 * 60_000);
    await request(ctx.app).post('/api/v1/telegram/webhook/s3cret-webhook').send({ update_id: 5, message: { text: `/start ${body.code}`, chat: { id: 1 } } });
    expect((ctx.deps.db.prepare("SELECT count(*) c FROM notification_channels WHERE type='telegram'").get() as any).c).toBe(0);
  });

  it('Telegram: the link code comes with a direct link to the bot', async () => {
    const telegram = Object.assign(new FakeTelegram(), { botUsername: async () => 'medguard_bot' });
    const ctx = createTestApp({ telegram }, { env: { TELEGRAM_MODE: 'polling', TELEGRAM_BOT_TOKEN: '1:x' } });
    const { body } = await (await ctx.login('p@x.com')).agent.post('/api/v1/channels/telegram/link-code');
    expect(body).toMatchObject({ enabled: true, botUrl: `https://t.me/medguard_bot?start=${body.code}` });
  });

  it('Telegram: the code still works by hand when the bot name is unavailable; mode off is reported', async () => {
    const telegram = Object.assign(new FakeTelegram(), { botUsername: async () => Promise.reject(new Error('offline')) });
    const on = createTestApp({ telegram }, { env: { TELEGRAM_MODE: 'polling', TELEGRAM_BOT_TOKEN: '1:x' } });
    expect((await (await on.login('p@x.com')).agent.post('/api/v1/channels/telegram/link-code')).body).toMatchObject({ enabled: true, botUrl: null });
    const off = createTestApp();
    expect((await (await off.login('p@x.com')).agent.post('/api/v1/channels/telegram/link-code')).body).toMatchObject({ enabled: false, botUrl: null });
  });

  it('Telegram: /start without a code explains how to connect', async () => {
    const ctx = createTestApp({}, { env: { TELEGRAM_MODE: 'webhook', TELEGRAM_WEBHOOK_SECRET: 's3cret-webhook' } });
    await request(ctx.app).post('/api/v1/telegram/webhook/s3cret-webhook').send({ update_id: 1, message: { text: '/start', chat: { id: 1 } } });
    expect(ctx.deps.telegram.sent[0]!.text).toMatch(/Налаштування → Нагадування/);
  });

  it('Telegram: with two accounts in one chat a button acts on the account that owns the dose', async () => {
    const ctx = createTestApp({}, { seed: true, env: { TELEGRAM_MODE: 'webhook', TELEGRAM_WEBHOOK_SECRET: 's3cret-webhook' } });
    const first = await ctx.login('first@x.com');
    const second = await ctx.login('second@x.com');
    const other = await ctx.login('other@x.com');
    addChannel(ctx, first.id, 'telegram', { address: '4242' });
    addChannel(ctx, second.id, 'telegram', { address: '4242' });
    addChannel(ctx, other.id, 'telegram', { address: '9999' });
    const plannedAt = ctx.deps.clock.now().toISOString();
    const events = [first, second, other].map((u) => makeEvent(ctx, u.id, { plannedAt }).eventId);
    for (const [i, id] of events.entries())
      await request(ctx.app)
        .post('/api/v1/telegram/webhook/s3cret-webhook')
        .send({ update_id: i + 1, callback_query: { data: `take:${id}`, message: { chat: { id: 4242 } } } });
    const status = (id: string) => (ctx.deps.db.prepare('SELECT status FROM intake_events WHERE id=?').get(id) as any).status;
    // the third dose belongs to a person who is not linked to this chat
    expect(events.map(status)).toEqual(['taken', 'taken', 'planned']);
  });

  it('PATCH quiet hours / enabled and DELETE; IDOR returns 404; admin forbidden', async () => {
    const ctx = createTestApp();
    const a = await ctx.login('a@x.com');
    const b = await ctx.login('b@x.com');
    const ch = await a.agent.post('/api/v1/channels').send({ type: 'email', address: 'a2@x.com' });
    const p = await a.agent.patch(`/api/v1/channels/${ch.body.id}`).send({ quietFrom: '22:00', quietTo: '07:00', enabled: false });
    expect(p.body).toMatchObject({ quietFrom: '22:00', quietTo: '07:00', enabled: false });
    expect((await a.agent.patch(`/api/v1/channels/${ch.body.id}`).send({ quietFrom: '25:00' })).status).toBe(422);
    expect((await b.agent.patch(`/api/v1/channels/${ch.body.id}`).send({ enabled: true })).status).toBe(404);
    expect((await b.agent.delete(`/api/v1/channels/${ch.body.id}`)).status).toBe(404);
    expect((await a.agent.delete(`/api/v1/channels/${ch.body.id}`)).status).toBe(204);
    const admin = await ctx.login('adm@x.com', { role: 'admin' });
    expect((await admin.agent.get('/api/v1/channels')).status).toBe(403);
  });
});
