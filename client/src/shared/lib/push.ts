import { http } from '@/shared/api/http';

export function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export type PushSupport = 'supported' | 'unsupported' | 'ios-not-installed';

export function pushSupport(): PushSupport {
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua);
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  if (ios && standalone === false) return 'ios-not-installed';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return 'supported';
}

export class PushError extends Error {
  constructor(public readonly reason: 'denied' | 'not_configured' | 'unsupported') {
    super(reason);
  }
}

/** Ask permission, subscribe with the server VAPID key and register the subscription. */
export async function subscribePush(): Promise<void> {
  if (pushSupport() !== 'supported') throw new PushError('unsupported');
  const { data } = await http.get<{ publicKey: string | null }>('/channels/push/public-key');
  if (!data.publicKey) throw new PushError('not_configured');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new PushError('denied');
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(data.publicKey) as BufferSource });
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await http.post('/channels/push/subscribe', { endpoint: json.endpoint, keys: json.keys });
}
