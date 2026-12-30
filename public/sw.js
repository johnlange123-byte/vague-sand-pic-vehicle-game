const CACHE_NAME = 'vspvg-v3';
const MAX_ASSET_CACHE_ENTRIES = 48;

function scopedUrls() {
  const base = self.registration.scope;
  return ['./', './index.html', './manifest.webmanifest', './icon.svg', './apple-touch-icon.png'].map(
    (rel) => new URL(rel, base).href
  );
}

async function loadPrecacheAssetUrls() {
  const base = self.registration.scope;
  const manifestUrl = new URL('./asset-manifest.json', base).href;
  try {
    const res = await fetch(manifestUrl, { cache: 'no-cache' });
    if (!res || !res.ok) return [];
    const data = await res.json();
    const raw = Array.isArray(data) ? data : Array.isArray(data?.assets) ? data.assets : [];
    const seen = new Set();
    const urls = [];
    for (const item of raw) {
      if (typeof item !== 'string' || !item.trim()) continue;
      let resolved;
      try {
        resolved = new URL(item, base);
      } catch {
        continue;
      }
      if (resolved.origin !== self.location.origin) continue;
      if (!resolved.pathname.includes('/assets/')) continue;
      if (!seen.has(resolved.href)) {
        seen.add(resolved.href);
        urls.push(resolved.href);
      }
    }
    return urls;
  } catch {
    return [];
  }
}

async function trimAssetCache(cache) {
  const keys = await cache.keys();
  const assetKeys = keys.filter((req) => new URL(req.url).pathname.includes('/assets/'));
  const excess = assetKeys.length - MAX_ASSET_CACHE_ENTRIES;
  if (excess <= 0) return;
  await Promise.all(assetKeys.slice(0, excess).map((req) => cache.delete(req)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const assetUrls = await loadPrecacheAssetUrls();
      await cache.addAll([...scopedUrls(), ...assetUrls]);
    })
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
  // Never cache-first API or health endpoints if co-hosted on the same origin
  if (
    url.pathname.includes('/api/') ||
    url.pathname.includes('/v1/') ||
    url.pathname.endsWith('/health')
  ) {
    return;
  }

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
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {})
            );
          }
          return res;
        })
        .catch(() =>
          caches
            .match(req)
            .then((hit) => hit || caches.match(new URL('./index.html', self.registration.scope).href))
            .then((hit) => hit || Response.error())
        )
    );
    return;
  }

  // Stale-while-revalidate for static shell icons/manifest; cache-first for immutable hashed /assets/
  const isHashedAsset = url.pathname.includes('/assets/');
  if (!isHashedAsset) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req).then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {})
            );
          }
          return res;
        });
        if (cached) {
          event.waitUntil(networkFetch.catch(() => {}));
          return cached;
        }
        return networkFetch.catch(() => Response.error());
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(req, clone).then(() => trimAssetCache(cache)))
                .catch(() => {})
            );
          }
          return res;
        })
        .catch(() => Response.error());
    })
  );
});
