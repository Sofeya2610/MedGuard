import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, FakeTelegram, makeEvent } from '../../test/helpers.js';
import { TelegramApiError } from '../integrations/telegram.js';
import { TelegramPoller } from './telegram-poller.js';

/** Telegram as the poller sees it: batches in order, then a long poll that waits until it is aborted. */
class ScriptedTelegram extends FakeTelegram {
  offsets: number[] = [];
  webhookDeleted = 0;
  constructor(private script: (any[] | Error)[]) {
    super();
  }
  async deleteWebhook() {
    this.webhookDeleted++;
  }
  async botUsername() {
    return 'medguard_bot';
  }
  async getUpdates(offset: number, o?: { signal?: AbortSignal }): Promise<any[]> {
    this.offsets.push(offset);
    const next = this.script.shift();
    if (next instanceof Error) throw next;
    if (next) return next;
    return new Promise((_r, reject) => o?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
  }
}

const env = { TELEGRAM_MODE: 'polling', TELEGRAM_BOT_TOKEN: '1:x' };
let poller: TelegramPoller | undefined;
afterEach(async () => poller?.stop());

function setup(script: (any[] | Error)[], e: Record<string, string> = env) {
  const telegram = new ScriptedTelegram(script);
  const ctx = createTestApp({ telegram }, { env: e, seed: true });
  const waits: number[] = [];
  poller = new TelegramPoller(ctx.deps, { sleep: async (ms) => void waits.push(ms) });
  return { ctx, telegram, waits, poller };
}
const msg = (id: number, text: string, chat = 4242) => ({ update_id: id, message: { text, chat: { id: chat } } });

describe('Telegram polling', () => {
  it('links a chat from /start CODE and confirms the update by moving the offset', async () => {
    const script: any[] = [];
    const s = setup(script);
    const u = await s.ctx.login('p@x.com');
    const { body } = await u.agent.post('/api/v1/channels/telegram/link-code');
    script.push([msg(10, `/start ${body.code}`)]);
    s.poller.start();
    await vi.waitFor(() => expect(s.telegram.offsets).toEqual([0, 11]));
    expect(s.ctx.deps.db.prepare("SELECT user_id, address FROM notification_channels WHERE type='telegram' AND user_id=?").all(u.id)).toEqual([{ user_id: u.id, address: '4242' }]);
    expect(s.telegram.webhookDeleted).toBe(1);
  });

  it('marks a dose as taken from the button in the message', async () => {
    const script: any[] = [];
    const s = setup(script);
    const u = await s.ctx.login('p@x.com');
    const { body } = await u.agent.post('/api/v1/channels/telegram/link-code');
    const { eventId } = makeEvent(s.ctx, u.id, { plannedAt: s.ctx.deps.clock.now().toISOString() });
    script.push([msg(1, `/start ${body.code}`), { update_id: 2, callback_query: { id: 'cb', data: `take:${eventId}`, message: { chat: { id: 4242 } } } }]);
    s.poller.start();
    await vi.waitFor(() => expect(s.telegram.offsets).toEqual([0, 3]));
    expect((s.ctx.deps.db.prepare('SELECT status FROM intake_events WHERE id=?').get(eventId) as any).status).toBe('taken');
  });

  it('keeps polling after a network failure, waiting longer each time', async () => {
    const s = setup([new Error('fetch failed'), new Error('fetch failed'), [msg(1, 'hi')]]);
    s.poller.start();
    await vi.waitFor(() => expect(s.telegram.offsets).toEqual([0, 0, 0, 2]));
    expect(s.waits).toEqual([1000, 2000]);
  });

  it('one broken update does not block the next ones', async () => {
    const s = setup([[{ update_id: 1, message: null, callback_query: { data: 'x', get message() { throw new Error('boom'); } } }, msg(2, 'hi')]]);
    s.poller.start();
    await vi.waitFor(() => expect(s.telegram.offsets).toEqual([0, 3]));
  });

  it('stops for good when Telegram rejects the token', async () => {
    const s = setup([new TelegramApiError('getUpdates', 401, 'Unauthorized')]);
    s.poller.start();
    await s.poller.done;
    expect(s.telegram.offsets).toEqual([0]);
    expect(s.waits).toEqual([]);
  });

  it('stop() ends a waiting long poll', async () => {
    const s = setup([]);
    s.poller.start();
    await vi.waitFor(() => expect(s.telegram.offsets).toEqual([0]));
    await s.poller.stop();
    expect(s.telegram.offsets).toEqual([0]);
  });

  it.each([
    ['mode off', { TELEGRAM_MODE: 'off', TELEGRAM_BOT_TOKEN: '1:x' }],
    ['webhook mode', { TELEGRAM_MODE: 'webhook', TELEGRAM_BOT_TOKEN: '1:x' }],
    ['no token', { TELEGRAM_MODE: 'polling' }],
  ])('does not start: %s', async (_n, e) => {
    const s = setup([], e as any);
    s.poller.start();
    await s.poller.done;
    expect(s.telegram.offsets).toEqual([]);
  });
});
