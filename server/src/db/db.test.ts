import { describe, expect, it } from 'vitest';
import { openDb } from './connection.js';
import { migrate } from './migrate.js';
import { seedDemo } from './seed.js';
import { isAbsolute } from 'node:path';
import { SERVER_ROOT, loadConfig } from '../config.js';

const TABLES = [
  'users', 'patient_profiles', 'refresh_tokens', 'consents', 'care_links', 'active_substances', 'drugs',
  'drug_substances', 'interactions', 'contraindications', 'prescriptions', 'schedules', 'intake_events',
  'compatibility_checks', 'compat_findings', 'notification_channels', 'notifications', 'audit_log', 'sync_runs',
  'one_time_tokens', 'idempotency_keys', 'drug_aliases', 'app_meta', 'telegram_updates', 'drug_search',
];

function fresh() {
  const db = openDb(':memory:');
  migrate(db);
  return db;
}
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = '2027-01-01T00:00:00.000Z';

describe('database layer', () => {
  it('migrate creates all tables and is idempotent', () => {
    const db = openDb(':memory:');
    const first = migrate(db);
    expect(first.applied.length).toBeGreaterThan(0);
    const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table')").all().map((r: any) => r.name));
    for (const t of TABLES) expect(names.has(t), t).toBe(true);
    expect(migrate(db).applied).toEqual([]);
  });

  it('interactions enforce canonical pair order', () => {
    const db = fresh();
    seedDemo(db, { bcryptCost: 4 });
    const ins = db.prepare("INSERT INTO interactions(substance_a_id,substance_b_id,severity,source) VALUES (?,?,?,?)");
    expect(() => ins.run(2, 1, 'minor', 'test')).toThrow(/CHECK/);
  });

  it('intake_events UNIQUE(schedule_id, planned_at)', () => {
    const db = fresh();
    seedDemo(db, { bcryptCost: 4 });
    const user: any = db.prepare("SELECT id FROM users WHERE email='demo@medguard.local'").get();
    db.prepare("INSERT INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,start_date,created_at) VALUES (?,?,?,?,?,?,?)").run(uid(1), user.id, 1, 1, 'tab', '2027-01-01', now);
    db.prepare("INSERT INTO schedules(id,prescription_id,time_of_day,tz) VALUES (?,?,?,?)").run(uid(2), uid(1), '08:00', 'Europe/Kyiv');
    const ins = db.prepare("INSERT INTO intake_events(id,schedule_id,patient_id,planned_at) VALUES (?,?,?,?)");
    ins.run(uid(3), uid(2), user.id, now);
    expect(() => ins.run(uid(4), uid(2), user.id, now)).toThrow(/UNIQUE/);
  });

  it('foreign keys are on and deleting a user cascades to prescriptions', () => {
    const db = fresh();
    seedDemo(db, { bcryptCost: 4 });
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    const user: any = db.prepare("SELECT id FROM users WHERE email='demo@medguard.local'").get();
    db.prepare("INSERT INTO prescriptions(id,patient_id,drug_id,dose_amount,dose_unit,start_date,created_at) VALUES (?,?,?,?,?,?,?)").run(uid(1), user.id, 1, 1, 'tab', '2027-01-01', now);
    db.prepare('DELETE FROM users WHERE id=?').run(user.id);
    expect((db.prepare('SELECT count(*) c FROM prescriptions').get() as any).c).toBe(0);
  });

  it('loadConfig({}) throws naming JWT_ACCESS_SECRET; production rules enforced', () => {
    expect(() => loadConfig({})).toThrow(/JWT_ACCESS_SECRET/);
    const base = { JWT_ACCESS_SECRET: 'x'.repeat(40) };
    expect(loadConfig(base).accessTtlSeconds).toBe(900);
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', JWT_ACCESS_SECRET: 'short-secret-16chars' })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', BCRYPT_COST: '10' })).toThrow(/BCRYPT_COST/);
    expect(() => loadConfig({ ...base, JWT_ACCESS_TTL: '1h' })).toThrow(/JWT_ACCESS_TTL/);
    expect(loadConfig({ ...base, NODE_ENV: 'production', BCRYPT_COST: '12' }).bcryptCost).toBe(12);
  });

  it('relative paths are anchored at the repo root so npm scripts and the server share one database file', () => {
    const c = loadConfig({ JWT_ACCESS_SECRET: 'x'.repeat(40), DATABASE_PATH: './data/x.sqlite' });
    expect(isAbsolute(c.databasePath)).toBe(true);
    expect(c.databasePath.startsWith(SERVER_ROOT)).toBe(true);
    expect(loadConfig({ JWT_ACCESS_SECRET: 'x'.repeat(40), DATABASE_PATH: ':memory:' }).databasePath).toBe(':memory:');
  });

  it('seed contains warfarin+aspirin major pair, demo users, and is idempotent', () => {
    const db = fresh();
    seedDemo(db, { bcryptCost: 4 });
    seedDemo(db, { bcryptCost: 4 });
    const row: any = db
      .prepare("SELECT severity FROM interactions i JOIN active_substances a ON a.id=i.substance_a_id JOIN active_substances b ON b.id=i.substance_b_id WHERE a.name='warfarin' AND b.name='acetylsalicylic acid'")
      .get();
    expect(row.severity).toBe('major');
    expect((db.prepare('SELECT count(*) c FROM drugs').get() as any).c).toBeGreaterThanOrEqual(25);
    expect((db.prepare('SELECT count(*) c FROM users').get() as any).c).toBe(3);
    const sev = new Set(db.prepare('SELECT DISTINCT severity s FROM interactions').all().map((r: any) => r.s));
    for (const s of ['major', 'moderate', 'minor', 'unknown']) expect(sev.has(s)).toBe(true);
    expect((db.prepare("SELECT count(*) c FROM drug_search").get() as any).c).toBe((db.prepare('SELECT count(*) c FROM drugs').get() as any).c);
  });
});
