import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../../test/helpers.js';
import { CompatibilityService, sqliteRules } from './service.js';
import { bumpDataVersion } from './data-version.js';
import type { RuleLookup } from './engine.js';

const DRUG = { warfarin: 1, aspirin: 2, metformin: 3, lisinopril: 4, ibuprofen: 6, herbal: 31 };

function addActive(ctx: ReturnType<typeof createTestApp>, userId: string, drugId: number) {
  ctx.deps.db
    .prepare("INSERT INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,start_date,created_at) VALUES (?,?,?,1,'tab','2027-01-01',?)")
    .run(`rx-${drugId}-${userId.slice(0, 4)}`, userId, drugId, '2027-01-01T00:00:00Z');
}

describe('compatibility service (TC-05..TC-09)', () => {
  it('TC-05 preview: warfarin active + aspirin candidate -> major with dataVersion, disclaimer, source', async () => {
    const ctx = createTestApp({}, { seed: true });
    const u = await ctx.login('p@x.com');
    addActive(ctx, u.id, DRUG.warfarin);
    const r = await u.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: DRUG.aspirin });
    expect(r.status).toBe(200);
    expect(r.body.maxSeverity).toBe('major');
    expect(r.body.dataVersion).toMatch(/^demo-seed@/);
    expect(r.body.disclaimer).toMatch(/не охоплює всі/);
    expect(r.body.findings[0]).toMatchObject({ kind: 'drug_drug', severity: 'major', source: 'manual-demo' });
    expect(r.headers['x-cache']).toBe('MISS');
  });

  it('second identical preview comes from the cache (1 rule lookup) and is fast; TC-09 data_version bump recomputes', async () => {
    const ctx = createTestApp({}, { seed: true });
    const u = await ctx.login('p@x.com');
    addActive(ctx, u.id, DRUG.warfarin);
    let calls = 0;
    const real = sqliteRules(ctx.deps.db);
    const spy: RuleLookup = {
      interactions: (p) => (calls++, real.interactions(p)),
      contraindications: (s) => real.contraindications(s),
    };
    const svc = new CompatibilityService(ctx.deps, spy);
    const a = await svc.preview(u.id, DRUG.aspirin);
    const t0 = performance.now();
    const b = await svc.preview(u.id, DRUG.aspirin);
    expect(performance.now() - t0).toBeLessThan(200);
    expect(calls).toBe(1);
    expect(b.cached).toBe(true);
    expect(a.maxSeverity).toBe(b.maxSeverity);
    bumpDataVersion(ctx.deps.db, ctx.deps.clock, 'ddinter');
    const c = await svc.preview(u.id, DRUG.aspirin);
    expect(calls).toBe(2);
    expect(c.dataVersion).toMatch(/^ddinter@/);
  });

  it('drug without substances -> unverifiedDrugs, maxSeverity none, disclaimer still present (never "safe")', async () => {
    const ctx = createTestApp({}, { seed: true });
    const u = await ctx.login('p@x.com');
    const r = await u.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: DRUG.herbal });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ maxSeverity: 'none', findings: [], unverifiedDrugs: [DRUG.herbal] });
    expect(r.body.disclaimer).toBeTruthy();
    const { disclaimer, ...rest } = r.body; // the disclaimer itself says safety is NOT implied
    expect(JSON.stringify(rest).toLowerCase()).not.toContain('безпечн');
    expect(disclaimer).toMatch(/не означає, що поєднання безпечне/);
  });

  it('external RxNorm failure during preview => degraded:true, still 200', async () => {
    const ctx = createTestApp({}, { seed: true });
    const u = await ctx.login('p@x.com');
    ctx.deps.rxnorm.failWith = new Error('down');
    const r = await u.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: DRUG.herbal });
    // herbal has no inn -> nothing to look up; use a drug with inn but no substances
    ctx.deps.db.prepare("INSERT INTO drugs(trade_name,inn,source,normalized,updated_at) VALUES ('Z','Zeta','drlz',0,'2027-01-01T00:00:00Z')").run();
    const id = (ctx.deps.db.prepare("SELECT id FROM drugs WHERE trade_name='Z'").get() as any).id;
    const r2 = await u.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: id });
    expect(r.status).toBe(200);
    expect(r2.body).toMatchObject({ degraded: true, unverifiedDrugs: [id] });
  });

  it('conditions from the profile drive drug_condition findings (ibuprofen + N18)', async () => {
    const ctx = createTestApp({}, { seed: true });
    const u = await ctx.login('p@x.com');
    await u.agent.put('/api/v1/me/health-profile').send({ conditions: ['N18.3'], allergies: [] });
    const r = await u.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: DRUG.ibuprofen });
    expect(r.body.findings.some((f: any) => f.kind === 'drug_condition' && f.severity === 'major')).toBe(true);
  });

  it('POST /checks stores snapshots; editing the rule later does not change stored findings', async () => {
    const ctx = createTestApp({}, { seed: true });
    const u = await ctx.login('p@x.com');
    addActive(ctx, u.id, DRUG.warfarin);
    addActive(ctx, u.id, DRUG.aspirin);
    const r = await u.agent.post('/api/v1/checks').send({});
    expect(r.status).toBe(201);
    expect(r.body.maxSeverity).toBe('major');
    const stored = (ctx.deps.db.prepare('SELECT count(*) c FROM compat_findings').get() as any).c;
    expect(stored).toBe(r.body.findings.length);
    ctx.deps.db.prepare("UPDATE interactions SET severity='minor', mechanism='changed'").run();
    const g = await u.agent.get(`/api/v1/checks/${r.body.checkId}`);
    expect(g.body.maxSeverity).toBe('major');
    expect(g.body.findings[0]).toMatchObject({ severity: 'major' });
    expect(g.body.findings[0].message).not.toContain('changed');
    const list = await u.agent.get('/api/v1/checks');
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({ maxSeverity: 'major' });
  });

  it('preview does not write findings or checks', async () => {
    const ctx = createTestApp({}, { seed: true });
    const u = await ctx.login('p@x.com');
    addActive(ctx, u.id, DRUG.warfarin);
    await u.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: DRUG.aspirin });
    expect((ctx.deps.db.prepare('SELECT count(*) c FROM compat_findings').get() as any).c).toBe(0);
    expect((ctx.deps.db.prepare('SELECT count(*) c FROM compatibility_checks').get() as any).c).toBe(0);
  });

  it('acknowledge: own finding ok + audited; another user\'s finding -> 404; bad id -> 422', async () => {
    const ctx = createTestApp({}, { seed: true });
    const a = await ctx.login('a@x.com');
    const b = await ctx.login('b@x.com');
    addActive(ctx, a.id, DRUG.warfarin);
    addActive(ctx, a.id, DRUG.aspirin);
    const chk = await a.agent.post('/api/v1/checks').send({});
    const fid = chk.body.findings[0].id;
    expect((await b.agent.post(`/api/v1/findings/${fid}/acknowledge`)).status).toBe(404);
    const ok = await a.agent.post(`/api/v1/findings/${fid}/acknowledge`);
    expect(ok.status).toBe(200);
    expect(ok.body.acknowledgedAt).toBeTruthy();
    expect((ctx.deps.db.prepare("SELECT count(*) c FROM audit_log WHERE action='finding.acknowledge'").get() as any).c).toBe(1);
    expect((await a.agent.post('/api/v1/findings/not-a-uuid/acknowledge')).status).toBe(422);
  });

  it('admin and caregiver cannot use check endpoints (BR-08); consent revoked -> 403', async () => {
    const ctx = createTestApp({}, { seed: true });
    const admin = await ctx.login('adm@x.com', { role: 'admin' });
    const cg = await ctx.login('cg@x.com', { role: 'caregiver' });
    expect((await admin.agent.post('/api/v1/checks').send({})).status).toBe(403);
    expect((await cg.agent.get('/api/v1/checks')).status).toBe(403);
    const p = await ctx.login('p@x.com');
    await p.agent.delete('/api/v1/me/consents/health_data');
    expect((await p.agent.post('/api/v1/checks').send({})).status).toBe(403);
  });
});
