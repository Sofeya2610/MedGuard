import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../../test/helpers.js';

const TZ = 'Europe/Kyiv';
const body = (drugId: number, extra: any = {}) => ({
  drugId, doseAmount: 1, doseUnit: 'таб.', startDate: '2027-01-15',
  schedules: [{ timeOfDay: '08:00', tz: TZ, graceMinutes: 60 }], ...extra,
});

async function setup() {
  const ctx = createTestApp({}, { seed: true });
  const u = await ctx.login('p@x.com');
  return { ctx, u };
}

describe('prescriptions (FR-14..16, BR-02, TC-08)', () => {
  it('creates a course with schedules and a stored add_drug check', async () => {
    const { ctx, u } = await setup();
    const r = await u.agent.post('/api/v1/prescriptions').send(body(1));
    expect(r.status).toBe(201);
    expect(r.body.prescription).toMatchObject({ drugId: 1, status: 'active', doseAmount: 1 });
    expect(r.body.prescription.schedules).toHaveLength(1);
    expect(r.body.check.disclaimer).toBeTruthy();
    expect((ctx.deps.db.prepare("SELECT trigger FROM compatibility_checks").get() as any).trigger).toBe('add_drug');
  });

  it('TC-08: major finding without acknowledgement -> 422 acknowledge_required; with fingerprint -> 201 + audit + acknowledged_at', async () => {
    const { ctx, u } = await setup();
    expect((await u.agent.post('/api/v1/prescriptions').send(body(1))).status).toBe(201);
    const blocked = await u.agent.post('/api/v1/prescriptions').send(body(2));
    expect(blocked.status).toBe(422);
    expect(blocked.body.code).toBe('acknowledge_required');
    expect(blocked.body.findings[0].severity).toBe('major');
    expect((ctx.deps.db.prepare('SELECT count(*) c FROM prescriptions').get() as any).c).toBe(1); // nothing persisted

    const prev = await u.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: 2 });
    const fp = prev.body.findings.map((f: any) => f.fingerprint);
    const ok = await u.agent.post('/api/v1/prescriptions').send(body(2, { acknowledgedFindingIds: fp }));
    expect(ok.status).toBe(201);
    const row: any = ctx.deps.db.prepare("SELECT acknowledged_at FROM compat_findings WHERE severity='major'").get();
    expect(row.acknowledged_at).toBeTruthy();
    expect((ctx.deps.db.prepare("SELECT count(*) c FROM audit_log WHERE action='finding.acknowledge'").get() as any).c).toBe(1);
  });

  it('duplicate active prescription for the same drug -> 409', async () => {
    const { u } = await setup();
    await u.agent.post('/api/v1/prescriptions').send(body(3));
    expect((await u.agent.post('/api/v1/prescriptions').send(body(3))).status).toBe(409);
  });

  it('unverified drug requires acknowledgeUnverified', async () => {
    const { u } = await setup();
    const no = await u.agent.post('/api/v1/prescriptions').send(body(31));
    expect(no.status).toBe(422);
    expect(no.body.code).toBe('acknowledge_unverified_required');
    expect((await u.agent.post('/api/v1/prescriptions').send(body(31, { acknowledgeUnverified: true }))).status).toBe(201);
  });

  it('Idempotency-Key: same key twice -> same 201 body and one row; different payload -> 409', async () => {
    const { ctx, u } = await setup();
    const key = 'idem-key-12345';
    const a = await u.agent.post('/api/v1/prescriptions').set('Idempotency-Key', key).send(body(3));
    const b = await u.agent.post('/api/v1/prescriptions').set('Idempotency-Key', key).send(body(3));
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body).toEqual(a.body);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect((ctx.deps.db.prepare('SELECT count(*) c FROM prescriptions').get() as any).c).toBe(1);
    expect((await u.agent.post('/api/v1/prescriptions').set('Idempotency-Key', key).send(body(4))).status).toBe(409);
    expect((await u.agent.post('/api/v1/prescriptions').set('Idempotency-Key', 'x').send(body(5))).status).toBe(422);
  });

  it('status transitions: active->paused->active ok; completed->active 409', async () => {
    const { u } = await setup();
    const id = (await u.agent.post('/api/v1/prescriptions').send(body(3))).body.prescription.id;
    expect((await u.agent.patch(`/api/v1/prescriptions/${id}`).send({ status: 'paused' })).body.prescription.status).toBe('paused');
    expect((await u.agent.patch(`/api/v1/prescriptions/${id}`).send({ status: 'active' })).body.prescription.status).toBe('active');
    expect((await u.agent.patch(`/api/v1/prescriptions/${id}`).send({ status: 'completed' })).status).toBe(200);
    expect((await u.agent.patch(`/api/v1/prescriptions/${id}`).send({ status: 'active' })).status).toBe(409);
    expect((await u.agent.patch(`/api/v1/prescriptions/${id}`).send({ doseAmount: 3 })).status).toBe(409);
  });

  it('PATCH dose triggers a re-check (new stored check)', async () => {
    const { ctx, u } = await setup();
    const id = (await u.agent.post('/api/v1/prescriptions').send(body(3))).body.prescription.id;
    const r = await u.agent.patch(`/api/v1/prescriptions/${id}`).send({ doseAmount: 2 });
    expect(r.status).toBe(200);
    expect(r.body.check.checkId).toBeTruthy();
    expect((ctx.deps.db.prepare('SELECT count(*) c FROM compatibility_checks').get() as any).c).toBe(2);
    // without dose change: no new check
    await u.agent.patch(`/api/v1/prescriptions/${id}`).send({ withFood: true });
    expect((ctx.deps.db.prepare('SELECT count(*) c FROM compatibility_checks').get() as any).c).toBe(2);
  });

  it('IDOR: user B cannot PATCH/GET/DELETE user A\'s prescription (404)', async () => {
    const { ctx, u } = await setup();
    const b = await ctx.login('b@x.com');
    const id = (await u.agent.post('/api/v1/prescriptions').send(body(3))).body.prescription.id;
    expect((await b.agent.patch(`/api/v1/prescriptions/${id}`).send({ doseAmount: 9 })).status).toBe(404);
    expect((await b.agent.get(`/api/v1/prescriptions/${id}`)).status).toBe(404);
    expect((await b.agent.delete(`/api/v1/prescriptions/${id}`)).status).toBe(404);
    expect((await b.agent.get('/api/v1/prescriptions')).body.items).toHaveLength(0);
  });

  it('create + schedule insert happen in ONE transaction (failing schedule insert -> nothing persisted)', async () => {
    const { ctx, u } = await setup();
    ctx.deps.db.exec("CREATE TRIGGER boom BEFORE INSERT ON schedules BEGIN SELECT RAISE(ABORT,'boom'); END;");
    const r = await u.agent.post('/api/v1/prescriptions').send(body(3));
    expect(r.status).toBe(500);
    for (const t of ['prescriptions', 'schedules', 'compatibility_checks', 'compat_findings', 'idempotency_keys'])
      expect((ctx.deps.db.prepare(`SELECT count(*) c FROM ${t}`).get() as any).c, t).toBe(0);
  });

  it('validation: dose>0, endDate>=startDate, grace 5..720', async () => {
    const { u } = await setup();
    expect((await u.agent.post('/api/v1/prescriptions').send(body(3, { doseAmount: 0 }))).status).toBe(422);
    expect((await u.agent.post('/api/v1/prescriptions').send(body(3, { endDate: '2027-01-01' }))).status).toBe(422);
    expect((await u.agent.post('/api/v1/prescriptions').send(body(3, { schedules: [{ timeOfDay: '08:00', tz: TZ, graceMinutes: 4 }] }))).status).toBe(422);
    expect((await u.agent.post('/api/v1/prescriptions').send(body(999999))).status).toBe(404);
  });

  it('DELETE cancels (history kept), caregiver/admin forbidden, rx-changed emitted', async () => {
    const { ctx, u } = await setup();
    const evs: any[] = [];
    ctx.deps.events.on('rx-changed', (e) => evs.push(e));
    const id = (await u.agent.post('/api/v1/prescriptions').send(body(3))).body.prescription.id;
    expect((await u.agent.delete(`/api/v1/prescriptions/${id}`)).status).toBe(204);
    expect((ctx.deps.db.prepare('SELECT status FROM prescriptions WHERE id=?').get(id) as any).status).toBe('cancelled');
    expect(evs.length).toBe(2);
    const cg = await ctx.login('cg@x.com', { role: 'caregiver' });
    expect((await cg.agent.get('/api/v1/prescriptions')).status).toBe(403);
    const ad = await ctx.login('ad@x.com', { role: 'admin' });
    expect((await ad.agent.get('/api/v1/prescriptions')).status).toBe(403);
  });
});
