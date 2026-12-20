// ONLINE: the service worker kept ready for a fault in the worker itself.
// Published as /sw.js only by a build made with DRESSER_UNREGISTER_WORKER=1 (vite.config.ts), whose pages register no
// worker. A browser that has the faulty worker fetches this one at its next start; it takes over at once, deletes
// every cache of the site, unregisters itself and reloads the open pages, which then come from the network.
'use strict';
self.addEventListener('install', (event) => { event.waitUntil(self.skipWaiting()); });
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) await caches.delete(name);
    await self.clients.claim();
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url).catch(() => undefined);
  })());
});
