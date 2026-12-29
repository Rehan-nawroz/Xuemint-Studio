/* Xuemint Studio web build service worker (BM13).
 * The browser build keeps uploaded media in Cache Storage; this worker answers the editor's
 * media requests from that cache so <video>, <img> and <audio> elements work without a server.
 */
const CACHE = 'xuemint-web-media-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!/^\/api\/projects\/[^/]+\/media\//.test(url.pathname) && !/^\/api\/library\/[^/]+\/file$/.test(url.pathname)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(request);
      if (hit !== undefined) return hit;
      return new Response('Not found', { status: 404 });
    })(),
  );
});
