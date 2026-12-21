/** data_version looks like 'source@YYYY-MM-DD#n'. */
export function parseDataVersion(v: string): { source: string; date: string | null; revision: string | null } {
  const m = /^(.*?)@(\d{4}-\d{2}-\d{2})#(\d+)$/.exec(v);
  if (!m) return { source: v, date: null, revision: null };
  return { source: m[1]!, date: m[2]!, revision: m[3]! };
}
