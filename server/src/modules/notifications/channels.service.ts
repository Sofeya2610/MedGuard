import { randomUUID } from 'node:crypto';
import type { AppDeps } from '../../core/deps.js';
import { HttpError } from '../../core/errors.js';
import { audit } from '../../core/audit.js';
import { consumeOneTimeToken, createOneTimeToken } from '../auth/tokens.js';
import { applyUserAction } from '../adherence/intake.service.js';

const EMAIL_VERIFY_TTL = 24 * 3600_000;
const TELEGRAM_CODE_TTL = 10 * 60_000;

export function channelDto(c: any) {
  return {
    id: c.id,
    type: c.type as 'email' | 'push' | 'telegram',
    address: c.type === 'push' ? safeHost(c.address) : c.address,
    verified: Boolean(c.verified),
    enabled: Boolean(c.enabled),
    quietFrom: c.quiet_from ?? null,
    quietTo: c.quiet_to ?? null,
  };
}
function safeHost(endpoint: string) {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return 'push';
  }
}

export class ChannelService {
  constructor(private readonly d: AppDeps) {}

  list(userId: string) {
    return (this.d.db.prepare('SELECT * FROM notification_channels WHERE user_id=? ORDER BY created_at, rowid').all(userId) as any[]).map(channelDto);
  }

  private own(userId: string, id: string) {
    const c = this.d.db.prepare('SELECT * FROM notification_channels WHERE id=? AND user_id=?').get(id, userId) as any;
    if (!c) throw new HttpError(404, 'not_found', 'Channel not found');
    return c;
  }

  async addEmail(userId: string, address: string, quiet: { quietFrom?: string; quietTo?: string }) {
    const { db, clock, config, mailer } = this.d;
    const dup = db.prepare("SELECT 1 FROM notification_channels WHERE user_id=? AND type='email' AND address=?").get(userId, address);
    if (dup) throw new HttpError(409, 'channel_exists', 'This email channel already exists');
    const id = randomUUID();
    db.prepare(
      `INSERT INTO notification_channels(id,user_id,type,address,verified,enabled,quiet_from,quiet_to,created_at) VALUES (?,?, 'email',?,0,1,?,?,?)`,
    ).run(id, userId, address, quiet.quietFrom ?? null, quiet.quietTo ?? null, clock.now().toISOString());
    const token = createOneTimeToken(db, userId, 'verify_channel', EMAIL_VERIFY_TTL, clock.now(), { channelId: id });
    await mailer.send({
      to: address,
      subject: 'MedGuard: підтвердіть канал сповіщень',
      text: `Підтвердіть адресу для нагадувань:\n${config.appUrl}/verify-channel?token=${token}`,
    });
    audit(db, { userId, action: 'channel.add', entity: 'channel', entityId: id, payload: { type: 'email' } }, clock.now());
    return channelDto(db.prepare('SELECT * FROM notification_channels WHERE id=?').get(id));
  }

  verifyEmailChannel(token: string) {
    const r = consumeOneTimeToken(this.d.db, token, 'verify_channel', this.d.clock.now());
    if (!r?.meta?.channelId) throw new HttpError(400, 'invalid_token', 'Verification link is invalid or expired');
    this.d.db.prepare('UPDATE notification_channels SET verified=1 WHERE id=? AND user_id=?').run(r.meta.channelId, r.userId);
    return { verified: true };
  }

  subscribePush(userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string }; quietFrom?: string; quietTo?: string }) {
    const { db, clock } = this.d;
    const json = JSON.stringify({ endpoint: sub.endpoint, keys: sub.keys });
    const existing = db.prepare("SELECT id FROM notification_channels WHERE user_id=? AND type='push' AND address=?").get(userId, sub.endpoint) as any;
    let id = existing?.id as string | undefined;
    if (id) db.prepare('UPDATE notification_channels SET push_subscription=?, enabled=1, verified=1 WHERE id=?').run(json, id);
    else {
      id = randomUUID();
      db.prepare(
        `INSERT INTO notification_channels(id,user_id,type,address,push_subscription,verified,enabled,quiet_from,quiet_to,created_at)
         VALUES (?,?, 'push',?,?,1,1,?,?,?)`,
      ).run(id, userId, sub.endpoint, json, sub.quietFrom ?? null, sub.quietTo ?? null, clock.now().toISOString());
    }
    audit(db, { userId, action: 'channel.push_subscribe', entity: 'channel', entityId: id }, clock.now());
    return channelDto(db.prepare('SELECT * FROM notification_channels WHERE id=?').get(id));
  }

  patch(userId: string, id: string, body: { enabled?: boolean; quietFrom?: string | null; quietTo?: string | null }) {
    this.own(userId, id);
    const { db } = this.d;
    if (body.enabled !== undefined) db.prepare('UPDATE notification_channels SET enabled=? WHERE id=?').run(body.enabled ? 1 : 0, id);
    if (body.quietFrom !== undefined) db.prepare('UPDATE notification_channels SET quiet_from=? WHERE id=?').run(body.quietFrom, id);
    if (body.quietTo !== undefined) db.prepare('UPDATE notification_channels SET quiet_to=? WHERE id=?').run(body.quietTo, id);
    return channelDto(this.own(userId, id));
  }

  remove(userId: string, id: string) {
    this.own(userId, id);
    this.d.db.prepare('DELETE FROM notification_channels WHERE id=?').run(id);
    audit(this.d.db, { userId, action: 'channel.remove', entity: 'channel', entityId: id }, this.d.clock.now());
  }

  /** `botUrl` opens the bot with the code filled in; null when the bot is off or its name could not be read. */
  async telegramLinkCode(userId: string) {
    const { telegram } = this.d.config;
    const enabled = telegram.mode !== 'off' && Boolean(telegram.botToken);
    const bot = enabled ? await this.d.telegram.botUsername?.().catch(() => undefined) : undefined;
    const code = createOneTimeToken(this.d.db, userId, 'telegram_link', TELEGRAM_CODE_TTL, this.d.clock.now());
    return {
      enabled,
      botUrl: bot ? `https://t.me/${bot}?start=${code}` : null,
      code,
      expiresAt: new Date(this.d.clock.now().getTime() + TELEGRAM_CODE_TTL).toISOString(),
      instruction: `Надішліть боту команду /start ${code}`,
    };
  }

  /** Handles one Telegram update (webhook or polling). Dedupes by update_id; binds chat on `/start CODE`. */
  async handleTelegramUpdate(update: any): Promise<void> {
    const { db, clock } = this.d;
    const uid = Number(update?.update_id);
    if (!Number.isSafeInteger(uid)) return;
    const fresh = db.prepare('INSERT OR IGNORE INTO telegram_updates(update_id,received_at) VALUES (?,?)').run(uid, clock.now().toISOString()).changes;
    if (!fresh) return; // replayed
    const cb = update.callback_query;
    if (cb?.data) {
      if (cb.id) await this.d.telegram.answerCallback?.(String(cb.id)).catch(() => undefined);
      // inline button from a reminder: take:<eventId> | snooze:<eventId>:<10|30|60>
      const chat = String(cb.message?.chat?.id ?? cb.from?.id ?? '');
      const m = /^(take|snooze):([0-9a-f-]{36})(?::(10|30|60))?$/.exec(String(cb.data));
      // one chat may be linked to several accounts: act for the one that owns this dose
      const ch = db
        .prepare(
          `SELECT c.user_id FROM notification_channels c LEFT JOIN intake_events e ON e.id=? AND e.patient_id=c.user_id
           WHERE c.type='telegram' AND c.address=? AND c.verified=1 AND c.enabled=1 ORDER BY e.id IS NULL LIMIT 1`,
        )
        .get(m?.[2] ?? null, chat) as any;
      if (ch && m) {
        let reply: string;
        try {
          applyUserAction(this.d, ch.user_id, m[2]!, m[1] as 'take' | 'snooze', { minutes: m[3] ? (Number(m[3]) as 10 | 30 | 60) : undefined });
          reply = m[1] === 'take' ? '✅ Прийом відзначено.' : `⏰ Відкладено на ${m[3] ?? 30} хв.`;
        } catch (e: any) {
          reply = e?.status === 409 ? 'Цей прийом уже закрито.' : 'Не вдалося виконати дію.';
        }
        await this.d.telegram.sendMessage(chat, reply).catch(() => undefined);
      }
      return;
    }
    const text: string | undefined = update.message?.text;
    const chatId = update.message?.chat?.id;
    if (typeof text === 'string' && chatId !== undefined) {
      const m = /^\/start\s+([A-Za-z0-9]{6,20})$/.exec(text.trim());
      if (m) {
        const r = consumeOneTimeToken(db, m[1]!.toUpperCase(), 'telegram_link', clock.now());
        if (r) {
          db.prepare(
            `INSERT INTO notification_channels(id,user_id,type,address,verified,enabled,created_at) VALUES (?,?, 'telegram',?,1,1,?)
             ON CONFLICT(user_id,type,address) DO UPDATE SET verified=1, enabled=1`,
          ).run(randomUUID(), r.userId, String(chatId), clock.now().toISOString());
          audit(db, { userId: r.userId, action: 'channel.telegram_linked' }, clock.now());
          await this.d.telegram.sendMessage(String(chatId), 'MedGuard: Telegram підключено. Нагадування надходитимуть сюди.').catch(() => undefined);
        } else {
          await this.d.telegram.sendMessage(String(chatId), 'Код недійсний або прострочений. Створіть новий у налаштуваннях MedGuard.').catch(() => undefined);
        }
      } else if (/^\/start\b/.test(text.trim())) {
        await this.d.telegram
          .sendMessage(String(chatId), 'Щоб підключити нагадування, відкрийте в MedGuard «Налаштування → Нагадування» і натисніть «Підключити Telegram».')
          .catch(() => undefined);
      }
    }
  }
}
