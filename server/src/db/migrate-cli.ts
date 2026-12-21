import { loadEnv } from '../cli/env.js';
import { loadConfig } from '../config.js';
import { openDb } from './connection.js';
import { migrate } from './migrate.js';

loadEnv();
const cfg = loadConfig(process.env);
const db = openDb(cfg.databasePath);
const { applied } = migrate(db);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
db.close();
