const CACHE_NAME = 'smart-planner-v23';

const PRECACHE_URLS = [
  './',
  './index.html',
  './styles.css?v=23',
  './calendar-engine.mjs',
  './ics-codec.mjs',
  './parser.mjs',
  './app.js?v=23',
  './manifest.webmanifest',
  './icon.svg',
  './apple-touch-icon.png',
  './worlds/registry.js?v=23',
  './worlds/world-e.css?v=23',
  './worlds/world-e.js?v=23',
  './worlds/world-f.css?v=23',
  './worlds/world-f.js?v=23',
  './worlds/world-g.css?v=23',
  './worlds/world-g.js?v=23',
  './worlds/world-h.css?v=23',
  './worlds/world-h.js?v=23',
  './worlds/world-i.css?v=23',
  './worlds/world-i.js?v=23',
  './worlds/world-j.css?v=23',
  './worlds/world-j.js?v=23',
  './worlds/world-k.css?v=23',
  './worlds/world-k.js?v=23',
  './worlds/world-l.css?v=23',
  './worlds/world-l.js?v=23',
  './worlds/world-m.css?v=23',
  './worlds/world-m.js?v=23',
  './worlds/world-n.css?v=23',
  './worlds/world-n.js?v=23',
  './worlds/world-o.css?v=23',
  './worlds/world-o.js?v=23',
  './worlds/world-p.css?v=23',
  './worlds/world-p.js?v=23'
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

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./');
      }
      return undefined;
    })
  );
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
