import pino from 'pino';
import type { Config } from '../config.js';

export function createLogger(cfg: Pick<Config, 'nodeEnv'>) {
  return pino({
    level: cfg.nodeEnv === 'test' ? 'silent' : process.env.LOG_LEVEL ?? 'info',
    redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
  });
}
export type Logger = ReturnType<typeof createLogger>;
