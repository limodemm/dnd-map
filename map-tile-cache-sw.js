/* Static, immutable V1 map tiles only. Bump CACHE_REV when rebuilding the map. */
'use strict';
const CACHE_PREFIX = 'dnd-map-tiles:' + self.registration.scope + ':';
const CACHE_REV = 'v1-5ccbc8c438e71ded1';
const CACHE_NAME = CACHE_PREFIX + CACHE_REV;
const ROOT = new URL('assets/map-tiles-v1/', self.registration.scope);
function isTile(request) {
  if (request.method !== 'GET' || request.destination !== 'image') return false;
  const u = new URL(request.url);
  if (u.origin !== ROOT.origin || u.search || !u.pathname.startsWith(ROOT.pathname)) return false;
  const relative = u.pathname.slice(ROOT.pathname.length);
  if (relative === 'overview.webp') return true;
  const match = /^(-2|-1|0)\/(\d+)_(\d+)\.webp$/.exec(relative);
  if (!match) return false;
  const limits = {'-2':[4,3],'-1':[7,5],'0':[14,10]}[match[1]];
  return +match[2] < limits[0] && +match[3] < limits[1] &&
    String(+match[2]) === match[2] && String(+match[3]) === match[3];
}
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map(k => caches.delete(k)));
    } catch (_) {}
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  if (!isTile(event.request)) return;
  const task = (async () => {
    let cache;
    try {
      cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(event.request);
      if (cached) return {response:cached};
    } catch (_) {}
    const response = await fetch(event.request);
    let write;
    if (cache && response.ok && /^image\/webp(?:;|$)/i.test(response.headers.get('content-type') || '')) {
      write = cache.put(event.request,response.clone()).catch(() => {});
    }
    return {response,write};
  })();
  event.respondWith(task.then(result => result.response));
  event.waitUntil(task.then(result => result.write).catch(() => {}));
});
