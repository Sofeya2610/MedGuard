import { SafeHttp } from './http.js';

export interface OpenFdaClient {
  /** Text of the "drug_interactions" label section for an INN, or null when not found. */
  interactionsText(inn: string): Promise<string | null>;
}

export function createOpenFdaClient(opts: { http: SafeHttp; apiKey?: string; baseUrl?: string }): OpenFdaClient {
  const base = opts.baseUrl ?? 'https://api.fda.gov';
  return {
    async interactionsText(inn) {
      const safe = inn.replace(/[^\p{L}\p{N} -]/gu, ' ').trim();
      if (!safe) return null;
      const q = encodeURIComponent(`openfda.generic_name:"${safe}" AND _exists_:drug_interactions`);
      const key = opts.apiKey ? `&api_key=${encodeURIComponent(opts.apiKey)}` : '';
      const r = await opts.http.request(`${base}/drug/label.json?search=${q}&limit=1${key}`);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j: any = await r.json();
      const t = j?.results?.[0]?.drug_interactions;
      return Array.isArray(t) && t.length ? String(t.join('\n\n')) : null;
    },
  };
}
