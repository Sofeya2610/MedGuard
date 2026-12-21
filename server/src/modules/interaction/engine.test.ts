import { describe, expect, it } from 'vitest';
import { cacheKey, evaluate, type RuleLookup } from './engine.js';

const rules = (o: Partial<{ i: any[]; c: any[] }> = {}): RuleLookup => ({
  interactions: (pairs) =>
    (o.i ?? []).filter((r) => pairs.some(([a, b]) => (a === r.a && b === r.b) || (a === r.b && b === r.a))),
  contraindications: (ids) => (o.c ?? []).filter((r) => ids.includes(r.substanceId)),
});
const input = (over: any = {}) => ({ newSubstances: [2], newDrugId: 20, active: [{ drugId: 10, substances: [1] }], conditions: [], ...over });

describe('evaluate (pure)', () => {
  it('warfarin(1)+aspirin(2) major -> one drug_drug finding', () => {
    const f = evaluate(input(), rules({ i: [{ id: 7, a: 1, b: 2, severity: 'major', source: 'demo', aName: 'warfarin', bName: 'aspirin' }] }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: 'drug_drug', severity: 'major', drugA: 20, drugB: 10, interactionId: 7, source: 'demo' });
    expect(f[0]!.message).toContain('warfarin + aspirin');
    expect(f[0]!.fingerprint).toMatch(/^[0-9a-f]{16}$/);
  });
  it('same substance in new and active drug -> duplication moderate', () => {
    const f = evaluate(input({ newSubstances: [1] }), rules());
    expect(f).toEqual([expect.objectContaining({ kind: 'duplication', severity: 'moderate', drugA: 20, drugB: 10 })]);
  });
  it('condition N18.3 + contraindication N18 -> drug_condition major; N1 must NOT match N18', () => {
    const c = [{ id: 3, substanceId: 2, conditionCode: 'N18', severity: 'major', source: 'demo', note: 'x' }];
    const hit = evaluate(input({ active: [], conditions: ['N18.3'] }), rules({ c }));
    expect(hit).toEqual([expect.objectContaining({ kind: 'drug_condition', severity: 'major', contraId: 3 })]);
    expect(evaluate(input({ active: [], conditions: ['N1'] }), rules({ c }))).toEqual([]);
    expect(evaluate(input({ active: [], conditions: ['N19'] }), rules({ c }))).toEqual([]);
    expect(evaluate(input({ active: [], conditions: ['n18'] }), rules({ c }))).toHaveLength(1);
  });
  it('no rules -> []', () => expect(evaluate(input(), rules())).toEqual([]));
  it('sorted major -> minor, unknown kept and last (BR-04)', () => {
    const i = [
      { id: 1, a: 1, b: 2, severity: 'minor', source: 's' },
      { id: 2, a: 2, b: 3, severity: 'unknown', source: 's' },
      { id: 3, a: 2, b: 4, severity: 'major', source: 's' },
      { id: 4, a: 2, b: 5, severity: 'moderate', source: 's' },
    ];
    const f = evaluate(
      input({ active: [{ drugId: 10, substances: [1] }, { drugId: 11, substances: [3] }, { drugId: 12, substances: [4] }, { drugId: 13, substances: [5] }] }),
      rules({ i }),
    );
    expect(f.map((x) => x.severity)).toEqual(['major', 'moderate', 'minor', 'unknown']);
  });
  it('pair order independent: rule stored (1,2) matches new=2/active=1 and new=1/active=2', () => {
    const i = [{ id: 1, a: 1, b: 2, severity: 'major', source: 's' }];
    expect(evaluate(input(), rules({ i }))).toHaveLength(1);
    expect(evaluate(input({ newSubstances: [1], active: [{ drugId: 10, substances: [2] }] }), rules({ i }))).toHaveLength(1);
  });
  it('multiple sources for one pair collapse to the highest severity with merged sources', () => {
    const i = [
      { id: 1, a: 1, b: 2, severity: 'minor', source: 'ddinter' },
      { id: 2, a: 1, b: 2, severity: 'major', source: 'manual' },
    ];
    const f = evaluate(input(), rules({ i }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'major', source: 'manual+ddinter' });
  });
  it('multi-substance drugs: every cross pair is checked once', () => {
    const calls: any[] = [];
    const lookup: RuleLookup = { interactions: (p) => (calls.push(p), []), contraindications: () => [] };
    evaluate({ newSubstances: [1, 2], newDrugId: 9, active: [{ drugId: 8, substances: [3, 4] }], conditions: [] }, lookup);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toHaveLength(4);
  });
  it('same interaction through two active drugs yields a finding per drug', () => {
    const i = [{ id: 1, a: 1, b: 2, severity: 'major', source: 's' }];
    const f = evaluate(input({ active: [{ drugId: 10, substances: [1] }, { drugId: 11, substances: [1] }] }), rules({ i }));
    expect(f.map((x) => x.drugB).sort()).toEqual([10, 11]);
  });
});

describe('cacheKey', () => {
  it('independent of order, changes with dataVersion and conditions', () => {
    expect(cacheKey(['b', 'a'], ['N18', 'I10'], 'v1')).toBe(cacheKey(['a', 'b'], ['I10', 'n18'], 'v1'));
    expect(cacheKey(['a'], [], 'v1')).not.toBe(cacheKey(['a'], [], 'v2'));
    expect(cacheKey(['a'], [], 'v1')).not.toBe(cacheKey(['a'], ['N18'], 'v1'));
  });
});
