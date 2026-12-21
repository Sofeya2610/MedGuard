import { EventEmitter } from 'node:events';
import type { Config } from './config.js';
import { openDb } from './db/connection.js';
import { migrate } from './db/migrate.js';
import { TtlCache } from './core/cache.js';
import { systemClock, type Clock } from './core/clock.js';
import type { AppDeps } from './core/deps.js';
import { createLogger } from './core/logger.js';
import { createMetrics } from './core/metrics.js';
import { SafeHttp, hostOf } from './integrations/http.js';
import { createMailer } from './integrations/mail/index.js';
import { createOpenFdaClient } from './integrations/openfda.js';
import { createRxNormClient } from './integrations/rxnorm.js';
import { createTelegramClient } from './integrations/telegram.js';
import { createPushSender } from './integrations/webpush.js';

/** Wires real adapters (ports) into AppDeps. Tests build their own deps with fakes instead. */
export function createDeps(config: Config, clock: Clock = systemClock): AppDeps {
  const db = openDb(config.databasePath);
  migrate(db);
  const timeoutMs = config.externalHttpTimeoutMs;
  return {
    config,
    db,
    clock,
    cache: new TtlCache({ ttlMs: config.compatCacheTtlSeconds * 1000, maxEntries: 5000, clock }),
    mailer: createMailer(config),
    push: createPushSender(config),
    telegram: createTelegramClient(config),
    rxnorm: createRxNormClient({ baseUrl: config.rxnormBaseUrl, http: new SafeHttp({ allowedHosts: [hostOf(config.rxnormBaseUrl)], timeoutMs }) }),
    openfda: createOpenFdaClient({ http: new SafeHttp({ allowedHosts: ['api.fda.gov'], timeoutMs }), apiKey: config.openfdaApiKey }),
    metrics: createMetrics(),
    logger: createLogger(config),
    events: new EventEmitter(),
  };
}
