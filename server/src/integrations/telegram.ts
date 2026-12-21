import type { Config } from '../config.js';
import { SafeHttp } from './http.js';

export interface TelegramClient {
  sendMessage(
    chatId: string,
    text: string,
    buttons?: { text: string; callbackData: string }[],
  ): Promise<{ messageId: string }>;
  getUpdates?(offset: number): Promise<any[]>;
}

export function createTelegramClient(cfg: Config, http = new SafeHttp({ allowedHosts: ['api.telegram.org'], timeoutMs: cfg.externalHttpTimeoutMs })): TelegramClient {
  const token = cfg.telegram.botToken;
  const base = `https://api.telegram.org/bot${token}`;
  async function call(method: string, body: object): Promise<any> {
    if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not configured');
    const r = await http.request(`${base}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(`Telegram ${method} failed: ${r.status} ${j?.description ?? ''}`);
    return j.result;
  }
  return {
    async sendMessage(chatId, text, buttons) {
      const res = await call('sendMessage', {
        chat_id: chatId,
        text,
        ...(buttons?.length
          ? { reply_markup: { inline_keyboard: [buttons.map((b) => ({ text: b.text, callback_data: b.callbackData }))] } }
          : {}),
      });
      return { messageId: String(res.message_id) };
    },
    async getUpdates(offset) {
      return call('getUpdates', { offset, timeout: 0 });
    },
  };
}
