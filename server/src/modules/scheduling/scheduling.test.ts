import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../../test/helpers.js';
import { materializeEvents } from './service.js';

const TZ = 'Europe/Kyiv';
const rx = (drugId = 3, schedules: any[] = [{ timeOfDay: '08:00', tz: TZ, graceMinutes: 60 }]) => ({
  drugId, doseAmount: 1, doseUnit: 'таб.', startDate: '2027-01-01', schedules,
});
const events = (ctx: any, where = '') => ctx.deps.db.prepare(`SELECT planned_at, status FROM intake_events ${where} ORDER BY planned_at`).all() as any[];

async function setup(now = '2027-01-15T05:00:00.000Z') {
  const ctx = createTestApp({}, { seed: true });
  ctx.deps.clock.set(now);
  const u = await ctx.login('p@x.com');
  return { ctx, u };
}

describe('materializeEvents / scheduling (FR-25, FR-26, TC-10, TC-20)', () => {
  it('creating a prescription materialises the next 48h; a second call creates nothing (idempotent)', async () => {
    const { ctx, u } = await setup();
    expect((await u.agent.post('/api/v1/prescriptions').send(rx())).status).toBe(201);
    const ev = events(ctx);
    expect(ev.map((e) => e.planned_at)).toEqual(['2027-01-15T06:00:00.000Z', '2027-01-16T06:00:00.000Z']); // 48h horizon from 05:00Z
    expect(materializeEvents(ctx.deps.db, ctx.deps.clock.now()).created).toBe(0);
  });

  it('no back-fill before the schedule existed (created at 10:00 local -> today 08:00 is not a missed dose)', async () => {
    const { ctx, u } = await setup('2027-01-15T10:00:00.000Z');
    await u.agent.post('/api/v1/prescriptions').send(rx());
    expect(events(ctx).map((e) => e.planned_at)[0]).toBe('2027-01-16T06:00:00.000Z');
  });

  it('after downtime the missed slots are back-filled (so they can become MISSED), but only since effective_from', async () => {
    const { ctx, u } = await setup();
    await u.agent.post('/api/v1/prescriptions').send(rx());
    ctx.deps.clock.advance(5 * 86_400_000); // 5 days offline
    materializeEvents(ctx.deps.db, ctx.deps.clock.now());
    const ev = events(ctx).map((e) => e.planned_at);
    expect(ev).toContain('2027-01-18T06:00:00.000Z');
    expect(ev).toContain('2027-01-20T06:00:00.000Z');
    expect(ev).not.toContain('2027-01-14T06:00:00.000Z');
  });

  it('pausing stops new events and removes future planned ones but keeps history', async () => {
    const { ctx, u } = await setup();
    const id = (await u.agent.post('/api/v1/prescriptions').send(rx())).body.prescription.id;
    ctx.deps.db.prepare("UPDATE intake_events SET status='taken' WHERE planned_at='2027-01-15T06:00:00.000Z'").run();
    await u.agent.patch(`/api/v1/prescriptions/${id}`).send({ status: 'paused' });
    expect(events(ctx)).toEqual([{ planned_at: '2027-01-15T06:00:00.000Z', status: 'taken' }]);
    ctx.deps.clock.advance(86_400_000);
    expect(materializeEvents(ctx.deps.db, ctx.deps.clock.now()).created).toBe(0);
    const u2 = await ctx.login('p@x.com'); // fresh token for the new clock
    expect((await u2.agent.patch(`/api/v1/prescriptions/${id}`).send({ status: 'active' })).status).toBe(200);
    expect(events(ctx).length).toBeGreaterThan(1);
  });

  it('PUT /prescriptions/:id/schedules replaces future planned events only', async () => {
    const { ctx, u } = await setup();
    const id = (await u.agent.post('/api/v1/prescriptions').send(rx())).body.prescription.id;
    ctx.deps.db.prepare("UPDATE intake_events SET status='taken' WHERE planned_at='2027-01-15T06:00:00.000Z'").run();
    ctx.deps.clock.set('2027-01-15T07:00:00.000Z');
    const fresh = await ctx.login('p@x.com');
    const r = await fresh.agent.put(`/api/v1/prescriptions/${id}/schedules`).send({ schedules: [{ timeOfDay: '20:00', tz: TZ, graceMinutes: 30 }] });
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    const ev = events(ctx);
    expect(ev[0]).toEqual({ planned_at: '2027-01-15T06:00:00.000Z', status: 'taken' }); // history kept
    expect(ev.slice(1).every((e) => e.planned_at.endsWith('18:00:00.000Z'))).toBe(true);
    expect(ev.slice(1).length).toBeGreaterThan(0);
    expect((await fresh.agent.get(`/api/v1/prescriptions/${id}/schedules`)).body.items[0].timeOfDay).toBe('20:00');
  });

  it('grace 4 -> 422; foreign prescription -> 404', async () => {
    const { ctx, u } = await setup();
    const id = (await u.agent.post('/api/v1/prescriptions').send(rx())).body.prescription.id;
    expect((await u.agent.put(`/api/v1/prescriptions/${id}/schedules`).send({ schedules: [{ timeOfDay: '20:00', tz: TZ, graceMinutes: 4 }] })).status).toBe(422);
    const b = await ctx.login('b@x.com');
    expect((await b.agent.put(`/api/v1/prescriptions/${id}/schedules`).send({ schedules: [] })).status).toBe(404);
    expect((await b.agent.get(`/api/v1/prescriptions/${id}/schedules`)).status).toBe(404);
  });

  it('TC-20: changing user tz keeps past events and recomputes future ones', async () => {
    const { ctx, u } = await setup();
    await u.agent.post('/api/v1/prescriptions').send(rx());
    ctx.deps.clock.set('2027-01-15T12:00:00.000Z'); // 06:00Z event is in the past
    const r = await (await ctx.login('p@x.com')).agent.patch('/api/v1/me').send({ timezone: 'America/New_York' });
    expect(r.status).toBe(200);
    const ev = events(ctx).map((e) => e.planned_at);
    expect(ev).toContain('2027-01-15T06:00:00.000Z'); // past untouched
    expect(ev).not.toContain('2027-01-16T06:00:00.000Z'); // old-zone future removed
    expect(ev).toContain('2027-01-16T13:00:00.000Z'); // 08:00 New York (UTC-5)
  });

  it('deleted users and inactive courses produce no events', async () => {
    const { ctx, u } = await setup();
    await u.agent.post('/api/v1/prescriptions').send(rx());
    ctx.deps.db.prepare('DELETE FROM intake_events').run();
    expect((await u.agent.delete('/api/v1/me')).status).toBe(204);
    expect(materializeEvents(ctx.deps.db, ctx.deps.clock.now()).created).toBe(0);
  });
});
