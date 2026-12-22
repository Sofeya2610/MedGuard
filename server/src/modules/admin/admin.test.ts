import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createTestApp } from '../../../test/helpers.js';
import { decodeCsv, describeForm, extractSubstances } from './sync/drlz.js';
import { importDdinter } from './sync/ddinter.js';
import { seedDemo } from '../../db/seed.js';
import { searchDrugs } from '../catalog/search.js';
import { DDINTER_FILES, downloadDdinter, mapLevel } from './sync/ddinter.js';
import { SafeHttp } from '../../integrations/http.js';
import { bumpDataVersion, getDataVersion } from '../interaction/data-version.js';

const FIX = fileURLToPath(new URL('../../../test/fixtures/', import.meta.url));
const TMP = fileURLToPath(new URL('../../../data/test-tmp/', import.meta.url));
const DDINTER_DIR = `${FIX}ddinter`;
const drlzText = () => readFileSync(`${FIX}drlz-sample.csv`, 'utf8');

let server: http.Server;
let base: string;
beforeAll(async () => {
  mkdirSync(TMP, { recursive: true });
  server = http.createServer((req, res) => {
    if (req.url!.startsWith('/slow')) return void setTimeout(() => res.end(drlzText()), 250);
    if (req.url!.startsWith('/dd/')) return void res.end('DDInterID_A,Drug_A,DDInterID_B,Drug_B,Level\nDDInter1,Warfarin,DDInter2,Aspirin,Major\n');
    res.statusCode = 404;
    res.end('nope');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  rmSync(TMP, { recursive: true, force: true });
});

async function admin(env: Record<string, string> = {}) {
  const ctx = createTestApp({}, { seed: true, env: { DDINTER_CSV_DIR: DDINTER_DIR, ...env } });
  const a = await ctx.login('adm@x.com', { role: 'admin' });
  return { ctx, a };
}
const sync = (a: any, source: string, body: object = {}) => a.agent.post(`/api/v1/admin/sync/${source}`).send(body);
const count = (ctx: any, sql: string) => (ctx.deps.db.prepare(sql).get() as any).c as number;

describe('admin access (BR-08)', () => {
  it('patients, caregivers and anonymous callers cannot use admin routes', async () => {
    const ctx = createTestApp({}, { seed: true });
    const p = await ctx.login('p@x.com');
    const cg = await ctx.login('cg@x.com', { role: 'caregiver' });
    const routes: [string, string][] = [
      ['post', '/api/v1/admin/sync/ddinter'], ['get', '/api/v1/admin/sync-runs'], ['get', '/api/v1/admin/drug-mapping'],
      ['put', '/api/v1/admin/drug-mapping'], ['get', '/api/v1/admin/rules'], ['post', '/api/v1/admin/rules'], ['delete', '/api/v1/admin/rules/i-1'],
    ];
    for (const [m, url] of routes) {
      expect(((await (p.agent as any)[m](url).send({})).status), `patient ${m} ${url}`).toBe(403);
      expect(((await (cg.agent as any)[m](url).send({})).status), `caregiver ${m} ${url}`).toBe(403);
      expect(((await (request(ctx.app) as any)[m](url).send({})).status), `anon ${m} ${url}`).toBe(401);
    }
  });

  it('BR-08: an admin token gets 403 on every patient-data route', async () => {
    const { ctx, a } = await admin();
    const id = '11111111-1111-4111-8111-111111111111';
    const routes: [string, string][] = [
      ['get', '/api/v1/me/health-profile'], ['put', '/api/v1/me/health-profile'],
      ['get', '/api/v1/prescriptions'], ['post', '/api/v1/prescriptions'], ['post', '/api/v1/prescriptions/preview-check'], [`patch`, `/api/v1/prescriptions/${id}`],
      ['get', `/api/v1/prescriptions/${id}/schedules`], ['put', `/api/v1/prescriptions/${id}/schedules`],
      ['post', '/api/v1/checks'], ['get', '/api/v1/checks'], ['get', `/api/v1/checks/${id}`], ['post', `/api/v1/findings/${id}/acknowledge`],
      ['get', '/api/v1/intake/today'], ['get', '/api/v1/intake'], ['post', `/api/v1/intake/${id}/take`], ['get', '/api/v1/adherence'],
      ['get', '/api/v1/channels'], ['post', '/api/v1/channels'], ['post', '/api/v1/care/links'], ['get', '/api/v1/care/links'], ['get', '/api/v1/care/patients'],
      ['get', `/api/v1/care/patients/${id}/intake`], ['get', '/api/v1/reports/adherence.pdf'], ['get', '/api/v1/reports/course.pdf'], ['get', '/api/v1/reports/intake.csv'],
    ];
    for (const [m, url] of routes) expect(((await (a.agent as any)[m](url).send({})).status), `${m} ${url}`).toBe(403);
    void ctx;
  });
});

describe('DDInter sync (TC-19)', () => {
  it('imports fixture: counters, canonical order, level mapping, unmatched names reported, run row stored', async () => {
    const { ctx, a } = await admin();
    const before = count(ctx, "SELECT count(*) c FROM interactions WHERE source='ddinter'");
    expect(before).toBe(0);
    const r = await sync(a, 'ddinter');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ source: 'ddinter', status: 'success', rowsAdded: 5, rowsSkipped: 2 });
    expect(r.body.stats.unmatchedNames).toEqual(['Unobtainium']);
    expect(r.body.stats.invalid).toBe(1);
    expect(r.body.stats.coveragePercent).toBeGreaterThan(80);
    expect(count(ctx, "SELECT count(*) c FROM interactions WHERE source='ddinter'")).toBe(5);
    expect(count(ctx, 'SELECT count(*) c FROM interactions WHERE substance_a_id >= substance_b_id')).toBe(0);
    expect(count(ctx, "SELECT count(*) c FROM interactions WHERE source='ddinter' AND severity='unknown'")).toBe(1);
    expect(count(ctx, "SELECT count(*) c FROM interactions WHERE source='ddinter' AND license='CC BY-NC-SA 4.0'")).toBe(5);
    expect(count(ctx, 'SELECT count(*) c FROM sync_runs')).toBe(1);
  });

  it('running twice changes nothing (no new rows, no data_version bump)', async () => {
    const { ctx, a } = await admin();
    await sync(a, 'ddinter');
    const v = getDataVersion(ctx.deps.db);
    const r2 = await sync(a, 'ddinter');
    expect(r2.body).toMatchObject({ status: 'success', rowsAdded: 0, rowsUpdated: 0 });
    expect(count(ctx, "SELECT count(*) c FROM interactions WHERE source='ddinter'")).toBe(5);
    expect(getDataVersion(ctx.deps.db)).toBe(v);
    expect((await a.agent.get('/api/v1/admin/sync-runs')).body.total).toBe(2);
  });

  it('TC-19 + TC-09: a sync bumps data_version, so cached checks recompute and reflect the new severity', async () => {
    const { ctx, a } = await admin();
    const p = await ctx.login('p@x.com');
    // active: metformin(3); candidate: furosemide(24): seed rule is "minor"
    ctx.deps.db.prepare("INSERT INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,start_date,created_at) VALUES ('rx1',?,3,1,'t','2027-01-01','2027-01-01T00:00:00Z')").run(p.id);
    const first = await p.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: 24 });
    expect(first.body.maxSeverity).toBe('minor');
    expect((await p.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: 24 })).headers['x-cache']).toBe('HIT');
    await sync(a, 'ddinter');
    const after = await p.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: 24 });
    expect(after.headers['x-cache']).toBe('MISS');
    expect(after.body.maxSeverity).toBe('moderate'); // highest of manual-demo(minor) and ddinter(moderate)
    expect(after.body.dataVersion).toMatch(/^ddinter@/);
    expect(after.body.findings[0].source).toBe('ddinter+manual-demo');
  });

  it('missing directory => run is recorded as failed (not a 500)', async () => {
    const { a } = await admin({ DDINTER_CSV_DIR: `${TMP}nothing-here` });
    const r = await sync(a, 'ddinter');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('failed');
    expect(r.body.error).toMatch(/not found/i);
  });

  it('download=true fetches the files over the allow-listed host', async () => {
    const dir = `${TMP}dl`;
    const files = await downloadDdinter(dir, new SafeHttp({ allowedHosts: ['127.0.0.1'], timeoutMs: 2000 }), `${base}/dd`);
    expect(files).toHaveLength(DDINTER_FILES.length);
    expect(readdirSync(dir)).toHaveLength(8);
    await expect(downloadDdinter(`${TMP}dl2`, new SafeHttp({ allowedHosts: ['127.0.0.1'], timeoutMs: 2000 }), `${base}/missing`)).rejects.toThrow(/HTTP 404/);
  });

  it('level mapping', () => {
    expect(['Major', 'moderate', 'MINOR', 'Unknown', '', 'weird'].map(mapLevel)).toEqual(['major', 'moderate', 'minor', 'unknown', 'unknown', 'unknown']);
  });

  it('createMissing=true adds unknown substances instead of skipping them', async () => {
    const { ctx, a } = await admin();
    const r = await sync(a, 'ddinter', { createMissing: true });
    expect(r.body.rowsAdded).toBe(6);
    expect((ctx.deps.db.prepare("SELECT ddinter_id FROM active_substances WHERE name='unobtainium'").get() as any).ddinter_id).toBe('DDInter9');
  });
});

describe('DRLZ import', () => {
  it('extractSubstances strips salts, quantities and notes', () => {
    expect(extractSubstances('Метформін гідрохлорид 500 мг')).toEqual(['метформін']);
    expect(extractSubstances('Amlodipine besylate 5 mg; Lisinopril dihydrate 10 mg')).toEqual(['amlodipine', 'lisinopril']);
    expect(extractSubstances('діюча речовина: ібупрофен (у формі натрієвої солі) 400 мг')).toEqual(['ібупрофен']);
    expect(extractSubstances('')).toEqual([]);
    expect(extractSubstances('Paracetamol 500 mg + Caffeine 65 mg')).toEqual(['paracetamol', 'caffeine']);
  });

  it('imports text, links known substances, counts broken rows, and is idempotent', async () => {
    const { ctx, a } = await admin();
    const r = await sync(a, 'drlz', { text: drlzText() });
    expect(r.body).toMatchObject({ status: 'success', rowsAdded: 4, rowsSkipped: 2 });
    expect(r.body.stats.invalid).toBe(2);
    expect(r.body.stats.unmatchedNames).toEqual(['зеленаказка']);
    const metf: any = ctx.deps.db.prepare("SELECT id, normalized FROM drugs WHERE drlz_reg_no='UA/0001/01/01'").get();
    expect(metf.normalized).toBe(1);
    expect((ctx.deps.db.prepare('SELECT s.name FROM drug_substances ds JOIN active_substances s ON s.id=ds.substance_id WHERE ds.drug_id=?').all(metf.id) as any[]).map((x) => x.name)).toEqual(['metformin']);
    const combi: any = ctx.deps.db.prepare("SELECT id FROM drugs WHERE drlz_reg_no='UA/0003/01/01'").get();
    expect(count(ctx, `SELECT count(*) c FROM drug_substances WHERE drug_id=${combi.id}`)).toBe(2);
    expect((ctx.deps.db.prepare("SELECT normalized FROM drugs WHERE drlz_reg_no='UA/0004/01/01'").get() as any).normalized).toBe(0);
    const again = await sync(a, 'drlz', { text: drlzText() });
    expect(again.body).toMatchObject({ rowsAdded: 0, rowsUpdated: 0 });
    expect(count(ctx, "SELECT count(*) c FROM drugs WHERE source='drlz'")).toBe(4);
    // searchable right away
    const p = await ctx.login('p@x.com');
    expect((await p.agent.get('/api/v1/drugs').query({ q: 'Комбі' })).body.items[0].tradeName).toBe('Комбі-Тест');
  });

  it('unrecognised headers => failed run with the headers listed', async () => {
    const { a } = await admin();
    const r = await sync(a, 'drlz', { text: 'a,b\n1,2\n' });
    expect(r.body.status).toBe('failed');
    expect(r.body.error).toMatch(/columns not recognised/);
  });

  it('a 404 URL fails cleanly (status failed + error), a slow server holds the lock -> concurrent run gets 409', async () => {
    const { a } = await admin();
    const bad = await sync(a, 'drlz', { url: `${base}/missing.csv` });
    expect(bad.status).toBe(200);
    expect(bad.body).toMatchObject({ status: 'failed' });
    expect(bad.body.error).toMatch(/404/);
    const [r1, r2] = await Promise.all([sync(a, 'drlz', { url: `${base}/slow` }), (async () => { await new Promise((r) => setTimeout(r, 40)); return sync(a, 'drlz', { text: drlzText() }); })()]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
  });

  it('stale "running" rows from a dead process are abandoned instead of blocking forever', async () => {
    const { ctx } = await admin();
    ctx.deps.db.prepare("INSERT INTO sync_runs(source,started_at,status) VALUES ('ddinter','2027-01-01T00:00:00.000Z','running')").run();
    ctx.deps.clock.set('2027-01-15T08:00:00.000Z');
    const fresh = await ctx.login('adm@x.com');
    expect((await sync(fresh, 'ddinter')).body.status).toBe('success');
    expect(count(ctx, "SELECT count(*) c FROM sync_runs WHERE status='failed'")).toBe(1);
  });

  it('path outside the data directory is rejected (no arbitrary file read)', async () => {
    const { a } = await admin();
    const r = await sync(a, 'drlz', { path: 'C:/Windows/win.ini' });
    expect(r.status).toBe(422);
  });

  it('rxnorm-map links drugs that still have no substances', async () => {
    const { ctx, a } = await admin();
    ctx.deps.db.prepare("INSERT INTO drugs(trade_name,inn,source,normalized,updated_at) VALUES ('Z1','Newstatin','drlz',0,'2027-01-01T00:00:00Z')").run();
    ctx.deps.rxnorm.terms.set('newstatin', { rxcui: '99999', name: 'newstatin', score: 10 });
    const r = await sync(a, 'rxnorm-map');
    expect(r.body).toMatchObject({ status: 'success', rowsUpdated: 1 });
  });
});

describe('real State Register file (rows copied from reestr.csv, windows-1251)', () => {
  const realText = () => decodeCsv(readFileSync(`${FIX}drlz-real-sample.csv`));
  const drug = (ctx: any, reg: string) => ctx.deps.db.prepare('SELECT * FROM drugs WHERE drlz_reg_no=?').get(reg) as any;
  const subs = (ctx: any, id: number) =>
    (ctx.deps.db.prepare('SELECT s.name FROM drug_substances ds JOIN active_substances s ON s.id=ds.substance_id WHERE ds.drug_id=? ORDER BY s.name').all(id) as any[]).map((x) => x.name);

  it('describeForm separates form and strength, and never takes a package size for a strength', () => {
    expect(describeForm('таблетки, вкриті кишковорозчинною оболонкою, по 100 мг; по 14 таблеток у блістері')).toEqual({ form: 'таблетки, вкриті кишковорозчинною оболонкою', strength: '100 мг' });
    expect(describeForm('таблетки, вкриті плівковою оболонкою, по 160 мг/12,5 мг/10 мг, по 10 таблеток у блістері')).toEqual({ form: 'таблетки, вкриті плівковою оболонкою', strength: '160 мг/12,5 мг/10 мг' });
    expect(describeForm('розчин для інфузій, 5 мг/мл, по 100 мл у флаконі')).toEqual({ form: 'розчин для інфузій', strength: '5 мг/мл' });
    expect(describeForm('мазь 0,025 % по 15 г у тубі')).toEqual({ form: 'мазь', strength: '0,025 %' });
    expect(describeForm('краплі для перорального застосування по 30 мл або по 50 мл у флаконі').strength).toBeNull();
    expect(describeForm('порошок для орального розчину по 5 г у саше').strength).toBeNull();
  });

  it('imports it: raw substances, bulk goods and outdated duplicates are left out, INN is linked, decoding is automatic', async () => {
    const { ctx, a } = await admin();
    const r = await sync(a, 'drlz', { text: realText() });
    expect(r.body).toMatchObject({ status: 'success', rowsAdded: 6, rowsSkipped: 3 });
    expect(r.body.stats).toMatchObject({ excluded: 3, incomplete: 2 });
    expect(drug(ctx, 'UA/7802/01/01')).toMatchObject({ trade_name: 'АСПІРИН КАРДІО®', inn: 'Acetylsalicylic acid', strength: '100 мг', atc_code: 'B01AC06', normalized: 1 });
    expect(subs(ctx, drug(ctx, 'UA/7802/01/01').id)).toEqual(['acetylsalicylic acid']);
    expect(subs(ctx, drug(ctx, 'UA/18938/01/02').id)).toEqual(['amlodipine', 'hydrochlorothiazide', 'valsartan']);
    expect(drug(ctx, 'UA/10532/01/01')).toBeUndefined(); // raw substance
    expect(drug(ctx, 'UA/17824/01/01')).toBeUndefined(); // in bulk
    expect((await sync(a, 'drlz', { text: realText() })).body).toMatchObject({ rowsAdded: 0, rowsUpdated: 0 });
  });

  it('BR-04: a combination known only in part is checked for the known part AND reported as not verified', async () => {
    const { ctx, a } = await admin();
    await sync(a, 'drlz', { text: realText() });
    const partial = drug(ctx, 'UA/17127/01/02'); // "Valsartan and diuretics"
    expect(partial.normalized).toBe(0);
    expect(subs(ctx, partial.id)).toEqual(['valsartan']);
    const p = await ctx.login('p@x.com');
    expect((await p.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: partial.id })).body.unverifiedDrugs).toEqual([partial.id]);
    expect((await a.agent.get('/api/v1/admin/drug-mapping').query({ limit: 100 })).body.items.map((x: any) => x.id)).toContain(partial.id);
  });

  it('two real medicines produce the warfarin + aspirin finding; a substance absent from DDInter is not verified', async () => {
    const { ctx, a } = await admin();
    await sync(a, 'drlz', { text: realText(), replaceDemo: true });
    await sync(a, 'ddinter', { replaceDemo: true });
    const p = await ctx.login('p@x.com');
    const warfarin = drug(ctx, 'UA/7943/01/01').id;
    ctx.deps.db.prepare("INSERT INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,start_date,created_at) VALUES ('rx1',?,?,1,'t','2027-01-01','2027-01-01T00:00:00Z')").run(p.id, warfarin);
    const r = (await p.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: drug(ctx, 'UA/7802/01/01').id })).body;
    expect(r).toMatchObject({ maxSeverity: 'major', unverifiedDrugs: [] });
    expect(r.findings[0].source).toBe('ddinter');
    const triple = drug(ctx, 'UA/18938/01/02').id; // valsartan is not in the DDInter fixture
    expect((await p.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: triple })).body.unverifiedDrugs).toEqual([triple]);
  });

  it('replaceDemo hides demo medicines from search, keeps the ones already in a course, and survives db:seed', async () => {
    const { ctx, a } = await admin();
    const { db } = ctx.deps;
    const p = await ctx.login('p@x.com');
    db.prepare("INSERT INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,start_date,created_at) VALUES ('rx1',?,1,1,'t','2027-01-01','2027-01-01T00:00:00Z')").run(p.id);
    const r = await sync(a, 'drlz', { text: realText(), replaceDemo: true });
    expect(r.body.stats.demoRemoved).toBe(30);
    seedDemo(db, { bcryptCost: 4 });
    expect(count(ctx, "SELECT count(*) c FROM drugs WHERE source='demo'")).toBe(1);
    expect(searchDrugs(db, 'варфарин', 10).map((x) => x.tradeName)).toEqual(['ВАРФАРЕКС®']);
    expect(JSON.stringify((await p.agent.get('/api/v1/prescriptions')).body)).toContain('Варфарин Нікомед');
  });

  it('an admin mapping made by hand is not undone by the next import', async () => {
    const { ctx, a } = await admin();
    await sync(a, 'drlz', { text: realText() });
    const id = drug(ctx, 'UA/17127/01/02').id;
    await a.agent.put('/api/v1/admin/drug-mapping').send({ drugId: id, substances: ['valsartan', 'hydrochlorothiazide'] });
    await sync(a, 'drlz', { text: realText() });
    expect(drug(ctx, 'UA/17127/01/02').normalized).toBe(1);
    expect(subs(ctx, id)).toEqual(['hydrochlorothiazide', 'valsartan']);
  });

  it('accepts a register-sized upload from an admin only; other routes keep the 100 KB limit', async () => {
    const { ctx, a } = await admin();
    const big = `${realText()}${'\r\n'.repeat(200_000)}`;
    expect((await sync(a, 'drlz', { text: big })).body.status).toBe('success');
    const p = await ctx.login('p@x.com');
    expect((await sync(p, 'drlz', { text: big })).status).toBe(403);
    expect((await sync(a, 'ddinter', { path: 'x'.repeat(200_000) })).body.code).toBe('payload_too_large');
  });

  it('DDInter: spelling variants and routes meet the local INN, the highest severity of repeated pairs wins, order does not matter', async () => {
    const { ctx } = await admin();
    const { db } = ctx.deps;
    db.prepare("INSERT INTO active_substances(name) VALUES ('aciclovir'),('xylometazoline')").run();
    const csv = 'DDInterID_A,Drug_A,DDInterID_B,Drug_B,Level\n1,Acyclovir,2,Warfarin,Major\n2,Warfarin,1,Acyclovir,Minor\n3,Xylometazoline (nasal),2,Warfarin,Moderate\n';
    const run = () => importDdinter(db, ['x.csv'], { readText: () => csv });
    expect(await run()).toMatchObject({ added: 2, updated: 0 });
    expect(await run()).toMatchObject({ added: 0, updated: 0 });
    const sev = (n: string) => (db.prepare("SELECT i.severity FROM interactions i JOIN active_substances s ON s.id IN (i.substance_a_id,i.substance_b_id) WHERE s.name=? AND i.source='ddinter'").get(n) as any).severity;
    expect([sev('aciclovir'), sev('xylometazoline')]).toEqual(['major', 'moderate']);
  });
});

describe('data version, rules, mapping', () => {
  it('bumpDataVersion: source@date#n increments and clears the cache', async () => {
    const { ctx } = await admin();
    ctx.deps.cache.set('k', 1);
    const v = bumpDataVersion(ctx.deps.db, ctx.deps.clock, 'ddinter', ctx.deps.cache);
    expect(v).toMatch(/^ddinter@2027-01-15#2$/);
    expect(ctx.deps.cache.size()).toBe(0);
    expect(getDataVersion(ctx.deps.db)).toBe(v);
  });

  it('manual interaction rule is picked up by checks; delete removes it; imported rows cannot be deleted', async () => {
    const { ctx, a } = await admin();
    const p = await ctx.login('p@x.com');
    ctx.deps.db.prepare("INSERT INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,start_date,created_at) VALUES ('rx1',?,12,1,'t','2027-01-01','2027-01-01T00:00:00Z')").run(p.id);
    expect((await p.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: 7 })).body.maxSeverity).toBe('none'); // amlodipine vs digoxin
    const add = await a.agent.post('/api/v1/admin/rules').send({ kind: 'interaction', substanceA: 'digoxin', substanceB: 'amlodipine', severity: 'moderate', mechanism: 'demo' });
    expect(add.status).toBe(201);
    expect((await p.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: 7 })).body.maxSeverity).toBe('moderate');
    const list = await a.agent.get('/api/v1/admin/rules');
    expect(list.body.items.some((r: any) => r.id === add.body.id && r.substanceA && r.substanceB)).toBe(true);
    expect((await a.agent.delete(`/api/v1/admin/rules/${add.body.id}`)).status).toBe(204);
    expect((await p.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: 7 })).body.maxSeverity).toBe('none');
    expect((await a.agent.delete('/api/v1/admin/rules/i-1')).status).toBe(404); // seed rows are 'manual-demo', not editable
    expect((await a.agent.post('/api/v1/admin/rules').send({ kind: 'interaction', substanceA: 'nonexistent', substanceB: 'digoxin', severity: 'minor' })).status).toBe(422);
    expect((await a.agent.post('/api/v1/admin/rules').send({ kind: 'contraindication', substanceA: 'digoxin', conditionCode: 'ZZ9', severity: 'minor' })).status).toBe(422);
    expect((await a.agent.post('/api/v1/admin/rules').send({ kind: 'contraindication', substanceA: 'digoxin', conditionCode: 'N18', severity: 'moderate' })).status).toBe(201);
  });

  it('drug mapping: unmapped list, PUT links substances, drug becomes verified', async () => {
    const { ctx, a } = await admin();
    const p = await ctx.login('p@x.com');
    const before = await a.agent.get('/api/v1/admin/drug-mapping');
    expect(before.body.items.map((d: any) => d.id)).toContain(31);
    expect((await p.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: 31 })).body.unverifiedDrugs).toEqual([31]);
    expect((await a.agent.put('/api/v1/admin/drug-mapping').send({ drugId: 31, substances: ['warfarin'] })).status).toBe(200);
    expect((await p.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: 31 })).body.unverifiedDrugs).toEqual([]);
    expect((await a.agent.put('/api/v1/admin/drug-mapping').send({ drugId: 99999, substances: ['x'] })).status).toBe(404);
  });
});

describe('health and ops', () => {
  it('/health, /api/v1/health, /metrics, dev outbox in non-production', async () => {
    const ctx = createTestApp();
    expect((await request(ctx.app).get('/health')).body).toEqual({ status: 'ok', db: 'ok' });
    expect((await request(ctx.app).get('/api/v1/health')).status).toBe(200);
    expect((await request(ctx.app).get('/metrics')).text).toContain('http_requests_total');
    expect((await request(ctx.app).get('/api/v1/dev/outbox')).body).toHaveProperty('mail');
  });
});
