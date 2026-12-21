import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp, makeEvent } from '../../../test/helpers.js';

async function setup() {
  const ctx = createTestApp({}, { seed: true });
  ctx.deps.clock.set('2027-01-15T10:00:00.000Z');
  const p = await ctx.login('patient@x.com');
  const cg = await ctx.login('cg@x.com', { role: 'caregiver' });
  makeEvent(ctx, p.id, { plannedAt: '2027-01-15T06:00:00.000Z', status: 'taken' });
  return { ctx, p, cg };
}
const invite = (p: any, email = 'cg@x.com', extra = {}) => p.agent.post('/api/v1/care/links').send({ email, ...extra });

describe('care links (FR-40..43, BR-07, BR-08, TC-03, TC-15)', () => {
  it('patient invites -> pending row + invitation mail; duplicate -> 409; self-invite -> 422', async () => {
    const { ctx, p } = await setup();
    const r = await invite(p);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'pending', inviteEmail: 'cg@x.com', canViewHistory: true });
    expect(ctx.deps.mailer.last('cg@x.com')!.subject).toMatch(/опікун/);
    expect((await invite(p)).status).toBe(409);
    expect((await invite(p, 'patient@x.com')).status).toBe(422);
  });

  it('caregiver lists the pending link and accepts; accepted data becomes readable', async () => {
    const { p, cg } = await setup();
    const link = (await invite(p)).body;
    const list = await cg.agent.get('/api/v1/care/links');
    expect(list.body.items[0]).toMatchObject({ id: link.id, status: 'pending' });
    // not readable before acceptance
    expect((await cg.agent.get(`/api/v1/care/patients/${p.id}/adherence`)).status).toBe(403);
    const acc = await cg.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'accepted' });
    expect(acc.body).toMatchObject({ status: 'accepted', caregiverId: cg.id });
    const a = await cg.agent.get(`/api/v1/care/patients/${p.id}/adherence?days=7`);
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ D: 1, T: 1 });
    const i = await cg.agent.get(`/api/v1/care/patients/${p.id}/intake`);
    expect(i.body.items).toHaveLength(1);
    expect((await cg.agent.get('/api/v1/care/patients')).body.items[0].patientId).toBe(p.id);
  });

  it('accepting someone else\'s invitation -> 404; patient cannot accept; accepting twice -> 409', async () => {
    const { ctx, p, cg } = await setup();
    const other = await ctx.login('other-cg@x.com', { role: 'caregiver' });
    const link = (await invite(p)).body;
    expect((await other.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'accepted' })).status).toBe(404);
    expect((await p.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'accepted' })).status).toBe(409);
    expect((await cg.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'accepted' })).status).toBe(200);
    expect((await cg.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'accepted' })).status).toBe(409);
  });

  it('can_view_history=false blocks reads; revoking by the patient -> 403 afterwards', async () => {
    const { p, cg } = await setup();
    const link = (await invite(p, 'cg@x.com', { canViewHistory: false })).body;
    await cg.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'accepted' });
    expect((await cg.agent.get(`/api/v1/care/patients/${p.id}/intake`)).status).toBe(403);
    await p.agent.patch(`/api/v1/care/links/${link.id}`).send({ canViewHistory: true });
    expect((await cg.agent.get(`/api/v1/care/patients/${p.id}/intake`)).status).toBe(200);
    expect((await p.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'revoked' })).body.status).toBe('revoked');
    expect((await cg.agent.get(`/api/v1/care/patients/${p.id}/intake`)).status).toBe(403);
    expect((await cg.agent.get(`/api/v1/care/patients/${p.id}/adherence`)).status).toBe(403);
  });

  it('a caregiver cannot change permissions; revoked invitations can be re-issued', async () => {
    const { p, cg } = await setup();
    const link = (await invite(p)).body;
    await cg.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'accepted' });
    expect((await cg.agent.patch(`/api/v1/care/links/${link.id}`).send({ canViewHistory: false })).status).toBe(403);
    await p.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'revoked' });
    const again = await invite(p);
    expect(again.status).toBe(201);
    expect(again.body.status).toBe('pending');
  });

  it('caregiver cannot reach patient endpoints (prescriptions, health profile, intake, checks) — 403/404', async () => {
    const { p, cg } = await setup();
    const link = (await invite(p)).body;
    await cg.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'accepted' });
    for (const [m, url] of [
      ['get', '/api/v1/prescriptions'],
      ['get', '/api/v1/me/health-profile'],
      ['get', '/api/v1/intake/today'],
      ['get', '/api/v1/checks'],
      ['get', '/api/v1/adherence'],
    ] as const) {
      const r = await (cg.agent as any)[m](url);
      expect([403, 404], url).toContain(r.status);
    }
    const ev = (await p.agent.get('/api/v1/intake')).body.items[0];
    expect((await cg.agent.post(`/api/v1/intake/${ev.id}/take`).send({})).status).toBe(403);
    expect((await cg.agent.get(`/api/v1/care/patients/${cg.id}/intake`)).status).toBe(403);
  });

  it('TC-03: a patient cannot read another patient via care endpoints; admin is forbidden everywhere (BR-08)', async () => {
    const { ctx, p } = await setup();
    const b = await ctx.login('b@x.com');
    expect((await b.agent.get(`/api/v1/care/patients/${p.id}/intake`)).status).toBe(403);
    const ad = await ctx.login('ad@x.com', { role: 'admin' });
    for (const url of [`/api/v1/care/patients/${p.id}/intake`, `/api/v1/care/patients/${p.id}/adherence`, '/api/v1/care/patients', '/api/v1/care/links']) {
      expect((await ad.agent.get(url)).status, url).toBe(403);
    }
  });

  it('every caregiver read is audited; patient consent revoked -> 403 consent_required', async () => {
    const { ctx, p, cg } = await setup();
    const link = (await invite(p)).body;
    await cg.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'accepted' });
    await cg.agent.get(`/api/v1/care/patients/${p.id}/intake`);
    await cg.agent.get(`/api/v1/care/patients/${p.id}/adherence`);
    expect((ctx.deps.db.prepare("SELECT count(*) c FROM audit_log WHERE action LIKE 'care.read_%'").get() as any).c).toBe(2);
    await p.agent.delete('/api/v1/me/consents/health_data');
    const r = await cg.agent.get(`/api/v1/care/patients/${p.id}/intake`);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('consent_required');
  });

  it('invite to an unregistered address stays pending until that email registers as a caregiver', async () => {
    const { ctx, p } = await setup();
    const link = (await invite(p, 'newcomer@x.com')).body;
    expect(link.caregiverId).toBeNull();
    await request(ctx.app).post('/api/v1/auth/register').send({ email: 'newcomer@x.com', password: 'Str0ng-Password!', fullName: 'New', role: 'caregiver' });
    const row: any = ctx.deps.db.prepare("SELECT status, caregiver_id FROM care_links WHERE invite_email='newcomer@x.com'").get();
    expect(row.status).toBe('pending');
    expect(row.caregiver_id).toBeTruthy();
  });

  it('deleted patient disappears from the caregiver\'s list', async () => {
    const { p, cg } = await setup();
    const link = (await invite(p)).body;
    await cg.agent.patch(`/api/v1/care/links/${link.id}`).send({ status: 'accepted' });
    await p.agent.delete('/api/v1/me');
    expect((await cg.agent.get('/api/v1/care/patients')).body.items).toHaveLength(0);
    expect((await cg.agent.get(`/api/v1/care/patients/${p.id}/intake`)).status).toBe(403);
  });
});
