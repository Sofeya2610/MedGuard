import type { Config } from '../config.js';
import type { Db } from '../db/connection.js';
import type { Clock } from './clock.js';
import type { TtlCache } from './cache.js';
import type { Mailer } from '../integrations/mail/index.js';
import type { PushSender } from '../integrations/webpush.js';
import type { TelegramClient } from '../integrations/telegram.js';
import type { RxNormClient } from '../integrations/rxnorm.js';
import type { OpenFdaClient } from '../integrations/openfda.js';
import type { Metrics } from './metrics.js';
import type { Logger } from './logger.js';
import type { Request } from 'express';
import type { EventEmitter } from 'node:events';

export interface AppDeps {
  config: Config;
  db: Db;
  clock: Clock;
  cache: TtlCache;
  mailer: Mailer;
  push: PushSender;
  telegram: TelegramClient;
  rxnorm: RxNormClient;
  openfda: OpenFdaClient;
  metrics: Metrics;
  logger: Logger;
  /** in-process domain events: 'tz-changed' {userId,tz}, 'rx-changed' {userId,prescriptionId} */
  events: EventEmitter;
}

export function getDeps(req: Request): AppDeps {
  return req.app.locals.deps as AppDeps;
}
