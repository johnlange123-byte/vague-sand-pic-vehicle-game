const CACHE_NAME = 'vspvg-v1';

function scopedUrls() {
  const base = self.registration.scope;
  return ['./', './index.html', './manifest.webmanifest', './icon.svg', './apple-touch-icon.png'].map(
    (rel) => new URL(rel, base).href
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(scopedUrls()))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isHtmlNav =
    req.mode === 'navigate' ||
    (req.headers.get('accept') || '').includes('text/html');

  // Network-first for HTML navigations so deploys update immediately without stale bundle hashes
  if (isHtmlNav) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then((hit) => hit || caches.match(new URL('./index.html', self.registration.scope).href))
        )
    );
    return;
  }

  // Cache-first for hashed JS/CSS assets and static icons/manifest
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      });
    })
  );
});
