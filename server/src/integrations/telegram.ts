import type { Config } from '../config.js';
import { SafeHttp } from './http.js';
import { PermanentDeliveryError } from './webpush.js';

export interface TelegramClient {
  sendMessage(
    chatId: string,
    text: string,
    buttons?: { text: string; callbackData: string }[],
  ): Promise<{ messageId: string }>;
  /** Waits up to `timeoutSec` for new updates; asking from `offset` confirms every earlier update. */
  getUpdates?(offset: number, opts?: { timeoutSec?: number; signal?: AbortSignal }): Promise<any[]>;
  /** Bot name without "@"; remembered after the first successful answer. */
  botUsername?(): Promise<string>;
  /** Telegram refuses getUpdates while a webhook is set. */
  deleteWebhook?(): Promise<void>;
  /** Stops the loading indicator on a pressed inline button. */
  answerCallback?(callbackId: string): Promise<void>;
}

/** Longest time a single getUpdates request waits on Telegram's side. */
export const LONG_POLL_SECONDS = 25;

export class TelegramApiError extends Error {
  constructor(method: string, readonly status: number, description: string) {
    super(`Telegram ${method} failed: ${status} ${description}`);
  }
}

const HOSTS = ['api.telegram.org'];

export function createTelegramClient(
  cfg: Config,
  http = new SafeHttp({ allowedHosts: HOSTS, timeoutMs: cfg.externalHttpTimeoutMs }),
  pollHttp = new SafeHttp({ allowedHosts: HOSTS, timeoutMs: LONG_POLL_SECONDS * 1000 + 10_000 }),
): TelegramClient {
  const token = cfg.telegram.botToken;
  const base = `https://api.telegram.org/bot${token}`;
  let username: string | undefined;
  async function call(method: string, body: object, via = http, signal?: AbortSignal): Promise<any> {
    if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not configured');
    const r = await via.request(`${base}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new TelegramApiError(method, r.status, j?.description ?? '');
    return j.result;
  }
  return {
    async sendMessage(chatId, text, buttons) {
      try {
        const res = await call('sendMessage', {
          chat_id: chatId,
          text,
          ...(buttons?.length
            ? { reply_markup: { inline_keyboard: [buttons.map((b) => ({ text: b.text, callback_data: b.callbackData }))] } }
            : {}),
        });
        return { messageId: String(res.message_id) };
      } catch (e) {
        // the person blocked the bot or deleted the account: retrying cannot help
        if (e instanceof TelegramApiError && e.status === 403) throw new PermanentDeliveryError(e.message);
        throw e;
      }
    },
    async getUpdates(offset, opts = {}) {
      return call('getUpdates', { offset, timeout: opts.timeoutSec ?? 0, allowed_updates: ['message', 'callback_query'] }, pollHttp, opts.signal);
    },
    async botUsername() {
      username ??= String((await call('getMe', {})).username);
      return username;
    },
    async deleteWebhook() {
      await call('deleteWebhook', {});
    },
    async answerCallback(callbackId) {
      await call('answerCallbackQuery', { callback_query_id: callbackId });
    },
  };
}
