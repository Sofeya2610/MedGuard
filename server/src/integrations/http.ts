/** Minimal outbound HTTP helper: host allow-list (SSRF rule), timeout, fixed User-Agent. */
export class HostNotAllowedError extends Error {}

export type SafeHttpOptions = {
  allowedHosts: string[];
  timeoutMs: number;
  fetchImpl?: typeof fetch;
};

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export class SafeHttp {
  constructor(private readonly o: SafeHttpOptions) {}

  private check(url: string): URL {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new HostNotAllowedError(`invalid url`);
    }
    if (!this.o.allowedHosts.includes(u.hostname)) throw new HostNotAllowedError(`host not allowed: ${u.hostname}`);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.has(u.hostname)))
      throw new HostNotAllowedError(`protocol not allowed: ${u.protocol}`);
    return u;
  }

  async request(url: string, init: RequestInit = {}): Promise<Response> {
    const u = this.check(url);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs);
    try {
      return await (this.o.fetchImpl ?? fetch)(u, {
        ...init,
        redirect: 'error',
        signal: init.signal ? AbortSignal.any([ctrl.signal, init.signal]) : ctrl.signal,
        headers: { 'User-Agent': 'MedGuard-Course/1.0', Accept: 'application/json', ...(init.headers as any) },
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async getJson<T = any>(url: string): Promise<T> {
    const r = await this.request(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()) as T;
  }
}

export function hostOf(url: string): string {
  return new URL(url).hostname;
}
