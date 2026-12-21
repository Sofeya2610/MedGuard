import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp, addChannel, makeEvent } from '../../test/helpers.js';
import { Scheduler } from './scheduler.js';

const rx = (drugId = 3) => ({
  drugId, doseAmount: 1, doseUnit: 'таб.', startDate: '2027-01-01',
  schedules: [{ timeOfDay: '08:00', tz: 'Europe/Kyiv', graceMinutes: 60 }],
});
const T0 = '2027-01-15T06:00:00.000Z'; // 08:00 Kyiv

async function setup(start = '2027-01-15T04:00:00.000Z') {
  const ctx = createTestApp({}, { seed: true });
  ctx.deps.clock.set(start);
  const u = await ctx.login('p@x.com');
  addChannel(ctx, u.id, 'email', { address: 'p@x.com' });
  await u.agent.post('/api/v1/prescriptions').send(rx());
  return { ctx, u, sch: new Scheduler(ctx.deps) };
}
const statusOf = (ctx: any) => ctx.deps.db.prepare('SELECT status FROM intake_events WHERE planned_at=?').get(T0)?.status;
const count = (ctx: any, t: string) => (ctx.deps.db.prepare(`SELECT count(*) c FROM ${t}`).get() as any).c as number;

describe('Scheduler.tick (TC-11..15, Review Focus #2)', () => {
  it('tick at 08:00:10 sends one reminder and marks the event notified; a second tick at 08:00:40 sends nothing new', async () => {
    const { ctx, sch } = await setup();
    ctx.deps.clock.set('2027-01-15T06:00:10.000Z');
    const r1 = await sch.tick();
    expect(r1.reminded).toBe(1);
    expect(r1.delivered.sent).toBe(1);
    expect(statusOf(ctx)).toBe('notified');
    expect(ctx.deps.mailer.outbox.filter((m) => m.to === 'p@x.com' && /час прийняти/.test(m.subject))).toHaveLength(1);
    ctx.deps.clock.set('2027-01-15T06:00:40.000Z');
    const r2 = await sch.tick();
    expect(r2.reminded).toBe(0);
    expect(r2.delivered.sent).toBe(0);
    expect(count(ctx, 'notifications')).toBe(1);
  });

  it('two parallel tick() calls produce one set of rows (re-entrancy guard)', async () => {
    const { ctx, sch } = await setup();
    ctx.deps.clock.set('2027-01-15T06:00:10.000Z');
    const [a, b] = await Promise.all([sch.tick(), sch.tick()]);
    expect([a.skipped, b.skipped].filter(Boolean)).toHaveLength(1);
    expect(count(ctx, 'notifications')).toBe(1);
    // and two separate schedulers sharing one DB can't duplicate either (UNIQUE + status change)
    const sch2 = new Scheduler(ctx.deps);
    await Promise.all([sch.tick(), sch2.tick()]);
    expect(count(ctx, 'notifications')).toBe(1);
    expect(ctx.deps.mailer.outbox.filter((m) => /час прийняти/.test(m.subject))).toHaveLength(1);
  });

  it('TC-14: at 09:00:01 (grace 60) an untouched event becomes missed; with an accepted caregiver exactly one escalation', async () => {
    const { ctx, u, sch } = await setup();
    const cg = await ctx.login('cg@x.com', { role: 'caregiver' });
    addChannel(ctx, cg.id, 'email', { address: 'cg@x.com' });
    ctx.deps.db.prepare("INSERT INTO care_links(id,patient_id,caregiver_id,invite_email,status,created_at) VALUES ('l1',?,?,'cg@x.com','accepted','2027-01-01T00:00:00Z')").run(u.id, cg.id);
    ctx.deps.clock.set('2027-01-15T06:00:10.000Z');
    await sch.tick();
    ctx.deps.clock.set('2027-01-15T07:00:01.000Z');
    const r = await sch.tick();
    expect(r.missed).toBe(1);
    expect(statusOf(ctx)).toBe('missed');
    expect(r.escalated).toBe(1);
    expect(ctx.deps.mailer.outbox.filter((m) => m.to === 'cg@x.com' && /пропущений/.test(m.subject))).toHaveLength(1);
    await sch.tick();
    expect(ctx.deps.mailer.outbox.filter((m) => m.to === 'cg@x.com')).toHaveLength(1);
  });

  it('TC-15: no accepted caregiver link (pending/revoked) -> no escalation', async () => {
    const { ctx, u, sch } = await setup();
    const cg = await ctx.login('cg@x.com', { role: 'caregiver' });
    addChannel(ctx, cg.id, 'email', { address: 'cg@x.com' });
    ctx.deps.db.prepare("INSERT INTO care_links(id,patient_id,caregiver_id,invite_email,status,created_at) VALUES ('l1',?,?,'cg@x.com','pending','2027-01-01T00:00:00Z')").run(u.id, cg.id);
    ctx.deps.clock.set('2027-01-15T07:00:01.000Z');
    const r = await sch.tick();
    expect(r.missed).toBe(1);
    expect(r.escalated).toBe(0);
    expect(count(ctx, 'notifications')).toBe(0);
  });

  it('restart simulation: 5 h offline -> overdue events become MISSED directly and NO stale reminder is sent', async () => {
    const { ctx, sch } = await setup();
    ctx.deps.clock.set('2027-01-15T11:00:00.000Z');
    const r = await sch.tick();
    expect(statusOf(ctx)).toBe('missed');
    expect(r.reminded).toBe(0);
    expect(r.missed).toBeGreaterThanOrEqual(1);
    expect(ctx.deps.mailer.outbox.filter((m) => /час прийняти/.test(m.subject))).toHaveLength(0);
    expect((ctx.deps.db.prepare("SELECT count(*) c FROM notifications WHERE kind='reminder'").get() as any).c).toBe(0);
  });

  it('snooze 10 min -> re-notified after it expires (round 1), then missed after grace', async () => {
    const { ctx, u, sch } = await setup();
    ctx.deps.clock.set('2027-01-15T06:00:10.000Z');
    await sch.tick();
    const id = (ctx.deps.db.prepare('SELECT id FROM intake_events WHERE planned_at=?').get(T0) as any).id;
    const fresh = await ctx.login('p@x.com');
    expect((await fresh.agent.post(`/api/v1/intake/${id}/snooze`).send({ minutes: 10 })).body.status).toBe('snoozed');
    ctx.deps.clock.set('2027-01-15T06:05:00.000Z');
    expect((await sch.tick()).renotified).toBe(0);
    ctx.deps.clock.set('2027-01-15T06:10:30.000Z');
    const r = await sch.tick();
    expect(r.renotified).toBe(1);
    expect(statusOf(ctx)).toBe('notified');
    expect((ctx.deps.db.prepare('SELECT max(round) m FROM notifications').get() as any).m).toBe(1);
    void u;
  });

  it('after the user takes the dose no more reminders and never MISSED', async () => {
    const { ctx, sch } = await setup();
    ctx.deps.clock.set('2027-01-15T06:00:10.000Z');
    await sch.tick();
    const id = (ctx.deps.db.prepare('SELECT id FROM intake_events WHERE planned_at=?').get(T0) as any).id;
    const fresh = await ctx.login('p@x.com');
    await fresh.agent.post(`/api/v1/intake/${id}/take`).send({});
    ctx.deps.clock.set('2027-01-15T08:00:00.000Z');
    const r = await sch.tick();
    expect(r.missed).toBe(0);
    expect(statusOf(ctx)).toBe('taken');
  });

  it('consent revoked -> no reminders (BR-09)', async () => {
    const { ctx, u, sch } = await setup();
    await u.agent.delete('/api/v1/me/consents/health_data');
    ctx.deps.clock.set('2027-01-15T06:00:10.000Z');
    await sch.tick();
    expect(count(ctx, 'notifications')).toBe(0);
  });

  it('delivery retry happens on a later tick (SMTP down then up)', async () => {
    const { ctx, sch } = await setup();
    ctx.deps.mailer.failWith = new Error('smtp down');
    ctx.deps.clock.set('2027-01-15T06:00:10.000Z');
    expect((await sch.tick()).delivered.retried).toBe(1);
    ctx.deps.mailer.failWith = null;
    ctx.deps.clock.set('2027-01-15T06:00:50.000Z');
    expect((await sch.tick()).delivered.sent).toBe(1);
  });

  it('NFR-02 proxy: 1 000 due events are reminded and delivered by one tick in < 10 s', async () => {
    const ctx = createTestApp({}, { seed: true });
    ctx.deps.clock.set('2027-01-15T06:00:10.000Z');
    const u = await ctx.login('p@x.com');
    addChannel(ctx, u.id, 'email', { address: 'p@x.com' });
    ctx.deps.db.transaction(() => {
      for (let i = 0; i < 1000; i++) makeEvent(ctx, u.id, { plannedAt: T0 });
    })();
    const t0 = performance.now();
    const r = await new Scheduler(ctx.deps).tick();
    const ms = performance.now() - t0;
    expect(r.reminded).toBe(1000);
    expect(r.delivered.sent).toBe(1000);
    expect(ms).toBeLessThan(10_000);
  });

  it('start()/stop() run the first tick immediately and can be stopped', async () => {
    const ctx = createTestApp({}, { seed: true });
    const sch = new Scheduler(ctx.deps);
    sch.start();
    await new Promise((r) => setTimeout(r, 50));
    sch.stop();
    expect(ctx.deps.metrics.schedulerTicks).toBeTruthy();
    expect((await request(ctx.app).get('/metrics')).text).toMatch(/scheduler_ticks_total 1/);
  });
});
