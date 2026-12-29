const CACHE_PREFIX = 'zelda-blood-shell-';
const CACHE_NAME = `${CACHE_PREFIX}v2`;

const PRECACHE_PATHS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './wasm-engine.js',
  './input.js',
  './audio.js',
  './audio-worklet.js',
  './persistence.js',
  './manifest.webmanifest',
  './zelda.wasm',
  './icons/apple-touch-icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
];

function scopedUrls() {
  return PRECACHE_PATHS.map((rel) => new URL(rel, self.registration.scope).href);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(scopedUrls().map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
          .map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.href.startsWith(self.registration.scope)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(req);
      if (response && response.ok && response.status === 200 && response.type === 'basic') {
        cache.put(req, response.clone()).catch(() => {});
      }
      return response;
    } catch {
      const cached = await cache.match(req, { ignoreSearch: true });
      if (cached) return cached;
      if (req.mode === 'navigate') {
        const indexFallback = await cache.match(new URL('./index.html', self.registration.scope).href)
          || await cache.match(new URL('./', self.registration.scope).href);
        if (indexFallback) return indexFallback;
      }
      return new Response('Offline and resource unavailable in cache.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
  })());
});
