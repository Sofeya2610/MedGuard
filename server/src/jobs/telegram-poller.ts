import { setTimeout as delay } from 'node:timers/promises';
import type { AppDeps } from '../core/deps.js';
import { LONG_POLL_SECONDS, TelegramApiError } from '../integrations/telegram.js';
import { ChannelService } from '../modules/notifications/channels.service.js';

const MAX_BACKOFF_MS = 30_000;
type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;
const realSleep: Sleep = (ms, signal) => delay(ms, undefined, { signal }).catch(() => undefined);

/**
 * TELEGRAM_MODE=polling: the server asks Telegram for updates itself, so the bot works without a public address.
 * Exactly one process may poll a bot; a second one gets 409 from Telegram.
 */
export class TelegramPoller {
  /** Settles when the loop has ended. */
  done: Promise<void> = Promise.resolve();
  private ctrl: AbortController | undefined;
  private readonly channels: ChannelService;
  private readonly sleep: Sleep;

  constructor(private readonly d: AppDeps, o: { sleep?: Sleep } = {}) {
    this.channels = new ChannelService(d);
    this.sleep = o.sleep ?? realSleep;
  }

  start(): void {
    const { config, logger } = this.d;
    if (this.ctrl || config.telegram.mode !== 'polling') return;
    if (!config.telegram.botToken) {
      logger.warn('TELEGRAM_MODE=polling but TELEGRAM_BOT_TOKEN is empty: the Telegram bot is not running');
      return;
    }
    this.ctrl = new AbortController();
    this.done = this.run(this.ctrl.signal);
  }

  async stop(): Promise<void> {
    this.ctrl?.abort();
    await this.done;
  }

  private async run(signal: AbortSignal): Promise<void> {
    const { telegram, logger } = this.d;
    let offset = 0;
    let failures = 0;
    let ready = false;
    while (!signal.aborted) {
      try {
        if (!ready) {
          await telegram.deleteWebhook?.();
          logger.info({ bot: await telegram.botUsername?.() }, 'Telegram bot is polling');
          ready = true;
        }
        const updates = await telegram.getUpdates!(offset, { timeoutSec: LONG_POLL_SECONDS, signal });
        failures = 0;
        for (const u of updates) {
          await this.channels.handleTelegramUpdate(u).catch((e) => logger.error({ reason: e?.message }, 'Telegram update failed'));
          offset = Math.max(offset, Number(u.update_id) + 1);
        }
      } catch (e: any) {
        if (signal.aborted) return;
        if (e instanceof TelegramApiError && (e.status === 401 || e.status === 404)) {
          logger.error({ reason: e.message }, 'Telegram rejected TELEGRAM_BOT_TOKEN: the bot is not running');
          return;
        }
        const waitMs = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** failures++);
        logger.warn({ reason: e?.message, waitMs }, 'Telegram polling failed, will retry');
        await this.sleep(waitMs, signal);
      }
    }
  }
}
