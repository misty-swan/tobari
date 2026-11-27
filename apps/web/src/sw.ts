/// <reference lib="webworker" />

import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
  type PrecacheEntry,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, StaleWhileRevalidate } from 'workbox-strategies';

import { handleShareTargetPost, purgeSharedTargetCache } from './lib/shareTarget.ts';

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<PrecacheEntry | string>;
};

void self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();

self.addEventListener('activate', (event) => {
  event.waitUntil(purgeSharedTargetCache(self.caches));
});

// Precache static App Shell assets only (never API responses or user data).
precacheAndRoute(self.__WB_MANIFEST);

// Web Share Target POST handler -> stores transient payload & redirects with 303 See Other.
registerRoute(
  ({ url }) => url.pathname === '/share-target',
  async ({ request }) => handleShareTargetPost(request, self.caches),
  'POST',
);

// Offline SPA fallback while strictly excluding API, health, internal, and share-target routes.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/v1\//, /^\/healthz$/, /^\/internal\//, /^\/share-target$/],
  }),
);

// Cache Google Fonts stylesheets & font files for crisp offline typography.
registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com',
  new StaleWhileRevalidate({
    cacheName: 'tobari-google-fonts-css',
  }),
);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'tobari-google-fonts-webfonts',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 16,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  }),
);
