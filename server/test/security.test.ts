/**
 * Task 23 — authorization matrix: every route of the REST catalog × {anonymous, patient A (owner), patient B,
 * patient without consent, caregiver accepted / pending / revoked, admin, deleted user}.
 * A snapshot of one populated database is deserialised for each (route, actor) pair so destructive calls
 * (DELETE /me, revoke…) never influence the next case.
 */
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp, type TestCtx } from './helpers.js';
import { signAccessToken } from '../src/core/auth.js';

type Actor = 'anon' | 'A' | 'B' | 'noConsent' | 'cgAcc' | 'cgPen' | 'cgRev' | 'admin' | 'deleted';
const ACTORS: Actor[] = ['anon', 'A', 'B', 'noConsent', 'cgAcc', 'cgPen', 'cgRev', 'admin', 'deleted'];
const ROLE: Record<Actor, 'patient' | 'caregiver' | 'admin' | null> = {
  anon: null, A: 'patient', B: 'patient', noConsent: 'patient', cgAcc: 'caregiver', cgPen: 'caregiver', cgRev: 'caregiver', admin: 'admin', deleted: 'patient',
};

type World = { snapshot: Buffer; ids: Record<string, string>; users: Record<Actor, { id: string; email: string } | null> };

async function buildWorld(): Promise<World> {
  const ctx = createTestApp({}, { seed: true });
  const { db, clock } = ctx.deps;
  const A = await ctx.login('a@x.com');
  const B = await ctx.login('b@x.com');
  const noConsent = await ctx.login('noc@x.com', { consent: false });
  const cgAcc = await ctx.login('cg-acc@x.com', { role: 'caregiver' });
  const cgPen = await ctx.login('cg-pen@x.com', { role: 'caregiver' });
  const cgRev = await ctx.login('cg-rev@x.com', { role: 'caregiver' });
  const admin = await ctx.login('adm@x.com', { role: 'admin' });
  const deleted = await ctx.login('del@x.com');

  const rxBody = (drugId: number, ack: string[] = []) => ({
    drugId, doseAmount: 1, doseUnit: 'таб.', startDate: '2027-01-01',
    schedules: [{ timeOfDay: '08:00', tz: 'Europe/Kyiv', graceMinutes: 60 }], acknowledgedFindingIds: ack,
  });
  const rx1 = (await A.agent.post('/api/v1/prescriptions').send(rxBody(1))).body.prescription.id as string;
  const prev = await A.agent.post('/api/v1/prescriptions/preview-check').send({ drugId: 2 });
  await A.agent.post('/api/v1/prescriptions').send(rxBody(2, prev.body.findings.map((f: any) => f.fingerprint)));
  const check = (await A.agent.post('/api/v1/checks').send({})).body;
  const event = db.prepare("SELECT id FROM intake_events WHERE patient_id=? ORDER BY planned_at LIMIT 1").get(A.id) as any;
  db.prepare("UPDATE intake_events SET status='notified' WHERE id=?").run(event.id);
  const channel = (await A.agent.post('/api/v1/channels').send({ type: 'email', address: 'a-extra@x.com' })).body.id as string;
  const link = (e: string, status: string, cg: string | null) => {
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO care_links(id,patient_id,caregiver_id,invite_email,status,created_at) VALUES (?,?,?,?,?,?)").run(id, A.id, cg, e, status, clock.now().toISOString());
    return id;
  };
  const lAcc = link('cg-acc@x.com', 'accepted', cgAcc.id);
  link('cg-pen@x.com', 'pending', cgPen.id);
  link('cg-rev@x.com', 'revoked', cgRev.id);
  const inbox = crypto.randomUUID();
  db.prepare("INSERT INTO inbox_notifications(id,user_id,kind,patient_id,event_id,dedupe_key,created_at) VALUES (?,?,'dose_due',?,?,'k1',?)").run(inbox, A.id, A.id, event.id, clock.now().toISOString());
  db.prepare("UPDATE users SET deleted_at=? WHERE id=?").run(clock.now().toISOString(), deleted.id);

  return {
    snapshot: db.serialize(),
    ids: { rx: rx1, check: check.checkId, finding: check.findings[0].id, event: event.id, inbox, channel, link: lAcc, patient: A.id },
    users: {
      anon: null, A: { id: A.id, email: 'a@x.com' }, B: { id: B.id, email: 'b@x.com' }, noConsent: { id: noConsent.id, email: 'noc@x.com' },
      cgAcc: { id: cgAcc.id, email: 'cg-acc@x.com' }, cgPen: { id: cgPen.id, email: 'cg-pen@x.com' }, cgRev: { id: cgRev.id, email: 'cg-rev@x.com' },
      admin: { id: admin.id, email: 'adm@x.com' }, deleted: { id: deleted.id, email: 'del@x.com' },
    },
  };
}

function worldApp(w: World): TestCtx {
  const db = new Database(w.snapshot);
  db.pragma('foreign_keys = ON');
  return createTestApp({ db: db as any });
}

type Exp = 'ok' | number;
type Route = {
  m: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  /** who may call it */
  roles: ('patient' | 'caregiver' | 'admin')[];
  consent?: boolean; // patients need health_data consent
  owner?: boolean; // path id belongs to patient A (IDOR → 404 for other users)
  body?: Record<string, unknown>;
  query?: string[];
  get200?: boolean; // owner A gets 200
  override?: Partial<Record<Actor, Exp>>;
};
const ALL: ('patient' | 'caregiver' | 'admin')[] = ['patient', 'caregiver', 'admin'];
const PC: ('patient' | 'caregiver' | 'admin')[] = ['patient', 'caregiver'];
const P: ('patient' | 'caregiver' | 'admin')[] = ['patient'];
const CG: ('patient' | 'caregiver' | 'admin')[] = ['caregiver'];
const AD: ('patient' | 'caregiver' | 'admin')[] = ['admin'];

const SCHED = { schedules: [{ timeOfDay: '09:00', tz: 'Europe/Kyiv', graceMinutes: 60 }] };
const ROUTES: Route[] = [
  { m: 'get', path: '/me', roles: ALL, get200: true },
  { m: 'patch', path: '/me', roles: ALL, body: { fullName: 'New Name' } },
  { m: 'delete', path: '/me', roles: ALL },
  { m: 'get', path: '/me/consents', roles: ALL, get200: true },
  { m: 'post', path: '/me/consents', roles: ALL, body: { type: 'terms', version: '1' } },
  { m: 'delete', path: '/me/consents/terms', roles: ALL },
  { m: 'get', path: '/me/health-profile', roles: P, consent: true, get200: true },
  { m: 'put', path: '/me/health-profile', roles: P, consent: true, body: { conditions: ['I10'], allergies: [] } },
  { m: 'get', path: '/drugs', roles: ALL, query: ['q'], get200: true },
  { m: 'get', path: '/drugs/2', roles: ALL, get200: true },
  { m: 'get', path: '/drugs/2/label', roles: ALL, get200: true },
  { m: 'get', path: '/conditions', roles: ALL, query: ['q'], get200: true },
  { m: 'get', path: '/prescriptions', roles: P, consent: true, query: ['status'], get200: true },
  { m: 'post', path: '/prescriptions/preview-check', roles: P, consent: true, body: { drugId: 6 } },
  { m: 'post', path: '/prescriptions', roles: P, consent: true, body: { drugId: 7, doseAmount: 1, doseUnit: 'таб.', startDate: '2027-01-01', schedules: [] } },
  { m: 'get', path: '/prescriptions/{rx}', roles: P, consent: true, owner: true, get200: true },
  { m: 'patch', path: '/prescriptions/{rx}', roles: P, consent: true, owner: true, body: { withFood: true } },
  { m: 'delete', path: '/prescriptions/{rx}', roles: P, consent: true, owner: true },
  { m: 'get', path: '/prescriptions/{rx}/schedules', roles: P, consent: true, owner: true, get200: true },
  { m: 'put', path: '/prescriptions/{rx}/schedules', roles: P, consent: true, owner: true, body: SCHED },
  { m: 'post', path: '/checks', roles: P, consent: true, body: {} },
  { m: 'get', path: '/checks', roles: P, consent: true, get200: true },
  { m: 'get', path: '/checks/{check}', roles: P, consent: true, owner: true, get200: true },
  { m: 'post', path: '/findings/{finding}/acknowledge', roles: P, consent: true, owner: true },
  { m: 'get', path: '/intake/today', roles: P, consent: true, get200: true },
  { m: 'get', path: '/intake', roles: P, consent: true, query: ['from', 'to', 'drugId'], get200: true },
  { m: 'post', path: '/intake/{event}/take', roles: P, consent: true, owner: true, body: {} },
  { m: 'post', path: '/intake/{event}/snooze', roles: P, consent: true, owner: true, body: { minutes: 10 } },
  { m: 'post', path: '/intake/{event}/skip', roles: P, consent: true, owner: true, body: { note: 'x' } },
  { m: 'get', path: '/adherence', roles: P, consent: true, query: ['days', 'drugId'], get200: true },
  { m: 'get', path: '/channels', roles: PC, get200: true },
  { m: 'post', path: '/channels', roles: PC, body: { type: 'email', address: 'new@x.com' } },
  { m: 'patch', path: '/channels/{channel}', roles: PC, owner: true, body: { enabled: false } },
  { m: 'delete', path: '/channels/{channel}', roles: PC, owner: true },
  { m: 'post', path: '/channels/push/subscribe', roles: PC, body: { endpoint: 'https://push.example/x', keys: { p256dh: 'a', auth: 'b' } } },
  { m: 'get', path: '/channels/push/public-key', roles: PC, get200: true },
  { m: 'post', path: '/channels/telegram/link-code', roles: PC },
  { m: 'get', path: '/notifications', roles: PC, query: ['unread'], get200: true },
  { m: 'post', path: '/notifications/{inbox}/read', roles: PC, owner: true },
  { m: 'post', path: '/notifications/read-all', roles: PC },
  { m: 'get', path: '/care/links', roles: PC, get200: true },
  { m: 'post', path: '/care/links', roles: P, body: { email: 'someone@x.com' } },
  {
    m: 'patch', path: '/care/links/{link}', roles: PC, owner: true, body: { canViewHistory: false },
    // caregivers: only the one whose link it is may touch it (and then may not edit permissions → 403 is fine too)
    override: { cgAcc: 403, cgPen: 404, cgRev: 404 }, // cgAcc owns the link but only the patient may change permissions
  },
  { m: 'get', path: '/care/patients', roles: CG, get200: false },
  { m: 'get', path: '/care/patients/{patient}/adherence', roles: CG, query: ['days'], override: { cgPen: 403, cgRev: 403 } },
  { m: 'get', path: '/care/patients/{patient}/intake', roles: CG, query: ['from', 'to'], override: { cgPen: 403, cgRev: 403 } },
  { m: 'get', path: '/reports/adherence.pdf', roles: PC, consent: true, query: ['from', 'to'], get200: true },
  { m: 'get', path: '/reports/course.pdf', roles: PC, consent: true, get200: true },
  { m: 'get', path: '/reports/intake.csv', roles: PC, consent: true, query: ['from', 'to'], get200: true },
  { m: 'post', path: '/admin/sync/rxnorm-map', roles: AD, body: {} },
  { m: 'get', path: '/admin/sync-runs', roles: AD, get200: true },
  { m: 'get', path: '/admin/drug-mapping', roles: AD, get200: true },
  { m: 'put', path: '/admin/drug-mapping', roles: AD, body: { drugId: 31, substances: ['warfarin'] } },
  { m: 'get', path: '/admin/rules', roles: AD, get200: true },
  { m: 'post', path: '/admin/rules', roles: AD, body: { kind: 'interaction', substanceA: 'warfarin', substanceB: 'digoxin', severity: 'minor' } },
  { m: 'delete', path: '/admin/rules/i-9999', roles: AD, override: { admin: 404 } },
];

function expected(r: Route, actor: Actor): Exp {
  if (r.override?.[actor] !== undefined) return r.override[actor]!;
  const role = ROLE[actor];
  if (actor === 'anon' || actor === 'deleted') return 401;
  if (!r.roles.includes(role!)) return 403;
  if (role === 'patient' && r.consent && actor === 'noConsent') return 403;
  if (r.owner && actor !== 'A') return 404;
  return 'ok';
}

const fill = (p: string, ids: Record<string, string>) => p.replace(/\{(\w+)\}/g, (_m, k) => ids[k] ?? k);

describe('authorization matrix (Task 23, TC-03, Review Focus #4)', () => {
  let world: World;
  const getWorld = async () => (world ??= await buildWorld());

  for (const r of ROUTES) {
    it(`${r.m.toUpperCase()} ${r.path}`, async () => {
      const w = await getWorld();
      const failures: string[] = [];
      for (const actor of ACTORS) {
        const ctx = worldApp(w);
        const u = w.users[actor];
        let token: string | undefined;
        if (u) token = signAccessToken({ id: u.id, role: ROLE[actor]! }, ctx.deps.config, ctx.deps.clock.now());
        const url = `/api/v1${fill(r.path, w.ids)}`;
        let req = (request(ctx.app) as any)[r.m](url);
        if (token) req = req.set('Authorization', `Bearer ${token}`);
        if (r.body) req = req.send(r.body);
        const res = await req;
        const want = expected(r, actor);
        const got = res.status;
        const ok = want === 'ok' ? ![401, 403].includes(got) && got < 500 && (r.owner ? got !== 404 : true) : got === want;
        if (!ok) failures.push(`${actor}: expected ${want}, got ${got} ${JSON.stringify(res.body).slice(0, 120)}`);
        const canonical: Actor = r.roles.includes('admin') && r.roles.length === 1 ? 'admin' : r.roles.length === 1 && r.roles[0] === 'caregiver' ? 'cgAcc' : 'A';
        if (actor === canonical && r.get200 && r.m === 'get' && got !== 200) failures.push(`${actor} GET expected 200, got ${got}`);
        expect(JSON.stringify(res.body ?? '') + String(res.text ?? '').slice(0, 20000)).not.toMatch(/password_hash|token_hash|\$2[aby]\$/);
      }
      expect(failures, failures.join('\n')).toEqual([]);
    });
  }

  it('the matrix covers every route of the REST catalog (except public auth/ops routes)', async () => {
    const doc = (await request((await getWorld(), worldApp(world)).app).get('/api/docs.json')).body;
    const norm = (p: string) => p.replace(/\{\w+\}/g, '{p}').replace(/\/(\d+|terms|rxnorm-map|i-9999)(?=\/|$)/g, '/{p}');
    const covered = new Set(ROUTES.map((r) => `${r.m} ${norm(r.path)}`));
    const PUBLIC = /^(post \/auth\/|get \/health|get \/metrics|get \/dev\/|post \/channels\/verify-email|post \/telegram\/webhook)/;
    const missing: string[] = [];
    for (const [path, item] of Object.entries<any>(doc.paths)) {
      for (const m of Object.keys(item)) {
        const key = `${m} ${norm(path)}`;
        if (PUBLIC.test(key)) continue;
        if (!covered.has(key)) missing.push(key);
      }
    }
    // /drugs/{id}, /me/consents/{type}, /admin/sync/{source}, /admin/rules/{id} are covered with concrete ids above
    expect(missing).toEqual([]);
  });
});

describe('action-token and Telegram edges (anonymous callers)', () => {
  it('an intake action without any token is 401; a garbage token is 401', async () => {
    const w = await buildWorld();
    const ctx = worldApp(w);
    expect((await request(ctx.app).post(`/api/v1/intake/${w.ids.event}/take`).send({})).status).toBe(401);
    expect((await request(ctx.app).post(`/api/v1/intake/${w.ids.event}/take`).set('Authorization', 'Bearer abc.def.ghi').send({})).status).toBe(401);
  });
  it('telegram webhook with the wrong secret is 404 even when Telegram mode is off', async () => {
    const ctx = createTestApp();
    expect((await request(ctx.app).post('/api/v1/telegram/webhook/anything').send({ update_id: 1 })).status).toBe(404);
  });
});

const SQLI = ["' OR 1=1 --", '"; DROP TABLE users; --', "1; SELECT sqlite_version()", "%' UNION SELECT password_hash FROM users --", "\\' OR ''='", '\u0000', '${7*7}', '{{7*7}}'];

describe('hostile input never produces a 500 and never leaks secrets (Task 23)', () => {
  it('SQL-injection strings in every query and body field', async () => {
    const w = await buildWorld();
    const seen: string[] = [];
    for (const r of ROUTES) {
      if (r.m === 'delete' && r.path === '/me') continue; // would delete the attacker's own account for the rest of the loop
      for (const payload of SQLI) {
        const ctx = worldApp(w);
        const a = w.users[r.roles.includes('admin') ? 'admin' : r.roles.includes('caregiver') && r.roles.length === 1 ? 'cgAcc' : 'A']!;
        const role = r.roles.includes('admin') ? 'admin' : r.roles.length === 1 && r.roles[0] === 'caregiver' ? 'caregiver' : 'patient';
        const token = signAccessToken({ id: a.id, role }, ctx.deps.config, ctx.deps.clock.now());
        const bases = fill(r.path, w.ids);
        const attempts: { url: string; body?: unknown }[] = [];
        // payload as a path id
        attempts.push({ url: `/api/v1${r.path.replace(/\{\w+\}/g, encodeURIComponent(payload))}`, body: r.body });
        // payload in each query field
        for (const q of r.query ?? []) attempts.push({ url: `/api/v1${bases}?${q}=${encodeURIComponent(payload)}`, body: r.body });
        // payload in each string body field
        for (const [k, v] of Object.entries(r.body ?? {})) if (typeof v === 'string') attempts.push({ url: `/api/v1${bases}`, body: { ...r.body, [k]: payload } });
        for (const at of attempts) {
          let req = (request(ctx.app) as any)[r.m](at.url).set('Authorization', `Bearer ${token}`);
          if (at.body !== undefined) req = req.send(at.body);
          const res = await req;
          if (res.status >= 500) seen.push(`${r.m} ${at.url.slice(0, 80)} -> ${res.status}`);
          // the payload itself may be reflected back (e.g. as a stored name); only OTHER occurrences would be a leak
          const echoed = String(res.text ?? '') + JSON.stringify(res.body ?? '');
          const scrubbed = echoed.split(payload).join('').split(JSON.stringify(payload).slice(1, -1)).join('').split(encodeURIComponent(payload)).join('');
          expect(scrubbed).not.toMatch(/password_hash|token_hash|\$2[aby]\$/);
        }
        // schema intact after every attack
        expect((ctx.deps.db.prepare('SELECT count(*) c FROM users').get() as any).c).toBeGreaterThan(0);
      }
    }
    expect(seen).toEqual([]);
  }, 120_000);

  it('auth endpoints survive hostile credentials', async () => {
    const ctx = createTestApp();
    for (const p of SQLI) {
      for (const [url, body] of [
        ['/api/v1/auth/login', { email: p, password: p }],
        ['/api/v1/auth/register', { email: p, password: p, fullName: p }],
        ['/api/v1/auth/forgot-password', { email: p }],
        ['/api/v1/auth/reset-password', { token: p, password: p }],
        ['/api/v1/auth/verify-email', { token: p }],
      ] as const) {
        const res = await request(ctx.app).post(url).send(body);
        expect(res.status, `${url} ${p}`).toBeLessThan(500);
      }
    }
  });
});
