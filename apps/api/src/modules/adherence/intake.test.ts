import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp, makeEvent } from '../../../test/helpers.js';
import { signActionToken } from '../notifications/action-token.js';
import { transition } from './intake.service.js';

const T0 = '2027-01-15T06:00:00.000Z';
async function setup(status = 'notified') {
  const ctx = createTestApp({}, { seed: true });
  ctx.deps.clock.set('2027-01-15T06:10:00.000Z');
  const u = await ctx.login('p@x.com');
  const ev = makeEvent(ctx, u.id, { plannedAt: T0, status });
  return { ctx, u, ev };
}

describe('intake routes & transitions (FR-35..39, TC-12, TC-13)', () => {
  it('take: taken_at set; second take -> 409; skip after taken -> 409', async () => {
    const { u, ev, ctx } = await setup();
    const r = await u.agent.post(`/api/v1/intake/${ev.eventId}/take`).send({});
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'taken', takenAt: '2027-01-15T06:10:00.000Z' });
    expect((await u.agent.post(`/api/v1/intake/${ev.eventId}/take`).send({})).status).toBe(409);
    expect((await u.agent.post(`/api/v1/intake/${ev.eventId}/skip`).send({})).status).toBe(409);
    expect((ctx.deps.db.prepare("SELECT count(*) c FROM audit_log WHERE action='intake.take'").get() as any).c).toBe(1);
  });

  it('taken -> planned style illegal move through the state function -> 409 (docx §2.4.4)', async () => {
    const { ctx, ev } = await setup('taken');
    expect(() => transition(ctx.deps.db, ev.eventId, 'planned', { now: ctx.deps.clock.now() })).toThrow(/Cannot move/);
  });

  it('snooze only 10/30/60; sets snoozed_until', async () => {
    const { u, ev } = await setup();
    expect((await u.agent.post(`/api/v1/intake/${ev.eventId}/snooze`).send({ minutes: 20 })).status).toBe(422);
    const r = await u.agent.post(`/api/v1/intake/${ev.eventId}/snooze`).send({ minutes: 30 });
    expect(r.body).toMatchObject({ status: 'snoozed', snoozedUntil: '2027-01-15T06:40:00.000Z' });
  });

  it('late take after MISSED stores taken_at and counts as late, not in T', async () => {
    const { u, ev, ctx } = await setup('missed');
    ctx.deps.clock.set('2027-01-15T09:00:00.000Z');
    const fresh = await ctx.login('p@x.com');
    expect((await fresh.agent.post(`/api/v1/intake/${ev.eventId}/take`).send({})).body.status).toBe('taken');
    const a = await fresh.agent.get('/api/v1/adherence?days=7');
    expect(a.body).toMatchObject({ D: 1, T: 0, late: 1, percent: 0 });
    void u;
  });

  it('IDOR: another patient / admin / caregiver cannot act on the event', async () => {
    const { ctx, ev } = await setup();
    const b = await ctx.login('b@x.com');
    expect((await b.agent.post(`/api/v1/intake/${ev.eventId}/take`).send({})).status).toBe(404);
    const cg = await ctx.login('cg@x.com', { role: 'caregiver' });
    expect((await cg.agent.post(`/api/v1/intake/${ev.eventId}/take`).send({})).status).toBe(403);
    const ad = await ctx.login('ad@x.com', { role: 'admin' });
    expect((await ad.agent.post(`/api/v1/intake/${ev.eventId}/take`).send({})).status).toBe(403);
    expect((await request(ctx.app).post(`/api/v1/intake/${ev.eventId}/take`).send({})).status).toBe(401);
  });

  it('action token (no cookie, no access token): valid for its own event+action only; expired -> 401', async () => {
    const { ctx, ev, u } = await setup();
    const other = makeEvent(ctx, u.id, { plannedAt: '2027-01-15T07:00:00.000Z', status: 'notified' });
    const { config, clock } = ctx.deps;
    const takeTok = signActionToken(ev.eventId, 'take', config, clock.now());
    const snoozeTok = signActionToken(ev.eventId, 'snooze', config, clock.now());
    expect((await request(ctx.app).post(`/api/v1/intake/${other.eventId}/take`).set('Authorization', `Bearer ${takeTok}`).send({})).status).toBe(403);
    expect((await request(ctx.app).post(`/api/v1/intake/${ev.eventId}/take`).set('Authorization', `Bearer ${snoozeTok}`).send({})).status).toBe(403);
    expect((await request(ctx.app).post(`/api/v1/intake/${ev.eventId}/skip`).set('Authorization', `Bearer ${takeTok}`).send({})).status).toBe(403);
    const ok = await request(ctx.app).post(`/api/v1/intake/${ev.eventId}/take`).set('Authorization', `Bearer ${takeTok}`).send({});
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('taken');
    const t2 = signActionToken(other.eventId, 'take', config, clock.now());
    clock.advance(25 * 3600_000);
    expect((await request(ctx.app).post(`/api/v1/intake/${other.eventId}/take`).set('Authorization', `Bearer ${t2}`).send({})).status).toBe(401);
  });

  it('GET /intake/today groups the local day in the user time zone; /intake filters by drug and range', async () => {
    const { ctx, u } = await setup();
    makeEvent(ctx, u.id, { plannedAt: '2027-01-15T18:00:00.000Z', drugId: 4, status: 'planned' });
    makeEvent(ctx, u.id, { plannedAt: '2027-01-14T18:00:00.000Z', drugId: 4, status: 'taken' });
    const t = await u.agent.get('/api/v1/intake/today');
    expect(t.body.date).toBe('2027-01-15');
    expect(t.body.items.map((i: any) => i.plannedAt)).toEqual([T0, '2027-01-15T18:00:00.000Z']);
    expect(t.body.items[0]).toMatchObject({ overdue: true, drug: { name: 'Метформін Демо' }, dose: { unit: 'таб.' } });
    const h = await u.agent.get('/api/v1/intake').query({ drugId: 4 });
    expect(h.body.total).toBe(2);
    const f = await u.agent.get('/api/v1/intake').query({ from: '2027-01-15T00:00:00.000Z', to: '2027-01-16T00:00:00.000Z' });
    expect(f.body.total).toBe(2);
    expect((await u.agent.get('/api/v1/intake').query({ from: 'garbage' })).status).toBe(422);
  });

  it('GET /adherence validates days (7/30/90) and returns null percent when nothing is due', async () => {
    const { u } = await setup();
    expect((await u.agent.get('/api/v1/adherence?days=5')).status).toBe(422);
    const r = await u.agent.get('/api/v1/adherence?days=30');
    expect(r.status).toBe(200);
    expect(r.body.percent).toBeNull();
  });
});
