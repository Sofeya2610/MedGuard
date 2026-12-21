// web-push 4 is ESM-only with named exports (no default export in native Node ESM)
import * as webpush from 'web-push';
import type { Config } from '../config.js';

export class PermanentDeliveryError extends Error {}

export interface PushSender {
  send(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: object): Promise<void>;
}

export function createPushSender(cfg: Config): PushSender {
  const { publicKey, privateKey, subject } = cfg.vapid;
  const enabled = Boolean(publicKey && privateKey);
  if (enabled) webpush.setVapidDetails(subject, publicKey!, privateKey!);
  return {
    async send(sub, payload) {
      if (!enabled) throw new PermanentDeliveryError('VAPID keys are not configured');
      try {
        await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 3600 });
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) throw new PermanentDeliveryError(`subscription gone (${e.statusCode})`);
        throw e;
      }
    },
  };
}
