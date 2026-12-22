export type SyncStats = {
  added: number;
  updated: number;
  /** rows not written: unchanged, unmatched or invalid */
  skipped: number;
  invalid: number;
  /** DRLZ: raw substances, "in bulk" goods and outdated duplicates of a registration number (also counted in skipped) */
  excluded?: number;
  /** DRLZ: medicines whose composition is only partly known; checks report them as not verified */
  incomplete?: number;
  /** demo rows removed because replaceDemo was requested */
  demoRemoved?: number;
  unmatchedNames: string[];
  /** % of distinct source drug names that matched a local substance */
  coveragePercent: number;
};
