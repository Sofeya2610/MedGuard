import type { MaxSeverity, Severity } from './enums.js';

const RANK: Record<Severity, number> = { major: 3, moderate: 2, minor: 1, unknown: 0 };

/** Highest severity wins (BR-04). Order: major > moderate > minor > unknown; empty list -> 'none'. */
export function maxSeverity(xs: Severity[]): MaxSeverity {
  if (xs.length === 0) return 'none';
  return xs.reduce((best, s) => (RANK[s] > RANK[best] ? s : best));
}

export function severityRank(s: Severity): number {
  return RANK[s];
}

export function compareSeverityDesc(a: Severity, b: Severity): number {
  return RANK[b] - RANK[a];
}
