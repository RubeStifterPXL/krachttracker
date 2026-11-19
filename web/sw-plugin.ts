import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/**
 * Bouwt sw.js bij `vite build` (alleen voor de client, niet voor de Worker):
 * - PRECACHE = de app-shell ("/") + alle gebouwde bestanden + manifest en iconen;
 * - VERSION = hash van die lijst: elke nieuwe build met andere bestanden = nieuwe cache;
 * - routering uit src/sw/routing.js (getest in web/test/sw-routing.test.ts).
 * Regels (BOUWPLAN fase 4): nieuwe versie vervangt de oude altijd (skipWaiting +
 * clients.claim), oude caches weg in activate, /api & co. nooit uit de cache.
 */
const PUBLIC_FILES = ['/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

export function serviceWorker(): Plugin {
  return {
    name: 'krachttracker-sw',
    apply: 'build',
    applyToEnvironment: (env) => env.name === 'client',
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle)
        .filter((f) => !f.endsWith('.html') && !f.endsWith('.map'))
        .map((f) => `/${f}`);
      const precache = ['/', ...built, ...PUBLIC_FILES].sort();
      const version = createHash('sha256').update(precache.join('\n')).digest('hex').slice(0, 12);
      const routing = readFileSync(new URL('./src/sw/routing.js', import.meta.url), 'utf8').replace(
        /^export /gm,
        '',
      );

      const source = `// Gegenereerd door web/sw-plugin.ts — niet met de hand bewerken.
const VERSION = ${JSON.stringify(version)};
const PRECACHE = ${JSON.stringify(precache)};
const CACHE = 'kt-shell-' + VERSION;
${routing}
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('kt-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (event) => {
  const kind = route(event.request, self.location.origin);
  if (kind === 'ignore' || kind === 'network') return; // /api & co.: altijd de echte server
  const key = kind === 'shell' ? '/' : event.request;
  event.respondWith(
    caches.open(CACHE).then((c) => c.match(key, MATCH_OPTIONS)).then((hit) => hit || fetch(event.request)),
  );
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}
