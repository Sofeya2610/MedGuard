import { loadEnv } from './env.js';
import { loadConfig } from '../config.js';
import { createDeps } from '../bootstrap.js';
import { SYNC_SOURCES, runSync, type SyncSource } from '../modules/admin/sync/run.js';

// usage: npm run sync:ddinter [-- --download] [-- --create-missing] [-- --replace-demo]   |   npm run sync:drlz [-- <file.csv> | --url <url>] [--replace-demo]
loadEnv();
const [source, ...rest] = process.argv.slice(2);
if (!SYNC_SOURCES.includes(source as SyncSource)) {
  console.error(`Usage: sync <${SYNC_SOURCES.join('|')}> [file] [--download] [--create-missing] [--replace-demo] [--url <url>] [--encoding <label>]`);
  process.exit(1);
}
const flag = (n: string) => rest.includes(n);
const val = (n: string) => (rest.includes(n) ? rest[rest.indexOf(n) + 1] : undefined);
const file = rest.find((a) => !a.startsWith('--') && a !== val('--url') && a !== val('--encoding'));

const deps = createDeps(loadConfig(process.env));
const run = await runSync(deps, source as SyncSource, {
  path: file,
  url: val('--url'),
  encoding: val('--encoding'),
  download: flag('--download'),
  createMissing: flag('--create-missing'),
  replaceDemo: flag('--replace-demo'),
});
console.log(JSON.stringify(run, null, 2));
deps.db.close();
process.exit(run.status === 'success' ? 0 : 2);
