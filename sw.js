'use strict';

const CACHE_PREFIX = 'fayo-pwa-';
const CACHE_NAME = `${CACHE_PREFIX}v9`;
const SHELL_ASSETS = ['./', './index.html'];
const OPTIONAL_ASSETS = [
  './manifest.json',
  './supabase-config.js',
  './icon-192.png',
  './icon-512.png'
];
const STATIC_ASSETS = [...SHELL_ASSETS, ...OPTIONAL_ASSETS];
const STATIC_PATHS = new Map(
  STATIC_ASSETS.map((asset) => {
    const url = new URL(asset, self.registration.scope);
    return [url.pathname, new Request(url.href)];
  })
);

async function cacheSuccessfulResponse(cache, request, response) {
  if (!response || response.status !== 200 || response.type !== 'basic') return;
  await cache.put(request, response.clone()).catch(() => {});
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // The application shell is required. If it cannot be fetched, keep the
    // previous worker active instead of activating an incomplete release.
    await cache.addAll(SHELL_ASSETS);

    // Optional files must not prevent installation if one is temporarily absent.
    await Promise.all(OPTIONAL_ASSETS.map(async (asset) => {
      const request = new Request(new URL(asset, self.registration.scope).href);
      try {
        const response = await fetch(request, { cache: 'reload' });
        await cacheSuccessfulResponse(cache, request, response);
      } catch (_) {
        // The app shell remains usable; the file can be fetched on demand later.
      }
    }));

    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache application/API responses, including same-origin proxies.
  // Only the explicit static asset allowlist below is eligible for caching.
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const shellRequest = new Request(new URL('./index.html', self.registration.scope).href);
      try {
        const response = await fetch(request);
        if (response && response.status === 200 && response.type === 'basic') {
          await cacheSuccessfulResponse(cache, shellRequest, response);
        }
        return response;
      } catch (_) {
        return (await cache.match(request)) || (await cache.match(shellRequest)) || Response.error();
      }
    })());
    return;
  }

  const cacheKey = STATIC_PATHS.get(url.pathname);
  if (!cacheKey) return;

  // HTML/config/manifest must prefer the network so deployments and config
  // changes become visible; the last good copy is only an offline fallback.
  const networkFirst = url.pathname.endsWith('.html') ||
    url.pathname.endsWith('manifest.json') ||
    url.pathname.endsWith('supabase-config.js') ||
    url.pathname === new URL('./', self.registration.scope).pathname;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (networkFirst) {
      try {
        const response = await fetch(request);
        await cacheSuccessfulResponse(cache, cacheKey, response);
        return response;
      } catch (_) {
        return (await cache.match(cacheKey)) || Response.error();
      }
    }

    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    try {
      const response = await fetch(request);
      await cacheSuccessfulResponse(cache, cacheKey, response);
      return response;
    } catch (_) {
      return Response.error();
    }
  })());
});
