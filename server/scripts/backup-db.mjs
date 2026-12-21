// Online backup of the SQLite database (NFR-03). Usage: node scripts/backup-db.mjs [source] [targetDir]
import Database from 'better-sqlite3';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const src = process.argv[2] ?? process.env.DATABASE_PATH ?? './data/medguard.sqlite';
const dir = process.argv[3] ?? './data/backups';
if (!existsSync(src)) {
  console.error(`Database file not found: ${src}`);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
const target = join(dir, `medguard-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
const db = new Database(src, { readonly: true });
await db.backup(target);
db.close();
console.log(`Backup written: ${target}`);
