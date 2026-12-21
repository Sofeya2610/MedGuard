import request from 'supertest';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Express } from 'express';
import { loadConfig, type Config } from '../src/config.js';
import { openDb } from '../src/db/connection.js';
import { migrate } from '../src/db/migrate.js';
import { seedDemo } from '../src/db/seed.js';
import { buildApp } from '../src/app.js';
import type { AppDeps } from '../src/core/deps.js';
import { TtlCache } from '../src/core/cache.js';
import { FakeClock } from '../src/core/clock.js';
import { createMetrics } from '../src/core/metrics.js';
import { createLogger } from '../src/core/logger.js';
import { signAccessToken } from '../src/core/auth.js';
import { ConsoleMailer } from '../src/integrations/mail/console.js';
import { PermanentDeliveryError, type PushSender } from '../src/integrations/webpush.js';
import type { TelegramClient } from '../src/integrations/telegram.js';
import type { RxNormClient } from '../src/integrations/rxnorm.js';
import type { OpenFdaClient } from '../src/integrations/openfda.js';

export class FakeMailer extends ConsoleMailer {
  failWith: Error | null = null;
  constructor() {
    super(true);
  }
  override async send(m: { to: string; subject: string; text: string; html?: string }) {
    if (this.failWith) throw this.failWith;
    return super.send(m);
  }
  last(to?: string) {
    const list = to ? this.outbox.filter((m) => m.to === to) : this.outbox;
    return list[list.length - 1];
  }
}

export class FakePush implements PushSender {
  sent: { endpoint: string; payload: any }[] = [];
  failWith: Error | null = null;
  async send(sub: { endpoint: string }, payload: object) {
    if (this.failWith) throw this.failWith;
    this.sent.push({ endpoint: sub.endpoint, payload });
  }
}
export { PermanentDeliveryError };

export class FakeTelegram implements TelegramClient {
  sent: { chatId: string; text: string; buttons?: any[] }[] = [];
  failWith: Error | null = null;
  async sendMessage(chatId: string, text: string, buttons?: any[]) {
    if (this.failWith) throw this.failWith;
    this.sent.push({ chatId, text, buttons });
    return { messageId: String(this.sent.length) };
  }
}

export class FakeRxNorm implements RxNormClient {
  terms = new Map<string, { rxcui: string; name: string; score: number }>();
  atc = new Map<string, string>();
  calls = 0;
  failWith: Error | null = null;
  async approximateTerm(term: string) {
    this.calls++;
    if (this.failWith) throw this.failWith;
    return this.terms.get(term.toLowerCase()) ?? null;
  }
  async atcFor(rxcui: string) {
    if (this.failWith) throw this.failWith;
    return this.atc.get(rxcui) ?? null;
  }
}

export class FakeOpenFda implements OpenFdaClient {
  calls = 0;
  text: string | null = 'Interaction text (fake)';
  failWith: Error | null = null;
  async interactionsText(_inn: string) {
    this.calls++;
    if (this.failWith) throw this.failWith;
    return this.text;
  }
}

export type TestCtx = {
  app: Express;
  deps: AppDeps & { mailer: FakeMailer; push: FakePush; telegram: FakeTelegram; rxnorm: FakeRxNorm; openfda: FakeOpenFda; clock: FakeClock };
  login: (email?: string, opts?: { role?: 'patient' | 'caregiver' | 'admin'; consent?: boolean }) => Promise<{ token: string; id: string; agent: ReturnType<typeof request.agent> }>;
};

export function testConfig(env: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-123',
    BCRYPT_COST: '4',
    DATABASE_PATH: ':memory:',
    SCHEDULER_ENABLED: 'false',
    AUTH_RATE_LIMIT_PER_MIN: '10000',
    API_RATE_LIMIT_PER_MIN: '100000',
    ...env,
  });
}

export function createTestApp(over: Partial<AppDeps> = {}, opts: { seed?: boolean; env?: Record<string, string> } = {}): TestCtx {
  const config = over.config ?? testConfig(opts.env);
  const db = over.db ?? openDb(':memory:');
  migrate(db);
  if (opts.seed) seedDemo(db, { bcryptCost: 4, demoPassword: 'DemoPass-2026!' });
  const clock = (over.clock as FakeClock) ?? new FakeClock();
  const deps = {
    config,
    db,
    clock,
    cache: new TtlCache({ ttlMs: config.compatCacheTtlSeconds * 1000, maxEntries: 1000, clock }),
    mailer: new FakeMailer(),
    push: new FakePush(),
    telegram: new FakeTelegram(),
    rxnorm: new FakeRxNorm(),
    openfda: new FakeOpenFda(),
    metrics: createMetrics(),
    logger: createLogger(config),
    events: new EventEmitter(),
    ...over,
  } as TestCtx['deps'];
  const app = buildApp(deps);

  async function login(email = 'demo@medguard.local', o: { role?: 'patient' | 'caregiver' | 'admin'; consent?: boolean } = {}) {
    let row = db.prepare('SELECT id, role FROM users WHERE email = ?').get(email) as any;
    if (!row) {
      const id = randomUUID();
      const role = o.role ?? 'patient';
      db.prepare(
        `INSERT INTO users(id,email,password_hash,full_name,role,timezone,locale,email_verified,created_at) VALUES (?,?,?,?,?,'Europe/Kyiv','uk',1,?)`,
      ).run(id, email, bcrypt.hashSync('Password-12345', 4), email.split('@')[0], role, clock.now().toISOString());
      if (o.consent ?? role === 'patient') {
        db.prepare(`INSERT OR IGNORE INTO patient_profiles(user_id,updated_at) VALUES (?,?)`).run(id, clock.now().toISOString());
        db.prepare(`INSERT INTO consents(id,user_id,type,version,granted_at) VALUES (?,?,'health_data','1',?)`).run(randomUUID(), id, clock.now().toISOString());
      }
      row = { id, role };
    }
    const token = signAccessToken({ id: row.id, role: row.role }, config, clock.now());
    return { token, id: row.id as string, agent: request.agent(app).set('Authorization', `Bearer ${token}`) };
  }
  return { app, deps, login };
}

/** Inserts prescription + schedule + one intake event directly (bypasses services). */
export function makeEvent(
  ctx: Pick<TestCtx, 'deps'>,
  patientId: string,
  o: { plannedAt: string; grace?: number; drugId?: number; status?: string; tz?: string } = { plannedAt: '2027-01-15T06:00:00.000Z' },
): { eventId: string; scheduleId: string; prescriptionId: string } {
  const { db } = ctx.deps;
  const prescriptionId = randomUUID();
  const scheduleId = randomUUID();
  const eventId = randomUUID();
  db.prepare(
    "INSERT OR IGNORE INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,start_date,created_at) VALUES (?,?,?,1,'таб.','2027-01-01','2027-01-01T00:00:00Z')",
  ).run(prescriptionId, patientId, o.drugId ?? 3);
  db.prepare("INSERT INTO schedules(id,prescription_id,time_of_day,tz,grace_minutes,effective_from) VALUES (?,?,?,?,?,'2020-01-01T00:00:00Z')").run(
    scheduleId, prescriptionId, '08:00', o.tz ?? 'Europe/Kyiv', o.grace ?? 60,
  );
  db.prepare('INSERT INTO intake_events(id,schedule_id,patient_id,planned_at,status) VALUES (?,?,?,?,?)').run(
    eventId, scheduleId, patientId, o.plannedAt, o.status ?? 'planned',
  );
  return { eventId, scheduleId, prescriptionId };
}

export function addChannel(
  ctx: Pick<TestCtx, 'deps'>,
  userId: string,
  type: 'email' | 'push' | 'telegram',
  o: { address?: string; verified?: boolean; enabled?: boolean; quietFrom?: string; quietTo?: string } = {},
): string {
  const id = randomUUID();
  const address = o.address ?? (type === 'email' ? `${userId.slice(0, 6)}@x.com` : type === 'push' ? `https://push.example/${id}` : '777');
  const sub = type === 'push' ? JSON.stringify({ endpoint: address, keys: { p256dh: 'p', auth: 'a' } }) : null;
  ctx.deps.db
    .prepare(
      'INSERT INTO notification_channels(id,user_id,type,address,push_subscription,verified,enabled,quiet_from,quiet_to,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    )
    .run(id, userId, type, address, sub, o.verified === false ? 0 : 1, o.enabled === false ? 0 : 1, o.quietFrom ?? null, o.quietTo ?? null, '2027-01-01T00:00:00Z');
  return id;
}
