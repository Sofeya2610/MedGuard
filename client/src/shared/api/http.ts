import axios, { AxiosError, type AxiosRequestConfig } from 'axios';
import { tokenStore } from './tokenStore';

export type Problem = {
  type?: string;
  title?: string;
  status: number;
  detail?: string;
  code?: string;
  errors?: { path: string; message: string }[];
  [k: string]: unknown;
};

export const http = axios.create({ baseURL: '/api/v1', withCredentials: true, timeout: 20_000 });

let onSessionExpired: () => void = () => {};
export function setSessionExpiredHandler(fn: () => void) {
  onSessionExpired = fn;
}

type RefreshResponse = { accessToken: string; user: unknown };
let refreshing: Promise<RefreshResponse> | null = null;

/** Single-flight refresh: concurrent 401s share one POST /auth/refresh. */
export function refreshSession(): Promise<RefreshResponse> {
  if (!refreshing) {
    refreshing = axios
      .post<RefreshResponse>('/api/v1/auth/refresh', null, { withCredentials: true })
      .then((r) => {
        tokenStore.set(r.data.accessToken);
        return r.data;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

http.interceptors.request.use((cfg) => {
  const t = tokenStore.get();
  if (t && !cfg.headers.Authorization) cfg.headers.Authorization = `Bearer ${t}`;
  return cfg;
});

http.interceptors.response.use(
  (r) => r,
  async (error: AxiosError) => {
    const cfg = error.config as (AxiosRequestConfig & { _retried?: boolean }) | undefined;
    const isAuthCall = cfg?.url?.startsWith('/auth/');
    if (error.response?.status === 401 && cfg && !cfg._retried && !isAuthCall) {
      cfg._retried = true;
      try {
        const { accessToken } = await refreshSession();
        cfg.headers = { ...(cfg.headers ?? {}), Authorization: `Bearer ${accessToken}` };
        return http.request(cfg);
      } catch {
        tokenStore.set(null);
        onSessionExpired();
      }
    }
    return Promise.reject(error);
  },
);

/** Normalises any request failure into an RFC 9457 problem object. */
export function toProblem(err: unknown): Problem {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as Problem | Blob | undefined;
    if (data && !(data instanceof Blob) && typeof data === 'object') return { ...data, status: err.response!.status };
    if (!err.response) return { status: 0, code: 'network_error' };
    return { status: err.response.status, code: 'http_error' };
  }
  return { status: 0, code: 'unknown' };
}

export function fieldErrors(p: Problem): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of p.errors ?? []) if (!out[e.path]) out[e.path] = e.message;
  return out;
}
