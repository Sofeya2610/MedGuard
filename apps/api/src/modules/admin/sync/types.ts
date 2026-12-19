export type SyncStats = {
  added: number;
  updated: number;
  /** rows not written: unchanged, unmatched or invalid */
  skipped: number;
  invalid: number;
  unmatchedNames: string[];
  /** % of distinct source drug names that matched a local substance */
  coveragePercent: number;
};
