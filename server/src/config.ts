import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Server root = one level above server/{src,dist}. Relative paths in .env are anchored here so every npm script agrees. */
export const SERVER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const fromRoot = (p: string): string => (p === ':memory:' || isAbsolute(p) ? p : resolve(SERVER_ROOT, p));

export type Config = {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  appUrl: string;
  databasePath: string;
  jwtAccessSecret: string;
  accessTtlSeconds: number;
  refreshTtlDays: number;
  cookieSecure: boolean;
  /** Number of reverse proxies in front of the API; 0 = X-Forwarded-For is not trusted. */
  trustProxy: number;
  bcryptCost: number;
  actionTokenTtlHours: number;
  mailDriver: 'console' | 'smtp';
  mailFrom: string;
  smtp: { host?: string; port: number; user?: string; pass?: string };
  vapid: { publicKey?: string; privateKey?: string; subject: string };
  telegram: { mode: 'off' | 'polling' | 'webhook'; botToken?: string; webhookSecret?: string };
  rxnormBaseUrl: string;
  openfdaApiKey?: string;
  externalHttpTimeoutMs: number;
  drlzDatasetUrl?: string;
  ddinterCsvDir: string;
  defaultGraceMinutes: number;
  compatCacheTtlSeconds: number;
  schedulerEnabled: boolean;
  schedulerTickSeconds: number;
  authRateLimitPerMin: number;
  apiRateLimitPerMin: number;
  demoPassword: string;
  adminPassword?: string;
  webDistDir?: string;
};

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));
const int = (def: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : Number(v)))
    .pipe(z.number().int());
const opt = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v === '' ? undefined : v));

/** Parses "15m", "900s", "1h" or plain seconds. */
export function parseTtlSeconds(v: string): number {
  const m = /^(\d+)\s*([smhd]?)$/.exec(v.trim());
  if (!m) return NaN;
  const n = Number(m[1]);
  return n * ({ '': 1, s: 1, m: 60, h: 3600, d: 86400 } as Record<string, number>)[m[2]!]!;
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int(3000),
  APP_URL: z.string().default('http://localhost:5173'),
  DATABASE_PATH: z.string().default('./data/medguard.sqlite'),
  JWT_ACCESS_SECRET: z.string({ error: 'JWT_ACCESS_SECRET is required' }).min(16, 'JWT_ACCESS_SECRET must be at least 16 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  REFRESH_TTL_DAYS: int(30),
  COOKIE_SECURE: bool(false),
  TRUST_PROXY: int(0),
  BCRYPT_COST: int(12),
  ACTION_TOKEN_TTL_HOURS: int(24),
  MAIL_DRIVER: z.enum(['console', 'smtp']).default('console'),
  MAIL_FROM: z.string().default('MedGuard <no-reply@medguard.local>'),
  SMTP_HOST: opt,
  SMTP_PORT: int(587),
  SMTP_USER: opt,
  SMTP_PASS: opt,
  VAPID_PUBLIC_KEY: opt,
  VAPID_PRIVATE_KEY: opt,
  VAPID_SUBJECT: z.string().default('mailto:admin@medguard.local'),
  TELEGRAM_MODE: z.enum(['off', 'polling', 'webhook']).default('off'),
  TELEGRAM_BOT_TOKEN: opt,
  TELEGRAM_WEBHOOK_SECRET: opt,
  RXNORM_BASE_URL: z.string().default('https://rxnav.nlm.nih.gov/REST'),
  OPENFDA_API_KEY: opt,
  EXTERNAL_HTTP_TIMEOUT_MS: int(5000),
  DRLZ_DATASET_URL: opt,
  DDINTER_CSV_DIR: z.string().default('./data/ddinter'),
  DEFAULT_GRACE_MINUTES: int(60),
  COMPAT_CACHE_TTL: int(86400),
  SCHEDULER_ENABLED: bool(true),
  SCHEDULER_TICK_SECONDS: int(30),
  AUTH_RATE_LIMIT_PER_MIN: int(10),
  API_RATE_LIMIT_PER_MIN: int(100),
  DEMO_PASSWORD: opt,
  ADMIN_PASSWORD: opt,
  WEB_DIST_DIR: opt,
});

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = EnvSchema.safeParse(env);
  const problems: string[] = [];
  if (!parsed.success) {
    for (const i of parsed.error.issues) problems.push(`${i.path.join('.') || '(env)'}: ${i.message}`);
    // zod reports a missing key as "expected string"; make sure the variable is named.
    if (env.JWT_ACCESS_SECRET === undefined && !problems.some((p) => p.includes('JWT_ACCESS_SECRET')))
      problems.push('JWT_ACCESS_SECRET: is required');
    throw new Error(`Invalid environment configuration:\n - ${problems.join('\n - ')}`);
  }
  const e = parsed.data;
  const accessTtlSeconds = parseTtlSeconds(e.JWT_ACCESS_TTL);
  if (!Number.isFinite(accessTtlSeconds) || accessTtlSeconds <= 0) problems.push('JWT_ACCESS_TTL: invalid duration');
  else if (accessTtlSeconds > 900) problems.push('JWT_ACCESS_TTL: must be <= 15m');
  if (e.NODE_ENV === 'production') {
    if (e.JWT_ACCESS_SECRET.length < 32) problems.push('JWT_ACCESS_SECRET: must be at least 32 characters in production');
    if (e.BCRYPT_COST < 12) problems.push('BCRYPT_COST: must be >= 12 in production');
  }
  if (e.BCRYPT_COST < 4 || e.BCRYPT_COST > 15) problems.push('BCRYPT_COST: must be in 4..15');
  if (problems.length) throw new Error(`Invalid environment configuration:\n - ${problems.join('\n - ')}`);

  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    appUrl: e.APP_URL,
    databasePath: fromRoot(e.DATABASE_PATH),
    jwtAccessSecret: e.JWT_ACCESS_SECRET,
    accessTtlSeconds,
    refreshTtlDays: e.REFRESH_TTL_DAYS,
    cookieSecure: e.COOKIE_SECURE,
    trustProxy: e.TRUST_PROXY,
    bcryptCost: e.BCRYPT_COST,
    actionTokenTtlHours: e.ACTION_TOKEN_TTL_HOURS,
    mailDriver: e.MAIL_DRIVER,
    mailFrom: e.MAIL_FROM,
    smtp: { host: e.SMTP_HOST, port: e.SMTP_PORT, user: e.SMTP_USER, pass: e.SMTP_PASS },
    vapid: { publicKey: e.VAPID_PUBLIC_KEY, privateKey: e.VAPID_PRIVATE_KEY, subject: e.VAPID_SUBJECT },
    telegram: { mode: e.TELEGRAM_MODE, botToken: e.TELEGRAM_BOT_TOKEN, webhookSecret: e.TELEGRAM_WEBHOOK_SECRET },
    rxnormBaseUrl: e.RXNORM_BASE_URL,
    openfdaApiKey: e.OPENFDA_API_KEY,
    externalHttpTimeoutMs: e.EXTERNAL_HTTP_TIMEOUT_MS,
    drlzDatasetUrl: e.DRLZ_DATASET_URL,
    ddinterCsvDir: fromRoot(e.DDINTER_CSV_DIR),
    defaultGraceMinutes: e.DEFAULT_GRACE_MINUTES,
    compatCacheTtlSeconds: e.COMPAT_CACHE_TTL,
    schedulerEnabled: e.SCHEDULER_ENABLED,
    schedulerTickSeconds: e.SCHEDULER_TICK_SECONDS,
    authRateLimitPerMin: e.AUTH_RATE_LIMIT_PER_MIN,
    apiRateLimitPerMin: e.API_RATE_LIMIT_PER_MIN,
    demoPassword: e.DEMO_PASSWORD ?? 'DemoPass-2026!',
    adminPassword: e.ADMIN_PASSWORD,
    webDistDir: e.WEB_DIST_DIR ? fromRoot(e.WEB_DIST_DIR) : undefined,
  };
}
