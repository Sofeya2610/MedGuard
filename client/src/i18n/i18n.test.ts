import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { uk } from './uk';
import { en } from './en';
import { translate } from './index';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !n.includes('.test.') ? [p] : [];
  });
}

describe('i18n', () => {
  it('en and uk have the same keys', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(uk).sort());
  });
  it('every literal t("…") key used in the code exists', () => {
    const used = new Set<string>();
    for (const f of files(join(__dirname, '..'))) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*'([\w.]+)'/g)) used.add(m[1]!);
    const missing = [...used].filter((k) => !(k in uk));
    expect(missing).toEqual([]);
  });
  it('interpolates variables', () => {
    expect(translate('en', 'dose.snoozeFor', { n: 30 })).toBe('For 30 min');
  });
});
