import type { Db } from '../../db/connection.js';

const CODE_RE = /^[A-Z]\d{2}(\.\d{1,2})?$/;

export function normalizeConditionCode(c: string): string {
  return c.trim().toUpperCase();
}

/** A code is valid when it has ICD-10 shape and its 3-char category exists in the reference table (E11.9 -> E11). */
export function isKnownCondition(db: Db, code: string): boolean {
  const c = normalizeConditionCode(code);
  if (!CODE_RE.test(c)) return false;
  return Boolean(db.prepare('SELECT 1 FROM icd10 WHERE code = ?').get(c.slice(0, 3)));
}

export function searchConditions(db: Db, q: string, limit = 20): { code: string; nameUk: string; nameEn: string }[] {
  const like = `%${q.replace(/[%_\\]/g, ' ').trim().slice(0, 50)}%`;
  const rows = db
    .prepare(
      `SELECT code, name_uk, name_en FROM icd10 WHERE code LIKE ? OR name_uk LIKE ? COLLATE NOCASE OR name_en LIKE ? COLLATE NOCASE
       ORDER BY code LIMIT ?`,
    )
    .all(like, like, like, limit) as any[];
  return rows.map((r) => ({ code: r.code, nameUk: r.name_uk, nameEn: r.name_en }));
}
