import type { Db } from '../../../db/connection.js';
import { rebuildSearchIndex } from '../../catalog/search.js';

const setFlag = (db: Db, key: string) =>
  db.prepare("INSERT INTO app_meta(key,value) VALUES (?, 'off') ON CONFLICT(key) DO UPDATE SET value='off'").run(key);

/** Removes demo medicines once real ones are imported. Medicines already used in a course stay, but disappear from search. */
export function retireDemoDrugs(db: Db): number {
  const removed = db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM drugs WHERE source='drlz' LIMIT 1").get()) return 0;
    setFlag(db, 'demo_drugs');
    return db
      .prepare(
        `DELETE FROM drugs WHERE source='demo' AND id NOT IN (SELECT drug_id FROM prescriptions)
         AND id NOT IN (SELECT drug_a_id FROM compat_findings WHERE drug_a_id IS NOT NULL)
         AND id NOT IN (SELECT drug_b_id FROM compat_findings WHERE drug_b_id IS NOT NULL)`,
      )
      .run().changes;
  })();
  rebuildSearchIndex(db);
  return removed;
}

/** Removes the illustrative demo interactions once the DDInter dataset is present. */
export function retireDemoInteractions(db: Db): number {
  return db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM interactions WHERE source='ddinter' LIMIT 1").get()) return 0;
    setFlag(db, 'demo_interactions');
    return db.prepare("DELETE FROM interactions WHERE source='manual-demo'").run().changes;
  })();
}
