import { createHash } from 'node:crypto';
import { compareSeverityDesc, type Finding, type Severity } from '@medguard/shared';

export type InteractionRule = {
  id: number;
  a: number;
  b: number;
  severity: Severity;
  mechanism?: string;
  recommendation?: string;
  source: string;
  aName?: string;
  bName?: string;
};
export type ContraRule = {
  id: number;
  substanceId: number;
  conditionCode: string;
  severity: Severity;
  note?: string;
  source: string;
  substanceName?: string;
};
export type RuleLookup = {
  interactions(pairs: [number, number][]): InteractionRule[];
  contraindications(substanceIds: number[]): ContraRule[];
};

export type EvaluateInput = {
  newSubstances: number[];
  newDrugId: number;
  active: { drugId: number; substances: number[] }[];
  conditions: string[];
};

const normCode = (c: string) => c.replace(/[.\s]/g, '').toUpperCase();
const pairKey = (a: number, b: number) => `${Math.min(a, b)}:${Math.max(a, b)}`;

export function fingerprint(parts: (string | number | undefined)[]): string {
  return createHash('sha256').update(parts.map((p) => p ?? '').join('|')).digest('hex').slice(0, 16);
}

/**
 * PURE compatibility evaluation (ADR-08): no I/O besides the injected RuleLookup.
 * Highest severity wins (BR-04); `unknown` rules are kept and listed last.
 */
export function evaluate(input: EvaluateInput, rules: RuleLookup): Finding[] {
  const out: Finding[] = [];
  const newSubs = [...new Set(input.newSubstances)];

  // 1. drug <-> drug pairs and duplications
  const pairs = new Map<string, [number, number]>();
  const drugsByPair = new Map<string, Set<number>>();
  for (const act of input.active) {
    const shared = newSubs.filter((s) => act.substances.includes(s));
    if (shared.length) {
      out.push({
        kind: 'duplication',
        severity: 'moderate',
        drugA: input.newDrugId,
        drugB: act.drugId,
        message: 'Дублювання діючої речовини: обидва препарати містять однакову речовину — ризик передозування.',
        recommendation: 'Обговоріть із лікарем, чи потрібні обидва препарати.',
        source: 'medguard-engine',
        fingerprint: fingerprint(['dup', Math.min(input.newDrugId, act.drugId), Math.max(input.newDrugId, act.drugId), shared.join(',')]),
      });
    }
    for (const n of newSubs) {
      for (const s of new Set(act.substances)) {
        if (n === s) continue;
        const k = pairKey(n, s);
        if (!pairs.has(k)) pairs.set(k, [Math.min(n, s), Math.max(n, s)]);
        (drugsByPair.get(k) ?? drugsByPair.set(k, new Set()).get(k)!).add(act.drugId);
      }
    }
  }
  if (pairs.size) {
    // group rows per pair: the highest severity wins, sources are merged
    const byPair = new Map<string, InteractionRule[]>();
    for (const r of rules.interactions([...pairs.values()])) {
      const k = pairKey(r.a, r.b);
      (byPair.get(k) ?? byPair.set(k, []).get(k)!).push(r);
    }
    for (const [k, rows] of byPair) {
      rows.sort((x, y) => compareSeverityDesc(x.severity, y.severity) || x.id - y.id);
      const best = rows[0]!;
      const source = [...new Set(rows.map((r) => r.source))].join('+');
      const names = best.aName && best.bName ? `${best.aName} + ${best.bName}` : `#${best.a} + #${best.b}`;
      for (const drugId of drugsByPair.get(k) ?? []) {
        out.push({
          kind: 'drug_drug',
          severity: best.severity,
          drugA: input.newDrugId,
          drugB: drugId,
          interactionId: best.id,
          message: `Можлива взаємодія: ${names}.`,
          mechanism: best.mechanism,
          recommendation: best.recommendation,
          source,
          fingerprint: fingerprint(['dd', best.id, Math.min(input.newDrugId, drugId), Math.max(input.newDrugId, drugId)]),
        });
      }
    }
  }

  // 2. drug <-> condition (ICD-10 prefix: condition N18.3 matches rule N18, but N1 does not)
  const conds = [...new Set(input.conditions.map(normCode).filter(Boolean))];
  if (conds.length && newSubs.length) {
    const seen = new Set<number>();
    for (const c of rules.contraindications(newSubs)) {
      if (seen.has(c.id)) continue;
      const rule = normCode(c.conditionCode);
      if (!conds.some((u) => u.startsWith(rule))) continue;
      seen.add(c.id);
      out.push({
        kind: 'drug_condition',
        severity: c.severity,
        drugA: input.newDrugId,
        contraId: c.id,
        message: `Застереження щодо стану (${c.conditionCode})${c.substanceName ? `: ${c.substanceName}` : ''}.${c.note ? ` ${c.note}` : ''}`,
        source: c.source,
        fingerprint: fingerprint(['dc', c.id, input.newDrugId]),
      });
    }
  }

  return out.sort(
    (x, y) => compareSeverityDesc(x.severity, y.severity) || x.kind.localeCompare(y.kind) || (x.drugB ?? 0) - (y.drugB ?? 0),
  );
}

/** Order-independent cache key; includes the dataset version so a data update invalidates everything. */
export function cacheKey(parts: (number | string)[], conditions: string[], dataVersion: string): string {
  const a = parts.map(String).sort();
  const c = conditions.map(normCode).sort();
  return createHash('sha256').update(JSON.stringify([a, c, dataVersion])).digest('hex');
}
