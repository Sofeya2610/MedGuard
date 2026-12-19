import { describe, expect, it } from 'vitest';
import { PDFParse } from 'pdf-parse';
import { createTestApp, makeEvent } from '../../../test/helpers.js';
import { csvCell, toCsv } from './csv.js';

async function pdfText(buf: Buffer): Promise<string> {
  const p = new PDFParse({ data: new Uint8Array(buf) });
  const r = await p.getText();
  await p.destroy();
  return r.text.replace(/\s+/g, ' ');
}
const bin = (res: any) => (res.body as Buffer);
const binary = (r: any) => r.buffer(true).parse((res: any, cb: any) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});

async function setup() {
  const ctx = createTestApp({}, { seed: true });
  ctx.deps.clock.set('2027-01-20T12:00:00.000Z');
  const u = await ctx.login('p@x.com');
  // 3 doses of metformin: 2 taken on time, 1 missed
  makeEvent(ctx, u.id, { plannedAt: '2027-01-18T06:00:00.000Z', status: 'taken' });
  ctx.deps.db.prepare("UPDATE intake_events SET taken_at='2027-01-18T06:05:00.000Z'").run();
  const e2 = makeEvent(ctx, u.id, { plannedAt: '2027-01-19T06:00:00.000Z', status: 'taken' });
  ctx.deps.db.prepare("UPDATE intake_events SET taken_at='2027-01-19T06:02:00.000Z' WHERE id=?").run(e2.eventId);
  makeEvent(ctx, u.id, { plannedAt: '2027-01-20T06:00:00.000Z', status: 'missed' });
  return { ctx, u };
}

describe('csv helpers', () => {
  it('escapes commas, quotes and newlines; BOM; CRLF; formula guard', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('he said "hi"')).toBe('"he said ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell(null)).toBe('');
    const csv = toCsv(['a', 'b'], [[1, 'x,y']]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toBe('﻿a,b\r\n1,"x,y"\r\n');
  });
});

describe('reports (FR-42, FR-38, TC-18)', () => {
  it('adherence.pdf: %PDF, disclaimer, data date, Cyrillic drug name, adherence percent', async () => {
    const { u } = await setup();
    const r = await binary(u.agent.get('/api/v1/reports/adherence.pdf').query({ from: '2027-01-17', to: '2027-01-20' }));
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/application\/pdf/);
    expect(r.headers['cache-control']).toBe('no-store');
    const buf = bin(r);
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
    const text = await pdfText(buf);
    expect(text).toContain('Метформін Демо');
    expect(text).toMatch(/не медична консультація/);
    expect(text).toMatch(/відсутність попередження не означає, що поєднання безпечне/);
    expect(text).toMatch(/Дані станом на demo-seed@/);
    expect(text).toContain('66.67 %'); // 2 of 3
    expect(text).toContain('не прийнято');
  });

  it('adherence.pdf with no events shows "—" and an empty-state line', async () => {
    const ctx = createTestApp({}, { seed: true });
    const u = await ctx.login('p@x.com');
    const r = await binary(u.agent.get('/api/v1/reports/adherence.pdf'));
    const text = await pdfText(bin(r));
    expect(text).toContain('Дотримання курсу: —');
    expect(text).toContain('Подій за обраний період немає');
  });

  it('course.pdf lists active drugs and last check findings with severity WORDS', async () => {
    const { ctx, u } = await setup();
    const body = (drugId: number, ack: string[] = []) => ({ drugId, doseAmount: 1, doseUnit: 'таб.', startDate: '2027-01-01', schedules: [{ timeOfDay: '08:00', tz: 'Europe/Kyiv', graceMinutes: 60 }], acknowledgedFindingIds: ack });
    await u.agent.post('/api/v1/prescriptions').send(body(1));
    const prev = await u.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: 2 });
    await u.agent.post('/api/v1/prescriptions').send(body(2, prev.body.findings.map((f: any) => f.fingerprint)));
    const r = await binary(u.agent.get('/api/v1/reports/course.pdf'));
    expect(r.status).toBe(200);
    const text = await pdfText(bin(r));
    expect(text).toContain('Варфарин Нікомед');
    expect(text).toContain('Аспірин Кардіо');
    expect(text).toContain('СЕРЙОЗНА (major)');
    expect(text).toMatch(/Джерело: manual-demo/);
    expect(text).toMatch(/підтверджено пацієнтом/);
    expect(text).toMatch(/не медична консультація/);
    void ctx;
  });

  it('course.pdf without any check never claims safety', async () => {
    const ctx = createTestApp({}, { seed: true });
    const u = await ctx.login('p@x.com');
    const text = await pdfText(bin(await binary(u.agent.get('/api/v1/reports/course.pdf'))));
    expect(text).toContain('Перевірку сумісності ще не виконували');
    expect(text).toMatch(/Дані станом на/);
  });

  it('intake.csv: BOM, header, escapes notes with commas/quotes/newlines', async () => {
    const { ctx, u } = await setup();
    ctx.deps.db.prepare("UPDATE intake_events SET note='ранок, \"запив\" водою\nдобре' WHERE planned_at='2027-01-18T06:00:00.000Z'").run();
    const r = await u.agent.get('/api/v1/reports/intake.csv').query({ from: '2027-01-17', to: '2027-01-20' });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/csv; charset=utf-8/);
    const t = r.text;
    expect(t.charCodeAt(0)).toBe(0xfeff);
    expect(t).toContain('planned_local,planned_utc,drug,dose,status,status_uk,taken_local,note');
    expect(t).toContain('"ранок, ""запив"" водою\nдобре"');
    expect(t).toContain('2027-01-18T08:00'); // local Kyiv time
    expect(t.split('\r\n').filter(Boolean)).toHaveLength(4); // header + 3 rows (one multi-line note counted as one record line break inside quotes → raw split sees +1)
  });

  it('range > 366 days -> 422; bad dates -> 422; inverted range -> 422', async () => {
    const { u } = await setup();
    expect((await u.agent.get('/api/v1/reports/intake.csv').query({ from: '2025-01-01', to: '2027-01-01' })).status).toBe(422);
    expect((await u.agent.get('/api/v1/reports/intake.csv').query({ from: 'nope' })).status).toBe(422);
    expect((await u.agent.get('/api/v1/reports/intake.csv').query({ from: '2027-01-10', to: '2027-01-01' })).status).toBe(422);
    expect((await u.agent.get('/api/v1/reports/intake.csv').query({ from: '2026-01-20', to: '2027-01-20' })).status).toBe(200);
  });

  it('caregiver exports only with an accepted link that allows history; admin forbidden; other patient forbidden', async () => {
    const { ctx, u } = await setup();
    const cg = await ctx.login('cg@x.com', { role: 'caregiver' });
    expect((await cg.agent.get('/api/v1/reports/intake.csv')).status).toBe(422); // patientId required
    expect((await cg.agent.get('/api/v1/reports/intake.csv').query({ patientId: u.id })).status).toBe(403);
    const link = (await u.agent.post('/api/v1/care/links').send({ email: 'cg@x.com', canViewHistory: false })).body;
    await cg.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'accepted' });
    expect((await cg.agent.get('/api/v1/reports/intake.csv').query({ patientId: u.id })).status).toBe(403);
    await u.agent.patch(`/api/v1/care/links/${link.id}`).send({ canViewHistory: true });
    expect((await cg.agent.get('/api/v1/reports/intake.csv').query({ patientId: u.id })).status).toBe(200);
    const other = await ctx.login('o@x.com');
    expect((await other.agent.get('/api/v1/reports/intake.csv').query({ patientId: u.id })).status).toBe(403);
    const ad = await ctx.login('ad@x.com', { role: 'admin' });
    expect((await ad.agent.get('/api/v1/reports/course.pdf')).status).toBe(403);
  });
});
