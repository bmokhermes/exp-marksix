/* HK Mark Six SW — same-origin network-first; snapshot in its own
   non-versioned SWR cache. Live HKJC GraphQL calls are POSTs (Cache API
   cannot key them by body), so they bypass the SW and the app keeps the
   last good response in localStorage as its offline fallback. */
const BUILD = 'v1';
const SHELL = 'hk6-shell-' + BUILD;
const DATA = 'hk6-data-v1';
const SHELL_FILES = [
  './',
  'index.html?v=' + BUILD.slice(1),
  'app.css?v=' + BUILD.slice(1),
  'app.js?v=' + BUILD.slice(1),
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png'
];
const DATA_URL = new URL('data/snapshot.json', self.location.href).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await cache.addAll(SHELL_FILES).catch(() => cache.addAll(SHELL_FILES.map(f => f.split('?')[0])));
    try {
      const dc = await caches.open(DATA);
      if (!(await dc.match(DATA_URL))) {
        const res = await fetch(DATA_URL, { cache: 'no-store' });
        if (res.ok) await dc.put(DATA_URL, res.clone());
      }
    } catch (e) { /* offline install must still succeed */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, DATA]);
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => !keep.has(k)).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  /* snapshot: stale-while-revalidate in its own cache */
  if (url.href === DATA_URL) {
    event.respondWith((async () => {
      const cache = await caches.open(DATA);
      const hit = await cache.match(DATA_URL);
      const network = fetch(DATA_URL, { cache: 'no-store' }).then(async res => {
        if (res.ok) { try { await cache.put(DATA_URL, res.clone()); } catch (e) { /* ignore */ } }
        return res;
      }).catch(() => null);
      return hit || (await network) || Response.error();
    })());
    return;
  }

  /* navigations: network-first no-store, fall back to cached index */
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: 'no-store' });
        const cache = await caches.open(SHELL);
        try { await cache.put('index.html', res.clone()); } catch (e) { /* ignore */ }
        return res;
      } catch (e) {
        const cache = await caches.open(SHELL);
        return (await cache.match('index.html')) || (await cache.match('./')) || Response.error();
      }
    })());
    return;
  }

  /* same-origin assets: network-first, cache fallback */
  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: 'no-store' });
        const cache = await caches.open(SHELL);
        try { await cache.put(req, res.clone()); } catch (e) { /* ignore */ }
        return res;
      } catch (e) {
        const cache = await caches.open(SHELL);
        return (await cache.match(req, { ignoreSearch: true })) || Response.error();
      }
    })());
  }
});
