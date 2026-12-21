import { loadEnv } from '../cli/env.js';
import { loadConfig } from '../config.js';
import { openDb } from './connection.js';
import { migrate } from './migrate.js';
import { seedDemo } from './seed.js';

loadEnv();
const cfg = loadConfig(process.env);
const db = openDb(cfg.databasePath);
migrate(db);
seedDemo(db, { demoPassword: cfg.demoPassword, bcryptCost: cfg.bcryptCost });
console.log(`Seeded demo data into ${cfg.databasePath} (demo patient: demo@medguard.local)`);
db.close();
