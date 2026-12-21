import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp } from '../../../test/helpers.js';
import { purgeDeletedUsers } from './service.js';

describe('users, consents, deletion (FR-05..09, BR-09)', () => {
  it('PATCH /me validates IANA timezone and emits tz-changed', async () => {
    const ctx = createTestApp();
    const { agent, id } = await ctx.login('u@x.com');
    const events: any[] = [];
    ctx.deps.events.on('tz-changed', (e) => events.push(e));
    expect((await agent.patch('/api/v1/me').send({ timezone: 'Mars/Base' })).status).toBe(422);
    const ok = await agent.patch('/api/v1/me').send({ timezone: 'America/New_York' });
    expect(ok.status).toBe(200);
    expect(ok.body.timezone).toBe('America/New_York');
    expect(events).toEqual([{ userId: id, tz: 'America/New_York' }]);
  });

  it('health profile needs consent (403 consent_required) and passes after granting', async () => {
    const ctx = createTestApp();
    const { agent } = await ctx.login('u@x.com', { consent: false });
    const denied = await agent.put('/api/v1/me/health-profile').send({ conditions: ['E11'], allergies: [] });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('consent_required');
    expect((await agent.post('/api/v1/me/consents').send({ type: 'health_data', version: '1' })).status).toBe(200);
    const ok = await agent.put('/api/v1/me/health-profile').send({ conditions: ['E11.9'], allergies: ['пеніцилін'] });
    expect(ok.status).toBe(200);
    expect(ok.body.conditions).toEqual(['E11.9']);
    expect((await agent.get('/api/v1/me/health-profile')).body.allergies).toEqual(['пеніцилін']);
  });

  it('rejects unknown ICD-10 codes (ZZ9) and too-short ones', async () => {
    const ctx = createTestApp();
    const { agent } = await ctx.login('u@x.com');
    expect((await agent.put('/api/v1/me/health-profile').send({ conditions: ['ZZ9'], allergies: [] })).status).toBe(422);
    expect((await agent.put('/api/v1/me/health-profile').send({ conditions: ['N1'], allergies: [] })).status).toBe(422);
    expect((await agent.put('/api/v1/me/health-profile').send({ conditions: ['N18.3', 'I10'], allergies: [] })).status).toBe(200);
  });

  it('revoking consent blocks health data again and writes audit', async () => {
    const ctx = createTestApp();
    const { agent, id } = await ctx.login('u@x.com');
    expect((await agent.delete('/api/v1/me/consents/health_data')).status).toBe(204);
    const row: any = ctx.deps.db.prepare("SELECT revoked_at FROM consents WHERE user_id=? AND type='health_data'").get(id);
    expect(row.revoked_at).toBeTruthy();
    expect((await agent.get('/api/v1/me/health-profile')).status).toBe(403);
    const a: any = ctx.deps.db.prepare("SELECT 1 x FROM audit_log WHERE user_id=? AND action='consent.revoke'").get(id);
    expect(a).toBeTruthy();
    expect((await agent.delete('/api/v1/me/consents/health_data')).status).toBe(404);
  });

  it('DELETE /me: login impossible, purge after 31 days removes all child rows, others untouched', async () => {
    const ctx = createTestApp({}, { seed: true });
    const a = await ctx.login('victim@x.com');
    const other = await ctx.login('other@x.com');
    const { db, clock } = ctx.deps;
    const now = clock.now().toISOString();
    db.prepare("INSERT INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,start_date,created_at) VALUES ('p1',?,1,1,'tab','2027-01-01',?)").run(a.id, now);
    db.prepare("INSERT INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,start_date,created_at) VALUES ('p2',?,1,1,'tab','2027-01-01',?)").run(other.id, now);
    db.prepare("INSERT INTO schedules(id,prescription_id,time_of_day,tz) VALUES ('s1','p1','08:00','Europe/Kyiv')").run();
    db.prepare("INSERT INTO intake_events(id,schedule_id,patient_id,planned_at) VALUES ('e1','s1',?,?)").run(a.id, now);
    db.prepare("INSERT INTO compatibility_checks(id,patient_id,trigger,max_severity,input_hash,data_version,created_at) VALUES ('c1',?,'manual','none','h','v',?)").run(a.id, now);

    expect((await a.agent.delete('/api/v1/me')).status).toBe(204);
    expect((await a.agent.get('/api/v1/me')).status).toBe(401);
    expect((await request(ctx.app).post('/api/v1/auth/login').send({ email: 'victim@x.com', password: 'Password-12345' })).status).toBe(401);
    expect(purgeDeletedUsers(db, clock.now())).toBe(0);
    clock.advance(31 * 86_400_000);
    expect(purgeDeletedUsers(db, clock.now())).toBe(1);
    for (const t of ['prescriptions', 'schedules', 'intake_events', 'compatibility_checks', 'consents', 'patient_profiles']) {
      const col = t === 'schedules' ? 'prescription_id' : t === 'consents' || t === 'patient_profiles' ? 'user_id' : t === 'intake_events' || t === 'compatibility_checks' || t === 'prescriptions' ? 'patient_id' : '';
      const n: any = db.prepare(`SELECT count(*) c FROM ${t} WHERE ${col} IN (?, 'p1')`).get(a.id);
      expect(n.c, t).toBe(0);
    }
    expect((db.prepare("SELECT count(*) c FROM prescriptions WHERE id='p2'").get() as any).c).toBe(1);
    expect((db.prepare('SELECT count(*) c FROM users WHERE id=?').get(other.id) as any).c).toBe(1);
  });
});
