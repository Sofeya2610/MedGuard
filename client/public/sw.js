/* MedGuard service worker: reminder push notifications only. It never caches /api responses. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'MedGuard', body: event.data ? event.data.text() : '' };
  }
  const actions = Array.isArray(data.actions)
    ? [
        { action: 'take', title: 'Прийняв(ла)' },
        { action: 'snooze', title: 'Відкласти 30 хв' },
      ]
    : [];
  event.waitUntil(
    self.registration.showNotification(data.title || 'MedGuard', {
      body: data.body || '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: data.eventId ? `intake-${data.eventId}` : undefined,
      // the next step of the same dose replaces the previous one but must still be noticed
      renotify: Boolean(data.eventId),
      data,
      actions,
    }),
  );
});

/* Actions use the one-time signed action token from the payload (Bearer), not cookies (A5 #8). */
self.addEventListener('notificationclick', (event) => {
  const data = event.notification.data || {};
  event.notification.close();
  const call = (path, token, body) =>
    fetch(`/api/v1/intake/${data.eventId}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  if (event.action === 'take' && data.actionToken) return event.waitUntil(call('take', data.actionToken, {}));
  if (event.action === 'snooze' && data.snoozeToken) return event.waitUntil(call('snooze', data.snoozeToken, { minutes: 30 }));
  const url = typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//') ? data.url : '/today';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => new URL(c.url).origin === self.location.origin);
      if (open) {
        open.navigate(url);
        return open.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
