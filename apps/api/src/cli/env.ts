import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Loads the repo-root .env (if present) using Node's built-in loader; real env vars win. */
export function loadEnv(): void {
  for (const p of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
    if (existsSync(p)) {
      process.loadEnvFile(p);
      return;
    }
  }
}
