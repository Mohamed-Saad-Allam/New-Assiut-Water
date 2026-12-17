const TILE_CACHE = 'new-assiut-map-tiles-v5';
const GEO_CACHE = 'new-assiut-geo-v3';
const DATA_CACHE = 'new-assiut-data-v1';
const MAX_TILE_ENTRIES = 3500;

self.addEventListener('install', (event) => {
  // Pre-warm essential JSON & geo metadata on install so reloads never block
  event.waitUntil(
    caches.open(DATA_CACHE).then((cache) =>
      cache
        .addAll([
          '/data/design_v27-final.json',
          '/data/results.json',
          '/data/timeseries.json',
          '/geo/basemap.bounds.json',
          '/geo/basemap_2026.bounds.json',
        ])
        .catch(() => {}),
    ),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const keep = new Set([TILE_CACHE, GEO_CACHE, DATA_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > maxEntries) {
    const excess = keys.length - maxEntries;
    for (let i = 0; i < excess; i++) {
      await cache.delete(keys[i]);
    }
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  const isEsri = url.hostname.includes('arcgisonline.com');
  const isLocalTile = url.origin === self.location.origin && url.pathname.startsWith('/tiles/');
  const isGeoAsset = url.origin === self.location.origin && url.pathname.startsWith('/geo/');
  const isStaticAsset = url.origin === self.location.origin && url.pathname.startsWith('/assets/');
  const isDataFile =
    url.origin === self.location.origin &&
    url.pathname.startsWith('/data/') &&
    url.pathname !== '/data/mtimes.json';

  if (!isEsri && !isLocalTile && !isGeoAsset && !isStaticAsset && !isDataFile) return;

  // Stale-while-revalidate for /data/* JSONs: serve instantly from cache on refresh & refresh in background
  if (isDataFile) {
    event.respondWith(
      caches.open(DATA_CACHE).then(async (cache) => {
        const cached = await cache.match(req, { ignoreVary: true });
        const networkPromise = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              cache.put(req, res.clone());
            }
            return res;
          })
          .catch(() => null);
        return cached || (await networkPromise);
      }),
    );
    return;
  }

  const targetCache = isEsri || isLocalTile ? TILE_CACHE : GEO_CACHE;

  event.respondWith(
    caches.open(targetCache).then(async (cache) => {
      const cached = await cache.match(req, { ignoreVary: true });
      if (cached) return cached;

      const networkRes = await fetch(req);
      // Esri serves a ~2.5 KB grey placeholder JPEG past native imagery zoom; skip so overzoom stays crisp
      if (isEsri && networkRes && networkRes.ok) {
        const clHeader = networkRes.headers.get('content-length');
        const size = clHeader ? Number(clHeader) : 99999;
        if (size > 0 && size < 3500) {
          return new Response(null, { status: 404, statusText: 'Placeholder tile skipped' });
        }
      }

      if (networkRes && (networkRes.ok || networkRes.type === 'opaque')) {
        cache.put(req, networkRes.clone()).then(() => {
          if (isEsri || isLocalTile) trimCache(TILE_CACHE, MAX_TILE_ENTRIES);
        });
      }
      return networkRes;
    }),
  );
});
