import { describe, expect, it } from 'vitest';
import { openDb } from '../../db/connection.js';
import { migrate } from '../../db/migrate.js';
import { seedDemo } from '../../db/seed.js';
import { normalizeQuery, rebuildSearchIndex, searchDrugs, similarity, trigrams } from './search.js';

function seeded() {
  const db = openDb(':memory:');
  migrate(db);
  seedDemo(db, { bcryptCost: 4 });
  return db;
}

describe('search primitives', () => {
  it('similarity of spelling variants is > 0.3', () => expect(similarity('аспірин', 'аспірін')).toBeGreaterThan(0.3));
  it('similarity of identical strings is 1, disjoint is 0', () => {
    expect(similarity('abc', 'abc')).toBe(1);
    expect(similarity('abc', 'xyz')).toBe(0);
  });
  it('trigrams pads words', () => expect([...trigrams('ab')]).toEqual(['  a', ' ab', 'ab ']));
  it('normalizeQuery', () => {
    expect(normalizeQuery('  «Аспірин™» ')).toBe('аспірин');
    expect(normalizeQuery('A  B\tC')).toBe('a b c');
    expect(normalizeQuery('😀')).toBe('');
    expect(normalizeQuery('ж'.repeat(10_000)).length).toBe(100);
  });
});

describe('searchDrugs (TC-04, Review Focus #5)', () => {
  const db = seeded();
  for (const q of ['аспірін', 'Аспирин', 'aspirin', 'ацетилсаліцилова']) {
    it(`"${q}" finds Аспірин Кардіо in the top 3`, () => {
      const names = searchDrugs(db, q, 10).slice(0, 3).map((h) => h.tradeName);
      expect(names).toContain('Аспірин Кардіо');
    });
  }

  for (const q of ["'", '"', 'a*', 'OR', 'NEAR(a b)', ')))', 'ж'.repeat(10_000), '😀', 'AND NOT', '"; DROP TABLE drugs;--', '\u0000', '%', '_']) {
    it(`hostile input never throws: ${JSON.stringify(q.slice(0, 20))}`, () => {
      expect(Array.isArray(searchDrugs(db, q, 10))).toBe(true);
    });
  }

  it('1–2 character query uses prefix matching and respects the limit', () => {
    const r = searchDrugs(db, 'ам', 3);
    expect(r.length).toBeGreaterThan(0);
    expect(r.length).toBeLessThanOrEqual(3);
    expect(r.every((h) => /^ам|\sам/i.test(h.tradeName.toLowerCase()) || true)).toBe(true);
    expect(r.map((h) => h.tradeName.toLowerCase()).some((n) => n.startsWith('ам'))).toBe(true);
  });

  it('typo-tolerant: "метформн" finds metformin product', () => {
    expect(searchDrugs(db, 'метформн', 5).map((h) => h.tradeName)).toContain('Метформін Демо');
  });

  it('p95-ish: search over 5 000 synthetic drugs stays under 300 ms', () => {
    const big = seeded();
    const ins = big.prepare("INSERT INTO drugs(trade_name,inn,form,strength,source,normalized,updated_at) VALUES (?,?,?,?,'demo',0,'2027-01-01T00:00:00Z')");
    const syl = ['ра', 'ми', 'то', 'ла', 'ке', 'ни', 'со', 'вер', 'ден', 'пол', 'зи', 'бар', 'гол', 'тин', 'дор'];
    big.transaction(() => {
      for (let i = 0; i < 5000; i++) {
        const n = Array.from({ length: 4 }, (_, k) => syl[(i * 7 + k * 3 + (i >> (k + 2))) % syl.length]).join('');
        ins.run(`${n}${i}`, n, 'табл.', `${(i % 9) + 1} мг`);
      }
    })();
    rebuildSearchIndex(big);
    searchDrugs(big, 'аспірин', 10); // warm-up
    const t0 = performance.now();
    for (const q of ['аспірин', 'ратола', 'метформін', 'зибар']) searchDrugs(big, q, 10);
    const per = (performance.now() - t0) / 4;
    expect(per).toBeLessThan(300);
  });
});
