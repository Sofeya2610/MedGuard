import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { loadEnv } from './env.js';
import { loadConfig } from '../config.js';
import { openDb } from '../db/connection.js';
import { migrate } from '../db/migrate.js';
import { audit } from '../core/audit.js';

// usage: npm run create-admin -- <email>      (password comes from env ADMIN_PASSWORD; never from argv)
loadEnv();
const email = (process.argv[2] ?? '').trim().toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Usage: npm run create-admin -- <email>   (set ADMIN_PASSWORD in the environment, min 10 chars)');
  process.exit(1);
}
const cfg = loadConfig(process.env);
const password = cfg.adminPassword;
if (!password || password.length < 10) {
  console.error('ADMIN_PASSWORD must be set in the environment and be at least 10 characters.');
  process.exit(1);
}
const db = openDb(cfg.databasePath);
migrate(db);
const hash = bcrypt.hashSync(password, cfg.bcryptCost);
const now = new Date().toISOString();
const existing = db.prepare('SELECT id, role FROM users WHERE email=?').get(email) as any;
if (existing) {
  db.prepare("UPDATE users SET role='admin', password_hash=?, email_verified=1, deleted_at=NULL WHERE id=?").run(hash, existing.id);
  audit(db, { userId: existing.id, action: 'admin.promoted' });
  console.log(`Existing user ${email} is now an admin (password updated).`);
} else {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO users(id,email,password_hash,full_name,role,timezone,locale,email_verified,created_at) VALUES (?,?,?,?, 'admin','Europe/Kyiv','uk',1,?)`,
  ).run(id, email, hash, 'Administrator', now);
  audit(db, { userId: id, action: 'admin.created' });
  console.log(`Admin ${email} created.`);
}
db.close();
