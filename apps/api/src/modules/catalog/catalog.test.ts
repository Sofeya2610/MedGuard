import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../../test/helpers.js';
import { normalizeDrugToSubstances } from './service.js';

describe('catalog routes', () => {
  it('requires auth', async () => {
    const { app } = createTestApp({}, { seed: true });
    const request = (await import('supertest')).default;
    expect((await request(app).get('/api/v1/drugs?q=asp')).status).toBe(401);
  });

  it('GET /drugs?q= returns hits; GET /drugs/:id includes substances[]', async () => {
    const ctx = createTestApp({}, { seed: true });
    const { agent } = await ctx.login();
    const s = await agent.get('/api/v1/drugs').query({ q: 'аспірин' });
    expect(s.status).toBe(200);
    expect(s.body.items[0].tradeName).toBe('Аспірин Кардіо');
    const d = await agent.get(`/api/v1/drugs/${s.body.items[0].id}`);
    expect(d.status).toBe(200);
    expect(d.body.substances[0]).toMatchObject({ name: 'acetylsalicylic acid' });
    expect(d.body.normalized).toBe(true);
    expect((await agent.get('/api/v1/drugs/999999')).status).toBe(404);
    expect((await agent.get('/api/v1/drugs/abc')).status).toBe(422);
  });

  it('hostile and giant queries over HTTP return 200 + array', async () => {
    const ctx = createTestApp({}, { seed: true });
    const { agent } = await ctx.login();
    for (const q of ['"', 'a*', 'OR', 'NEAR(a b)', ')))', 'ж'.repeat(1500), 'a'.repeat(10_000), '😀']) {
      const r = await agent.get('/api/v1/drugs').query({ q });
      expect(r.status, q.slice(0, 10)).toBe(200);
      expect(Array.isArray(r.body.items)).toBe(true);
    }
  });

  it('label is cached after the first call and degrades when openFDA fails', async () => {
    const ctx = createTestApp({}, { seed: true });
    const { agent } = await ctx.login();
    const a = await agent.get('/api/v1/drugs/2/label');
    const b = await agent.get('/api/v1/drugs/2/label');
    expect(a.body.text).toBe('Interaction text (fake)');
    expect(b.body.text).toBe('Interaction text (fake)');
    expect(ctx.deps.openfda.calls).toBe(1);
    ctx.deps.cache.clear();
    ctx.deps.openfda.failWith = new Error('timeout');
    const c = await agent.get('/api/v1/drugs/2/label');
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ text: null, degraded: true });
  });

  it('GET /conditions?q= searches ICD-10 reference', async () => {
    const ctx = createTestApp();
    const { agent } = await ctx.login();
    const r = await agent.get('/api/v1/conditions').query({ q: 'нирок' });
    expect(r.body.items.some((c: any) => c.code === 'N18')).toBe(true);
  });
});

describe('normalizeDrugToSubstances', () => {
  it('uses local names first, then RxNorm; RxNorm failure => degraded + unverified, no throw', async () => {
    const ctx = createTestApp({}, { seed: true });
    const { db, rxnorm } = ctx.deps;
    const ins = db.prepare("INSERT INTO drugs(trade_name,inn,source,normalized,updated_at) VALUES (?,?,'drlz',0,'2027-01-01T00:00:00Z')");
    const local = Number(ins.run('X1', 'Metformin').lastInsertRowid);
    expect(await normalizeDrugToSubstances(db, rxnorm, local)).toMatchObject({ normalized: true, degraded: false });
    expect(rxnorm.calls).toBe(0);

    rxnorm.terms.set('newstatin', { rxcui: '99999', name: 'newstatin', score: 10.4 });
    const viaRx = Number(ins.run('X2', 'Newstatin').lastInsertRowid);
    const r2 = await normalizeDrugToSubstances(db, rxnorm, viaRx);
    expect(r2.normalized).toBe(true);
    expect((db.prepare("SELECT rxcui FROM active_substances WHERE name='newstatin'").get() as any).rxcui).toBe('99999');

    rxnorm.terms.set('lookalike', { rxcui: '5', name: 'completely different thing', score: 3 });
    const noMatch = Number(ins.run('X5', 'Lookalike').lastInsertRowid);
    expect(await normalizeDrugToSubstances(db, rxnorm, noMatch)).toEqual({ substanceIds: [], normalized: false, degraded: false });

    rxnorm.failWith = new Error('500');
    const broken = Number(ins.run('X3', 'Unknownium').lastInsertRowid);
    expect(await normalizeDrugToSubstances(db, rxnorm, broken)).toEqual({ substanceIds: [], normalized: false, degraded: true });

    const noInn = Number(ins.run('X4', null).lastInsertRowid);
    expect(await normalizeDrugToSubstances(db, rxnorm, noInn)).toEqual({ substanceIds: [], normalized: false, degraded: false });
  });
});
