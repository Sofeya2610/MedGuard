import { SafeHttp } from './http.js';

export interface RxNormClient {
  approximateTerm(term: string): Promise<{ rxcui: string; name: string; score: number } | null>;
  atcFor(rxcui: string): Promise<string | null>;
}

/**
 * RxNav REST client. Response shapes VERIFIED against the live service on 2026-12-19:
 *  - approximateTerm.json -> approximateGroup.candidate[] {rxcui, rxaui, score (NOT 0..100, e.g. "10.37"), rank, name?, source}
 *    (no candidate at all for unknown terms);
 *  - rxcui/{id}/properties.json -> properties.name;
 *  - rxclass/class/byRxcui.json?relaSource=ATC -> rxclassDrugInfoList.rxclassDrugInfo[].rxclassMinConceptItem.classId (ATC levels 1-4).
 */
export function createRxNormClient(opts: { baseUrl: string; http: SafeHttp; maxPerSecond?: number }): RxNormClient {
  const base = opts.baseUrl.replace(/\/$/, '');
  const minGap = 1000 / (opts.maxPerSecond ?? 10);
  let next = 0;
  async function throttle() {
    const now = Date.now();
    const wait = Math.max(0, next - now);
    next = Math.max(now, next) + minGap;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  return {
    async approximateTerm(term) {
      await throttle();
      const j = await opts.http.getJson(`${base}/approximateTerm.json?term=${encodeURIComponent(term)}&maxEntries=1`);
      const cands: any[] = j?.approximateGroup?.candidate ?? [];
      const c = cands.find((x) => x?.rxcui && x?.name) ?? cands[0];
      if (!c?.rxcui) return null;
      let name: string | undefined = c.name;
      if (!name) {
        await throttle();
        try {
          const p = await opts.http.getJson(`${base}/rxcui/${encodeURIComponent(c.rxcui)}/properties.json`);
          name = p?.properties?.name;
        } catch {
          /* name is optional */
        }
      }
      return { rxcui: String(c.rxcui), name: name ?? term, score: Number(c.score) || 0 };
    },
    async atcFor(rxcui) {
      await throttle();
      const j = await opts.http.getJson(`${base}/rxclass/class/byRxcui.json?rxcui=${encodeURIComponent(rxcui)}&relaSource=ATC`);
      const ids: string[] = (j?.rxclassDrugInfoList?.rxclassDrugInfo ?? [])
        .map((x: any) => x?.rxclassMinConceptItem?.classId)
        .filter(Boolean);
      // RxClass returns ATC levels 1-4; keep the most specific class
      return ids.length ? ids.sort((a, b) => b.length - a.length)[0]! : null;
    },
  };
}
