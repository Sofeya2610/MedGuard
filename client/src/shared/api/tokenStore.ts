/** Access token lives in memory only; the refresh token is an HttpOnly cookie set by the API. */
let accessToken: string | null = null;
const listeners = new Set<(t: string | null) => void>();

export const tokenStore = {
  get: () => accessToken,
  set(t: string | null) {
    accessToken = t;
    listeners.forEach((l) => l(t));
  },
  subscribe(l: (t: string | null) => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
