import { loadEnv } from './cli/env.js';
import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { createDeps } from './bootstrap.js';
import { Scheduler } from './jobs/scheduler.js';
import { OffsetClock } from './core/clock.js';

loadEnv();
const config = loadConfig(process.env);
// e2e/dev only: a clock that can be shifted via POST /api/v1/dev/clock
const clock = config.nodeEnv === 'test' ? new OffsetClock() : undefined;
const deps = createDeps(config, clock);
const app = buildApp(deps);

const server = app.listen(config.port, () => {
  deps.logger.info({ port: config.port, env: config.nodeEnv, db: config.databasePath }, 'MedGuard API listening');
});

let scheduler: Scheduler | undefined;
if (config.schedulerEnabled) {
  scheduler = new Scheduler(deps);
  scheduler.start();
}

function shutdown(signal: string) {
  deps.logger.info({ signal }, 'shutting down');
  scheduler?.stop();
  server.close(() => {
    deps.db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
