import { describe, expect, it, vi, beforeEach } from 'vitest';
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { http, setSessionExpiredHandler } from './http';
import { tokenStore } from './tokenStore';

function adapterWith(statusFor: (cfg: InternalAxiosRequestConfig) => number) {
  return async (cfg: InternalAxiosRequestConfig) => {
    const status = statusFor(cfg);
    const response = { data: { ok: status === 200 }, status, statusText: '', headers: {}, config: cfg };
    if (status >= 400) throw new AxiosError('fail', String(status), cfg, null, response as never);
    return response;
  };
}

describe('http client', () => {
  beforeEach(() => {
    tokenStore.set('expired');
    vi.restoreAllMocks();
  });

  it('two concurrent 401s trigger exactly one /auth/refresh', async () => {
    const refresh = vi.spyOn(axios, 'post').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return { data: { accessToken: 'fresh', user: {} } };
    });
    http.defaults.adapter = adapterWith((cfg) => (String(cfg.headers.Authorization) === 'Bearer fresh' ? 200 : 401));
    const [a, b] = await Promise.all([http.get('/a'), http.get('/b')]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(tokenStore.get()).toBe('fresh');
  });

  it('a failed refresh clears the session and calls the expiry handler once per request, without looping', async () => {
    vi.spyOn(axios, 'post').mockRejectedValue(new Error('401'));
    const expired = vi.fn();
    setSessionExpiredHandler(expired);
    let calls = 0;
    http.defaults.adapter = adapterWith(() => {
      calls++;
      return 401;
    });
    await expect(http.get('/x')).rejects.toBeTruthy();
    expect(calls).toBe(1);
    expect(expired).toHaveBeenCalled();
    expect(tokenStore.get()).toBeNull();
  });
});
