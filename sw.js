const CACHE_NAME = 'smart-planner-v25';

const PRECACHE_URLS = [
  './',
  './index.html',
  './styles.css?v=25',
  './idb-store.mjs',
  './calendar-engine.mjs',
  './ics-codec.mjs',
  './parser.mjs',
  './app.js?v=25',
  './manifest.webmanifest',
  './icon.svg',
  './apple-touch-icon.png',
  './worlds/registry.js?v=25',
  './worlds/world-e.css?v=25',
  './worlds/world-e.js?v=25',
  './worlds/world-f.css?v=25',
  './worlds/world-f.js?v=25',
  './worlds/world-g.css?v=25',
  './worlds/world-g.js?v=25',
  './worlds/world-h.css?v=25',
  './worlds/world-h.js?v=25',
  './worlds/world-i.css?v=25',
  './worlds/world-i.js?v=25',
  './worlds/world-j.css?v=25',
  './worlds/world-j.js?v=25',
  './worlds/world-k.css?v=25',
  './worlds/world-k.js?v=25',
  './worlds/world-l.css?v=25',
  './worlds/world-l.js?v=25',
  './worlds/world-m.css?v=25',
  './worlds/world-m.js?v=25',
  './worlds/world-n.css?v=25',
  './worlds/world-n.js?v=25',
  './worlds/world-o.css?v=25',
  './worlds/world-o.js?v=25',
  './worlds/world-p.css?v=25',
  './worlds/world-p.js?v=25'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url).catch(() => {}))))
      .finally(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { notification: { title: 'Smart Week Planner', body: event.data ? event.data.text() : '' } };
  }

  const notif = payload?.notification && typeof payload.notification === 'object' ? payload.notification : payload;
  const title = notif?.title || 'Smart Week Planner';
  const body = notif?.body || 'Upcoming event reminder.';
  const navigate = notif?.navigate || './';
  const tag = notif?.tag || 'smart-week-planner';
  const badgeVal = Number(notif?.app_badge);

  event.waitUntil((async () => {
    await self.registration.showNotification(title, {
      body,
      tag,
      icon: './apple-touch-icon.png',
      badge: './apple-touch-icon.png',
      silent: Boolean(notif?.silent),
      data: { navigate }
    });
    if (typeof self.navigator?.setAppBadge === 'function' && Number.isFinite(badgeVal) && badgeVal > 0) {
      await self.navigator.setAppBadge(badgeVal).catch(() => {});
    }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.navigate || './';
  event.waitUntil((async () => {
    if (typeof self.navigator?.clearAppBadge === 'function') {
      await self.navigator.clearAppBadge().catch(() => {});
    }
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windowClients) {
      if (client.url.startsWith(self.location.origin) && 'focus' in client) {
        return client.focus();
      }
    }
    if (self.clients.openWindow) {
      return self.clients.openWindow(targetUrl);
    }
    return undefined;
  })());
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      try {
        const response = await fetch(event.request);
        if (response && response.ok && response.type === 'basic') {
          cache.put(event.request, response.clone());
        }
        return response;
      } catch {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        return new Response('Offline', {
          status: 503,
          statusText: 'Offline',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })
  );
});
