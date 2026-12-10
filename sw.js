const CACHE_NAME = 'smart-planner-v18';

const PRECACHE_URLS = [
  './',
  './index.html',
  './styles.css?v=18',
  './calendar-engine.mjs',
  './ics-codec.mjs',
  './parser.mjs',
  './app.js?v=18',
  './manifest.webmanifest',
  './icon.svg',
  './worlds/registry.js?v=18',
  './worlds/world-e.css?v=18',
  './worlds/world-e.js?v=18',
  './worlds/world-f.css?v=18',
  './worlds/world-f.js?v=18',
  './worlds/world-g.css?v=18',
  './worlds/world-g.js?v=18',
  './worlds/world-h.css?v=18',
  './worlds/world-h.js?v=18',
  './worlds/world-i.css?v=18',
  './worlds/world-i.js?v=18',
  './worlds/world-j.css?v=18',
  './worlds/world-j.js?v=18',
  './worlds/world-k.css?v=18',
  './worlds/world-k.js?v=18',
  './worlds/world-l.css?v=18',
  './worlds/world-l.js?v=18',
  './worlds/world-m.css?v=18',
  './worlds/world-m.js?v=18',
  './worlds/world-n.css?v=18',
  './worlds/world-n.js?v=18',
  './worlds/world-o.css?v=18',
  './worlds/world-o.js?v=18',
  './worlds/world-p.css?v=18',
  './worlds/world-p.js?v=18'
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
