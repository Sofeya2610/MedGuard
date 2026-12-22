import { describe, expect, it } from 'vitest';
import { testConfig } from '../../test/helpers.js';
import { SafeHttp } from './http.js';
import { createTelegramClient, TelegramApiError } from './telegram.js';
import { PermanentDeliveryError } from './webpush.js';

type Call = { method: string; body: any; signal?: AbortSignal | null };

/** Real client over a scripted fetch: only the network is replaced. */
function client(reply: (method: string) => { status?: number; json: any }) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: URL, init: RequestInit) => {
    const method = url.pathname.split('/').pop()!;
    calls.push({ method, body: JSON.parse(String(init.body)), signal: init.signal });
    const r = reply(method);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  const cfg = testConfig({ TELEGRAM_MODE: 'polling', TELEGRAM_BOT_TOKEN: '1:secret-token' });
  const http = new SafeHttp({ allowedHosts: ['api.telegram.org'], timeoutMs: 1000, fetchImpl });
  return { tg: createTelegramClient(cfg, http, http), calls };
}

describe('Telegram client', () => {
  it('long-polls for messages and button presses from the given offset', async () => {
    const { tg, calls } = client(() => ({ json: { ok: true, result: [{ update_id: 7 }] } }));
    expect(await tg.getUpdates!(5, { timeoutSec: 25 })).toEqual([{ update_id: 7 }]);
    expect(calls[0]).toMatchObject({ method: 'getUpdates', body: { offset: 5, timeout: 25, allowed_updates: ['message', 'callback_query'] } });
  });

  it('asks Telegram for the bot name once', async () => {
    const { tg, calls } = client(() => ({ json: { ok: true, result: { username: 'medguard_bot' } } }));
    expect(await tg.botUsername!()).toBe('medguard_bot');
    expect(await tg.botUsername!()).toBe('medguard_bot');
    expect(calls).toHaveLength(1);
  });

  it('reports the status of an API error and never the token', async () => {
    const { tg } = client(() => ({ status: 401, json: { ok: false, description: 'Unauthorized' } }));
    const e: any = await tg.getUpdates!(0).catch((x) => x);
    expect(e).toBeInstanceOf(TelegramApiError);
    expect(e.status).toBe(401);
    expect(e.message).not.toContain('secret-token');
  });

  it('a blocked bot is a permanent delivery error', async () => {
    const { tg } = client(() => ({ status: 403, json: { ok: false, description: 'Forbidden: bot was blocked by the user' } }));
    await expect(tg.sendMessage('1', 'x')).rejects.toBeInstanceOf(PermanentDeliveryError);
  });
});

describe('SafeHttp', () => {
  it('a caller can abort a request that is still waiting', async () => {
    const fetchImpl = ((_u: URL, init: RequestInit) =>
      new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))) as unknown as typeof fetch;
    const http = new SafeHttp({ allowedHosts: ['a.example'], timeoutMs: 60_000, fetchImpl });
    const ctrl = new AbortController();
    const p = http.request('https://a.example/', { signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toThrow('aborted');
  }, 1000);
});
