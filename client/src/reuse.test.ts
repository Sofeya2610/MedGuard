import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Course requirement: one component reused in 3+ places. Each must be imported by >= 3 distinct files. */
const COMPONENTS = ['SeverityBadge', 'DoseCard', 'DrugSearch', 'ConfirmDialog', 'EmptyState', 'Spinner'];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx$/.test(n) && !/\.test\.tsx$/.test(n) ? [p] : [];
  });
}

describe('reuse guard', () => {
  const sources = files(join(__dirname)).map((f) => readFileSync(f, 'utf8'));
  for (const c of COMPONENTS) {
    it(`${c} is imported by at least 3 files`, () => {
      const re = new RegExp(`import\\s*{[^}]*\\b${c}\\b[^}]*}\\s*from`);
      expect(sources.filter((s) => re.test(s)).length).toBeGreaterThanOrEqual(3);
    });
  }
});
