// SPEC-6-07 service worker source, as strings so one route can serve the worker or the kill switch.
// The worker caches only static build files and the /field page shell. It never touches /api/*, never
// intercepts a non-GET request, and holds no customer data (the cache of visits is in IndexedDB).

/** What `PWA_ENABLED=true` serves at /sw.js. `version` is the build commit, so each build gets a new cache. */
export function buildServiceWorkerSource(version: string): string {
  const v = JSON.stringify(version.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40) || 'dev');
  return `'use strict';
const VERSION = ${v};
const SHELL = 'shell-' + VERSION;

self.addEventListener('install', () => {
  // A waiting worker is only activated when the person taps Reload (never mid-edit).
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') self.skipWaiting();
  if (type === 'purge') event.waitUntil(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/pwa/')) {
    event.respondWith(
      caches.open(SHELL).then((cache) =>
        cache.match(request).then(
          (hit) =>
            hit ||
            fetch(request).then((res) => {
              if (res.ok) cache.put(request, res.clone());
              return res;
            })
        )
      )
    );
    return;
  }

  if (request.mode === 'navigate' && (url.pathname === '/field' || url.pathname.startsWith('/field/'))) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok && !res.redirected) {
            const copy = res.clone();
            caches.open(SHELL).then((cache) => cache.put(url.pathname, copy));
          }
          return res;
        })
        .catch(() =>
          caches.open(SHELL).then((cache) =>
            cache.match(url.pathname).then(
              (hit) => hit || cache.match('/field') || new Response('You are offline.', { status: 503, headers: { 'Content-Type': 'text/plain' } })
            )
          )
        )
    );
  }
});
`;
}

/** What `PWA_ENABLED=false` serves at /sw.js: it deletes every cache and unregisters itself. */
export function killSwitchWorkerSource(): string {
  return `'use strict';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => clients.forEach((c) => c.postMessage({ type: 'pwa-unregistered' })))
  );
});
`;
}
