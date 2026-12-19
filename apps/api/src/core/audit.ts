import type { Db } from '../db/connection.js';

export function audit(
  db: Db,
  e: { userId?: string; action: string; entity?: string; entityId?: string; payload?: unknown; ip?: string },
  now: Date = new Date(),
): void {
  db.prepare('INSERT INTO audit_log(user_id,action,entity,entity_id,payload,ip,at) VALUES (?,?,?,?,?,?,?)').run(
    e.userId ?? null,
    e.action,
    e.entity ?? null,
    e.entityId ?? null,
    e.payload === undefined ? null : JSON.stringify(e.payload),
    e.ip ?? null,
    now.toISOString(),
  );
}
