import { describe, expect, it } from 'vitest';
import { addChannel, createTestApp, makeEvent } from '../../../test/helpers.js';
import { Scheduler } from '../../jobs/scheduler.js';
import { migrate } from '../../db/migrate.js';
import { openDb } from '../../db/connection.js';

/** 08:00 Kyiv, window 60 min -> missed at 09:00. */
const T0 = '2027-01-15T06:00:00.000Z';
const at = (hhmmKyiv: string) => `2027-01-15T${String(Number(hhmmKyiv.slice(0, 2)) - 2).padStart(2, '0')}:${hhmmKyiv.slice(3)}:05.000Z`;

async function setup(o: { link?: boolean; channels?: boolean; grace?: number } = {}) {
  const ctx = createTestApp({}, { seed: true });
  ctx.deps.clock.set(at('05:00'));
  const p = await ctx.login('p@x.com');
  const cg = await ctx.login('cg@x.com', { role: 'caregiver' });
  let linkId = '';
  if (o.link !== false) {
    linkId = (await p.agent.post('/api/v1/care/links').send({ email: 'cg@x.com' })).body.id;
    await cg.agent.patch(`/api/v1/care/links/${linkId}`).send({ status: 'accepted' });
    ctx.deps.db.prepare('DELETE FROM inbox_notifications').run(); // each test starts with an empty feed
  }
  if (o.channels) {
    addChannel(ctx, p.id, 'email', { address: 'p@x.com' });
    addChannel(ctx, cg.id, 'email', { address: 'cg@x.com' });
    addChannel(ctx, cg.id, 'push');
  }
  const ev = makeEvent(ctx, p.id, { plannedAt: T0, grace: o.grace });
  const today = () => ctx.deps.db.prepare('UPDATE schedules SET effective_from=?').run(at('05:00')); // no back-filled doses of earlier days
  today();
  const sch = new Scheduler(ctx.deps);
  /** moves the clock, ticks, and re-issues tokens (they live 15 minutes) */
  const go = async (t: string) => {
    ctx.deps.clock.set(at(t));
    const report = await sch.tick();
    return { report, p: await ctx.login('p@x.com'), cg: await ctx.login('cg@x.com') };
  };
  const feed = async (who: any, q = '') => (await who.agent.get(`/api/v1/notifications${q}`)).body;
  const kinds = async (who: any, q = '') => (await feed(who, q)).items.map((i: any) => i.kind);
  return { today, ctx, p, cg, ev, linkId, go, feed, kinds, db: ctx.deps.db };
}

describe('patient: from "in an hour" to "missed"', () => {
  it('one hour before -> at the time -> last call -> missed; one item per step, one unread item per dose', async () => {
    const s = await setup();
    let r = await s.go('06:59');
    expect(await s.kinds(r.p)).toEqual([]);
    r = await s.go('07:00');
    expect(r.report.upcoming).toBe(1);
    const first = (await s.feed(r.p)).items[0];
    expect(first).toMatchObject({ kind: 'dose_upcoming', readAt: null, eventStatus: 'planned', data: { drug: 'Метформін Демо', plannedAt: T0, doseAmount: 1 } });
    r = await s.go('07:01');
    expect(r.report.upcoming).toBe(0); // never repeated
    r = await s.go('08:00');
    expect(await s.kinds(r.p)).toEqual(['dose_due', 'dose_upcoming']);
    expect(await s.kinds(r.p, '?unread=true')).toEqual(['dose_due']);
    r = await s.go('08:44');
    expect(r.report.lastCalls).toBe(0);
    r = await s.go('08:45');
    expect(r.report.lastCalls).toBe(1);
    r = await s.go('09:00');
    expect(r.report.missed).toBe(1);
    expect(await s.kinds(r.p)).toEqual(['dose_missed', 'dose_last_call', 'dose_due', 'dose_upcoming']);
    expect((await s.feed(r.p)).unread).toBe(1); // only the latest step needs attention
  });

  it('a dose added minutes before its time gets no "in an hour" item', async () => {
    const s = await setup();
    expect((await s.go('07:52')).report.upcoming).toBe(0);
  });

  it('works without any external channel, and with one the letter is sent too', async () => {
    const s = await setup({ channels: true });
    await s.go('07:00');
    expect(s.ctx.deps.mailer.last('p@x.com')!.subject).toMatch(/незабаром/);
    await s.go('08:00');
    expect(s.ctx.deps.mailer.last('p@x.com')!.subject).toMatch(/час прийняти/);
    await s.go('08:45');
    expect(s.ctx.deps.mailer.last('p@x.com')!.text).toMatch(/до 09:00/);
  });

  it('taking the dose early settles its reminders: nothing follows', async () => {
    const s = await setup();
    let r = await s.go('07:00');
    expect((await r.p.agent.post(`/api/v1/intake/${s.ev.eventId}/take`).send({})).status).toBe(200);
    expect((await s.feed(r.p)).unread).toBe(0);
    for (const t of ['08:00', '08:45', '09:00']) r = await s.go(t);
    expect(await s.kinds(r.p)).toEqual(['dose_upcoming']);
  });

  it('snoozing for 60 min is honoured: no false "missed" before the repeated reminder', async () => {
    const s = await setup();
    let r = await s.go('08:10');
    await r.p.agent.post(`/api/v1/intake/${s.ev.eventId}/snooze`).send({ minutes: 60 });
    r = await s.go('09:01');
    expect(r.report.missed).toBe(0);
    r = await s.go('09:11');
    expect(r.report.renotified).toBe(1);
    expect((await s.feed(r.p)).items[0]).toMatchObject({ kind: 'dose_due', data: { repeated: true } });
    r = await s.go('09:39');
    expect(r.report.missed).toBe(0);
    r = await s.go('09:41');
    expect(r.report.missed).toBe(1);
    expect(await s.kinds(r.cg)).toEqual(['care_missed']);
  });

  it('endless snoozing cannot postpone "missed" for more than two hours beyond the window', async () => {
    const s = await setup();
    for (const t of ['08:00', '09:01', '10:02']) {
      const r = await s.go(t);
      expect((await r.p.agent.post(`/api/v1/intake/${s.ev.eventId}/snooze`).send({ minutes: 60 })).status).toBe(200);
    }
    expect((await s.go('10:59')).report.missed).toBe(0);
    expect((await s.go('11:01')).report.missed).toBe(1);
  });

  it('consent revoked (BR-09): no new items and the old ones are hidden', async () => {
    const s = await setup();
    const r = await s.go('07:00');
    await r.p.agent.delete('/api/v1/me/consents/health_data');
    const r2 = await s.go('08:00');
    expect(await s.kinds(r2.p)).toEqual([]);
    expect(s.db.prepare("SELECT count(*) c FROM inbox_notifications WHERE kind='dose_due'").get()).toEqual({ c: 0 });
  });

  it('a course past its end date is mentioned once, without advice', async () => {
    const s = await setup();
    s.db.prepare("UPDATE prescriptions SET end_date='2027-01-14' WHERE id=?").run(s.ev.prescriptionId);
    await s.go('05:30');
    const r = await s.go('05:31');
    expect(await s.kinds(r.p)).toEqual(['course_ended']);
  });
});

describe('caregiver', () => {
  it('taken: the caregiver sees who, what and when; push goes out, email does not', async () => {
    const s = await setup({ channels: true });
    let r = await s.go('08:05');
    await r.p.agent.post(`/api/v1/intake/${s.ev.eventId}/take`).send({});
    r = await s.go('08:06');
    const f = await s.feed(r.cg);
    expect(f).toMatchObject({ unread: 1, total: 1 });
    expect(f.items[0]).toMatchObject({ kind: 'care_taken', patient: { name: 'p', canOpen: true }, data: { drug: 'Метформін Демо', plannedAt: T0, takenAt: at('08:05'), late: false } });
    expect(s.ctx.deps.push.sent.map((x: any) => x.payload.kind)).toEqual(['taken']);
    expect(s.ctx.deps.push.sent[0]!.payload.url).toBe('/notifications');
    expect(s.ctx.deps.mailer.outbox.filter((m: any) => m.to === 'cg@x.com' && /прийнято/.test(m.subject))).toHaveLength(0);
  });

  it('forgot: missed goes to the feed and to the channels; taken later -> a second item marked late', async () => {
    const s = await setup({ channels: true });
    await s.go('08:00');
    let r = await s.go('09:00');
    expect(await s.kinds(r.cg)).toEqual(['care_missed']);
    expect(s.ctx.deps.mailer.last('cg@x.com')!.subject).toMatch(/пропущений/);
    r = await s.go('09:20');
    await r.p.agent.post(`/api/v1/intake/${s.ev.eventId}/take`).send({});
    const f = await s.feed(r.cg);
    expect(f.items[0]).toMatchObject({ kind: 'care_taken', data: { late: true } });
    expect((await s.feed(r.p)).unread).toBe(0);
  });

  it('skipped on purpose differs from forgotten; a snooze is not reported', async () => {
    const s = await setup();
    const r = await s.go('08:00');
    await r.p.agent.post(`/api/v1/intake/${s.ev.eventId}/snooze`).send({ minutes: 10 });
    expect(await s.kinds(r.cg)).toEqual([]);
    await r.p.agent.post(`/api/v1/intake/${s.ev.eventId}/skip`).send({ note: 'secret reason' });
    const f = await s.feed(r.cg);
    expect(f.items.map((i: any) => i.kind)).toEqual(['care_skipped']);
    expect(JSON.stringify(f)).not.toContain('secret reason');
  });

  it('permissions are separate: missed only / taken only', async () => {
    const s = await setup();
    await s.p.agent.patch(`/api/v1/care/links/${s.linkId}`).send({ receiveIntakeAlerts: false });
    let r = await s.go('08:00');
    await r.p.agent.post(`/api/v1/intake/${s.ev.eventId}/take`).send({});
    expect(await s.kinds(r.cg)).toEqual([]);
    const other = makeEvent(s.ctx, s.p.id, { plannedAt: '2027-01-15T06:30:00.000Z', drugId: 4 });
    s.db.prepare("UPDATE schedules SET time_of_day='08:30' WHERE id=?").run(other.scheduleId);
    s.today();
    r = await s.go('09:31');
    expect(await s.kinds(r.cg)).toEqual(['care_missed']);
    await r.p.agent.patch(`/api/v1/care/links/${s.linkId}`).send({ receiveMissedAlerts: false });
    expect(await s.kinds(r.cg)).toEqual([]); // applied to what was already received, too
  });

  it('revoked access: earlier medical items disappear, only the fact of revocation stays; a queued push is not sent', async () => {
    const s = await setup({ channels: true });
    const r = await s.go('08:05');
    await r.p.agent.post(`/api/v1/intake/${s.ev.eventId}/take`).send({});
    await r.p.agent.patch(`/api/v1/care/links/${s.linkId}`).send({ status: 'revoked' });
    const r2 = await s.go('08:06');
    expect(await s.kinds(r2.cg)).toEqual(['care_revoked']);
    expect(s.ctx.deps.push.sent).toHaveLength(0);
  });

  it('a paused course: the caregiver is told, and an open dose raises no alarm', async () => {
    const s = await setup();
    let r = await s.go('08:00');
    await r.p.agent.patch(`/api/v1/prescriptions/${s.ev.prescriptionId}`).send({ status: 'paused' });
    r = await s.go('09:01');
    const f = await s.feed(r.cg);
    expect(f.items.map((i: any) => [i.kind, i.data.status])).toEqual([['care_course', 'paused']]);
  });

  it('server was off overnight: the feed is filled, but no late letters are sent', async () => {
    const s = await setup({ channels: true });
    const r = await s.go('19:00');
    expect(await s.kinds(r.cg)).toEqual(['care_missed']);
    expect(s.ctx.deps.mailer.outbox.filter((m: any) => m.to === 'cg@x.com' && /пропущений/.test(m.subject))).toHaveLength(0);
  });
});

describe('caregiver link events', () => {
  it('invite -> accept -> leave are reported to the other side; a repeated invite appears again', async () => {
    const s = await setup({ link: false });
    const id = (await s.p.agent.post('/api/v1/care/links').send({ email: 'cg@x.com' })).body.id;
    expect((await s.feed(s.cg)).items[0]).toMatchObject({ kind: 'care_invite', linkStatus: 'pending', patient: { name: 'p', canOpen: false } });
    await s.cg.agent.patch(`/api/v1/care/links/${id}`).send({ status: 'accepted' });
    expect((await s.feed(s.cg)).unread).toBe(0);
    await s.cg.agent.patch(`/api/v1/care/links/${id}`).send({ status: 'revoked' });
    expect(await s.kinds(s.p)).toEqual(['link_left', 'link_accepted']);
    await s.p.agent.post('/api/v1/care/links').send({ email: 'cg@x.com' });
    expect((await s.feed(s.cg)).unread).toBe(1);
    await s.cg.agent.patch(`/api/v1/care/links/${id}`).send({ status: 'revoked' });
    expect((await s.kinds(s.p))[0]).toBe('link_declined');
  });

  it('an invitation sent before registration is waiting in the feed', async () => {
    const s = await setup({ link: false });
    await s.p.agent.post('/api/v1/care/links').send({ email: 'later@x.com' });
    const later = await s.ctx.login('later@x.com', { role: 'caregiver' });
    expect(await s.kinds(later)).toEqual(['care_invite']);
  });
});

describe('feed API', () => {
  it('read one, read all, foreign item -> 404, admin -> 403', async () => {
    const s = await setup();
    const r = await s.go('07:00');
    const id = (await s.feed(r.p)).items[0].id;
    expect((await r.cg.agent.post(`/api/v1/notifications/${id}/read`)).status).toBe(404);
    expect((await r.p.agent.post(`/api/v1/notifications/${id}/read`)).status).toBe(204);
    expect((await s.feed(r.p)).unread).toBe(0);
    const r2 = await s.go('08:00');
    expect((await r2.p.agent.post('/api/v1/notifications/read-all')).body).toEqual({ updated: 1 });
    const adm = await s.ctx.login('adm@x.com', { role: 'admin' });
    expect((await adm.agent.get('/api/v1/notifications')).status).toBe(403);
  });
});

describe('migration 0003', () => {
  it('keeps queued notifications and does not widen what existing caregivers may see', () => {
    const db = openDb(':memory:');
    migrate(db);
    // roll the schema back to 0002, as in a database created before this change
    db.exec(`DROP TABLE inbox_notifications; ALTER TABLE care_links DROP COLUMN receive_intake_alerts; DELETE FROM schema_migrations WHERE name LIKE '0003%';`);
    const now = '2027-01-01T00:00:00Z';
    for (const [id, role] of [['p', 'patient'], ['c', 'caregiver']]) db.prepare("INSERT INTO users(id,email,password_hash,full_name,role,created_at) VALUES (?,?,'x','n',?,?)").run(id, `${id}@x.com`, role, now);
    db.prepare("INSERT INTO care_links(id,patient_id,invite_email,can_view_history,created_at) VALUES ('open','p','a@x.com',1,?),('closed','p','b@x.com',0,?)").run(now, now);
    db.exec(`INSERT INTO drugs(id,trade_name,updated_at) VALUES (1,'D','${now}'); INSERT INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,start_date,created_at) VALUES ('r','p',1,1,'t','2027-01-01','${now}');
      INSERT INTO schedules(id,prescription_id,time_of_day,tz) VALUES ('s','r','08:00','UTC'); INSERT INTO intake_events(id,schedule_id,patient_id,planned_at) VALUES ('e','s','p','${now}');
      INSERT INTO notification_channels(id,user_id,type,address,created_at) VALUES ('ch','p','email','a','${now}');
      INSERT INTO notifications(id,event_id,channel_id,recipient_user_id,kind,created_at) VALUES ('n','e','ch','p','reminder','${now}');`);
    expect(migrate(db).applied).toEqual(['0003_notification_flow.sql']);
    expect(db.prepare('SELECT id, kind, status FROM notifications').all()).toEqual([{ id: 'n', kind: 'reminder', status: 'queued' }]);
    expect(db.prepare('SELECT id, receive_intake_alerts a FROM care_links ORDER BY id').all()).toEqual([{ id: 'closed', a: 0 }, { id: 'open', a: 1 }]);
  });
});
