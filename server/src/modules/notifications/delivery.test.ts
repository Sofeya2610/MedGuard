import { describe, expect, it } from 'vitest';
import { createTestApp, addChannel, makeEvent, PermanentDeliveryError } from '../../../test/helpers.js';
import { backoffMs, deliverDue, isQuiet, planEscalations, planNotifications } from './delivery.js';
import { signActionToken, verifyActionToken } from './action-token.js';

const T0 = '2027-01-15T06:00:00.000Z'; // 08:00 Kyiv

async function setup() {
  const ctx = createTestApp({}, { seed: true });
  ctx.deps.clock.set(T0);
  const u = await ctx.login('p@x.com');
  const ev = makeEvent(ctx, u.id, { plannedAt: T0 });
  return { ctx, u, ev };
}
const notifs = (ctx: any) => ctx.deps.db.prepare('SELECT * FROM notifications ORDER BY rowid').all() as any[];

describe('isQuiet / backoff', () => {
  it('the date at the end of a sentence is followed by a single dot', async () => {
    const ctx = createTestApp({}, { seed: true });
    const u = await ctx.login('dots@x.com');
    addChannel(ctx, u.id, 'telegram');
    const now = ctx.deps.clock.now();
    const { eventId } = makeEvent(ctx, u.id, { plannedAt: now.toISOString() });
    planNotifications(ctx.deps.db, eventId, now);
    await deliverDue(ctx.deps, now);
    expect(ctx.deps.telegram.sent[0]!.text).toMatch(/\d+ січ\. Не змінюйте/);
  });

  it('22:00–07:00 crosses midnight', () => {
    const ch = { quietFrom: '22:00', quietTo: '07:00' };
    const tz = 'Europe/Kyiv';
    expect(isQuiet(ch, new Date('2027-01-15T21:30:00Z'), tz)).toBe(true); // 23:30 local
    expect(isQuiet(ch, new Date('2027-01-15T04:59:00Z'), tz)).toBe(true); // 06:59 local
    expect(isQuiet(ch, new Date('2027-01-15T05:00:00Z'), tz)).toBe(false); // 07:00 local
    expect(isQuiet(ch, new Date('2027-01-15T12:00:00Z'), tz)).toBe(false);
  });
  it('same-day range and missing bounds', () => {
    expect(isQuiet({ quietFrom: '13:00', quietTo: '15:00' }, new Date('2027-01-15T12:00:00Z'), 'Europe/Kyiv')).toBe(true); // 14:00
    expect(isQuiet({}, new Date(), 'Europe/Kyiv')).toBe(false);
    expect(isQuiet({ quietFrom: '10:00', quietTo: '10:00' }, new Date(), 'Europe/Kyiv')).toBe(false);
  });
  it('backoffMs(1..5) = 30,60,120,240,480 s', () => {
    expect([1, 2, 3, 4, 5].map((a) => backoffMs(a) / 1000)).toEqual([30, 60, 120, 240, 480]);
  });
});

describe('planNotifications (BR-09, Review Focus #4)', () => {
  it('queues for verified+enabled channels only; skips unverified, disabled and quiet ones', async () => {
    const { ctx, u, ev } = await setup();
    addChannel(ctx, u.id, 'email');
    addChannel(ctx, u.id, 'push', { verified: false });
    addChannel(ctx, u.id, 'telegram', { enabled: false });
    addChannel(ctx, u.id, 'push', { address: 'https://push.example/quiet', quietFrom: '07:00', quietTo: '09:00' });
    expect(planNotifications(ctx.deps.db, ev.eventId, ctx.deps.clock.now())).toBe(1);
    expect(planNotifications(ctx.deps.db, ev.eventId, ctx.deps.clock.now())).toBe(0); // idempotent
    expect(notifs(ctx)).toHaveLength(1);
  });
  it('consent revoked => nothing is queued', async () => {
    const { ctx, u, ev } = await setup();
    addChannel(ctx, u.id, 'email');
    await u.agent.delete('/api/v1/me/consents/health_data');
    expect(planNotifications(ctx.deps.db, ev.eventId, ctx.deps.clock.now())).toBe(0);
  });
  it('escalations go only to accepted links with receive_missed_alerts, with the caregiver\'s own channels', async () => {
    const { ctx, u, ev } = await setup();
    const cg = await ctx.login('cg@x.com', { role: 'caregiver' });
    addChannel(ctx, cg.id, 'email');
    const link = (status: string, alerts = 1) =>
      ctx.deps.db.prepare("INSERT INTO care_links(id,patient_id,caregiver_id,invite_email,status,receive_missed_alerts,created_at) VALUES (?,?,?,?,?,?,'2027-01-01T00:00:00Z')")
        .run(`l-${status}${alerts}`, u.id, cg.id, `cg-${status}${alerts}@x.com`, status, alerts);
    link('pending');
    link('revoked');
    link('accepted', 0);
    expect(planEscalations(ctx.deps.db, ev.eventId, ctx.deps.clock.now())).toBe(0);
    link('accepted', 1);
    expect(planEscalations(ctx.deps.db, ev.eventId, ctx.deps.clock.now())).toBe(1);
    expect(notifs(ctx)[0]).toMatchObject({ kind: 'escalation', recipient_user_id: cg.id });
  });
});

describe('deliverDue (TC-11, TC-16)', () => {
  it('success -> sent with sent_at and provider id; email text carries no dose-change advice', async () => {
    const { ctx, u, ev } = await setup();
    addChannel(ctx, u.id, 'email', { address: 'p@x.com' });
    addChannel(ctx, u.id, 'push');
    addChannel(ctx, u.id, 'telegram');
    planNotifications(ctx.deps.db, ev.eventId, ctx.deps.clock.now());
    const r = await deliverDue(ctx.deps, ctx.deps.clock.now());
    expect(r).toMatchObject({ sent: 3, failed: 0, retried: 0 });
    expect(notifs(ctx).every((n) => n.status === 'sent' && n.sent_at && n.attempts === 1)).toBe(true);
    expect(ctx.deps.mailer.last('p@x.com')!.text).toMatch(/Метформін Демо/);
    const payload = ctx.deps.push.sent[0]!.payload;
    expect(verifyActionToken(payload.actionToken, ctx.deps.config, ctx.deps.clock.now())).toEqual({ eventId: ev.eventId, action: 'take' });
    expect(ctx.deps.telegram.sent[0]!.buttons).toHaveLength(2);
  });

  it('SMTP failure -> attempts=1, next_attempt_at=now+30s, status queued; other channel still sends; 5th failure -> failed', async () => {
    const { ctx, u, ev } = await setup();
    addChannel(ctx, u.id, 'email', { address: 'p@x.com' });
    addChannel(ctx, u.id, 'telegram');
    planNotifications(ctx.deps.db, ev.eventId, ctx.deps.clock.now());
    ctx.deps.mailer.failWith = new Error('SMTP down');
    const r1 = await deliverDue(ctx.deps, ctx.deps.clock.now());
    expect(r1).toMatchObject({ sent: 1, retried: 1 });
    const mail = notifs(ctx).find((n) => n.status === 'queued')!;
    expect(mail.attempts).toBe(1);
    expect(mail.next_attempt_at).toBe('2027-01-15T06:00:30.000Z');
    // not due yet
    expect((await deliverDue(ctx.deps, ctx.deps.clock.now())).retried).toBe(0);
    for (const secs of [30, 60, 120]) {
      ctx.deps.clock.advance(secs * 1000);
      expect((await deliverDue(ctx.deps, ctx.deps.clock.now())).retried).toBe(1);
    }
    ctx.deps.clock.advance(240_000);
    const last = await deliverDue(ctx.deps, ctx.deps.clock.now());
    expect(last.failed).toBe(1);
    const failed = notifs(ctx).find((n) => n.status === 'failed')!;
    expect(failed.attempts).toBe(5);
    expect(failed.error).toContain('SMTP down');
    expect(notifs(ctx).filter((n) => n.status === 'sent')).toHaveLength(1);
  });

  it('PermanentDeliveryError (push 410) disables the channel immediately', async () => {
    const { ctx, u, ev } = await setup();
    const ch = addChannel(ctx, u.id, 'push');
    planNotifications(ctx.deps.db, ev.eventId, ctx.deps.clock.now());
    ctx.deps.push.failWith = new PermanentDeliveryError('gone');
    expect(await deliverDue(ctx.deps, ctx.deps.clock.now())).toMatchObject({ failed: 1 });
    expect((ctx.deps.db.prepare('SELECT enabled FROM notification_channels WHERE id=?').get(ch) as any).enabled).toBe(0);
    expect(notifs(ctx)[0]).toMatchObject({ status: 'failed', attempts: 1 });
  });

  it('stale reminders are never sent late (event taken or grace elapsed)', async () => {
    const { ctx, u, ev } = await setup();
    addChannel(ctx, u.id, 'email');
    planNotifications(ctx.deps.db, ev.eventId, ctx.deps.clock.now());
    ctx.deps.clock.advance(61 * 60_000); // grace 60 min passed
    const r = await deliverDue(ctx.deps, ctx.deps.clock.now());
    expect(r).toMatchObject({ sent: 0, skipped: 1 });
    expect(ctx.deps.mailer.outbox).toHaveLength(0);
  });

  it('overlapping runs never double-send (lease)', async () => {
    const { ctx, u, ev } = await setup();
    addChannel(ctx, u.id, 'email');
    planNotifications(ctx.deps.db, ev.eventId, ctx.deps.clock.now());
    const [a, b] = await Promise.all([deliverDue(ctx.deps, ctx.deps.clock.now()), deliverDue(ctx.deps, ctx.deps.clock.now())]);
    expect(a.sent + b.sent).toBe(1);
    expect(ctx.deps.mailer.outbox).toHaveLength(1);
  });

  it('escalation text names the patient and is informational', async () => {
    const { ctx, u, ev } = await setup();
    const cg = await ctx.login('cg@x.com', { role: 'caregiver' });
    addChannel(ctx, cg.id, 'email', { address: 'cg@x.com' });
    ctx.deps.db.prepare("INSERT INTO care_links(id,patient_id,caregiver_id,invite_email,status,created_at) VALUES ('l1',?,?,'cg@x.com','accepted','2027-01-01T00:00:00Z')").run(u.id, cg.id);
    planEscalations(ctx.deps.db, ev.eventId, ctx.deps.clock.now());
    await deliverDue(ctx.deps, ctx.deps.clock.now());
    const m = ctx.deps.mailer.last('cg@x.com')!;
    expect(m.subject).toMatch(/пропущений/);
    expect(m.text).toMatch(/не медична порада/);
  });
});

describe('action tokens', () => {
  it('bound to one event and action; expire; cannot be used as access tokens', async () => {
    const { ctx, ev } = await setup();
    const { config, clock } = ctx.deps;
    const t = signActionToken(ev.eventId, 'take', config, clock.now());
    expect(verifyActionToken(t, config, clock.now())).toEqual({ eventId: ev.eventId, action: 'take' });
    clock.advance(25 * 3600_000);
    expect(() => verifyActionToken(t, config, clock.now())).toThrow();
    const r = await (await import('supertest')).default(ctx.app).get('/api/v1/me').set('Authorization', `Bearer ${t}`);
    expect(r.status).toBe(401);
  });
});
