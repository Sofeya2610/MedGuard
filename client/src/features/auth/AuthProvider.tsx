import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { http, refreshSession, setSessionExpiredHandler, toProblem } from '@/shared/api/http';
import { tokenStore } from '@/shared/api/tokenStore';
import type { LoginResponse, SessionUser } from '@/shared/api/types';
import { useI18n } from '@/i18n';

type Status = 'loading' | 'authenticated' | 'anonymous';
type AuthCtx = {
  status: Status;
  user: SessionUser | null;
  login: (email: string, password: string) => Promise<SessionUser>;
  logout: () => Promise<void>;
  setUser: (u: SessionUser) => void;
};

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { setLocale } = useI18n();
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUserState] = useState<SessionUser | null>(null);

  const setUser = useCallback((u: SessionUser) => setUserState(u), []);

  const clear = useCallback(() => {
    tokenStore.set(null);
    setUserState(null);
    setStatus('anonymous');
    qc.clear();
  }, [qc]);

  useEffect(() => {
    setSessionExpiredHandler(clear);
    let cancelled = false;
    // restore the session from the HttpOnly refresh cookie
    // a rate-limited (429) or offline refresh is not a logout: retry a few times before giving up
    const restore = async (attempt: number): Promise<void> => {
      try {
        const r = await refreshSession();
        if (cancelled) return;
        setUserState(r.user as SessionUser);
        setStatus('authenticated');
      } catch (e) {
        if (cancelled) return;
        const s = toProblem(e).status;
        if ((s === 429 || s === 0) && attempt < 3) {
          await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)));
          return restore(attempt + 1);
        }
        setStatus('anonymous');
      }
    };
    void restore(0);
    return () => {
      cancelled = true;
    };
  }, [clear]);

  const login = useCallback(
    async (email: string, password: string) => {
      const { data } = await http.post<LoginResponse>('/auth/login', { email, password });
      tokenStore.set(data.accessToken);
      setUserState(data.user);
      setStatus('authenticated');
      if (data.user.locale) setLocale(data.user.locale);
      return data.user;
    },
    [setLocale],
  );

  const logout = useCallback(async () => {
    try {
      await http.post('/auth/logout');
    } finally {
      clear();
    }
  }, [clear]);

  const value = useMemo(() => ({ status, user, login, logout, setUser }), [status, user, login, logout, setUser]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}

export function homeFor(role: SessionUser['role'] | undefined): string {
  if (role === 'admin') return '/admin/sync';
  if (role === 'caregiver') return '/care';
  return '/today';
}
