/* Scrap Studio: service worker
 *
 * Dos modos:
 *  - Publicado con GitHub Actions: el workflow sustituye BUILD_ID por el commit.
 *    → La app se sirve desde la caché (arranque instantáneo y offline). Cada
 *      despliegue crea una caché nueva y la app muestra «Nueva versión disponible».
 *  - Sin estampar (BUILD_ID = 'dev': local o "Deploy from branch"):
 *    → Red primero con respaldo en caché: siempre lo último cuando hay
 *      conexión y sigue funcionando sin ella.
 *
 * Si añades un archivo a la app, añádelo a PRECACHE.
 * `node tools/verify-precache.mjs` lo comprueba (y también el workflow).
 */
const CACHE_VERSION = '2.0.0';
const BUILD_ID = 'dev';
const IS_DEV = BUILD_ID === 'dev';

const PREFIX = 'scrap-studio-';
const SHELL_CACHE = `${PREFIX}shell-${CACHE_VERSION}-${BUILD_ID}`;
const FONT_CACHE = `${PREFIX}fonts-v1`;

const PRECACHE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/theme.css',
  'css/layout.css',
  'css/components.css',
  'js/theme-boot.js',
  'js/main.js',
  'js/dom.js',
  'js/state.js',
  'js/utils.js',
  'js/ui.js',
  'js/storage.js',
  'js/assets.js',
  'js/session.js',
  'js/viewport.js',
  'js/halftone.js',
  'js/tear-engine.js',
  'js/tear-mode.js',
  'js/history.js',
  'js/board.js',
  'js/modes.js',
  'js/input.js',
  'js/sample.js',
  'js/pwa.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png'
];

// ---------------------------------------------------------------------------
// Instalación: precachear la app (saltando la caché HTTP) y las fuentes
// ---------------------------------------------------------------------------
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' })));
    await precacheFonts(cache).catch(() => { /* sin conexión a Google Fonts: se cachearán al usarse */ });
    if (IS_DEV) await self.skipWaiting();
  })());
});

/** Lee los <link> de Google Fonts de index.html y guarda el CSS y los .woff2 (latin). */
async function precacheFonts(shellCache) {
  const indexRes = await shellCache.match('index.html');
  if (!indexRes) return;
  const html = await indexRes.text();
  const cssUrls = [...html.matchAll(/href="(https:\/\/fonts\.googleapis\.com\/css2[^"]+)"/g)]
    .map((m) => m[1].replace(/&amp;/g, '&'));
  const fontCache = await caches.open(FONT_CACHE);

  await Promise.all(cssUrls.map(async (cssUrl) => {
    const res = await fetch(cssUrl, { mode: 'cors', credentials: 'omit' });
    if (!res.ok) return;
    await fontCache.put(cssUrl, res.clone());
    const css = await res.text();
    // Cada @font-face va precedido de /* subset */; basta con latin y latin-ext
    const blocks = css.split('@font-face');
    const fontUrls = new Set();
    for (let i = 1; i < blocks.length; i++) {
      const subset = (blocks[i - 1].match(/\/\*\s*([\w-]+)\s*\*\/\s*$/) || [])[1];
      if (subset && !/^latin/.test(subset)) continue;
      const url = (blocks[i].match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/) || [])[1];
      if (url) fontUrls.add(url);
    }
    await Promise.all([...fontUrls].map(async (url) => {
      if (await fontCache.match(url)) return;
      const fontRes = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (fontRes.ok) await fontCache.put(url, fontRes);
    }));
  }));
}

// ---------------------------------------------------------------------------
// Activación: borrar cachés de versiones anteriores (solo las de esta app)
// ---------------------------------------------------------------------------
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(PREFIX) && key !== SHELL_CACHE && key !== FONT_CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

// ---------------------------------------------------------------------------
// Peticiones
// ---------------------------------------------------------------------------
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === 'https://fonts.googleapis.com') {
    event.respondWith(staleWhileRevalidate(event, FONT_CACHE));
    return;
  }
  if (url.origin === 'https://fonts.gstatic.com') {
    event.respondWith(cacheFirst(request, FONT_CACHE));
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (request.headers.has('range')) return;

  if (request.mode === 'navigate') {
    event.respondWith(IS_DEV ? networkFirst(request, true) : navigationCacheFirst(request));
    return;
  }
  event.respondWith(IS_DEV ? networkFirst(request, false) : cacheFirst(request, SHELL_CACHE));
});

const isCacheable = (res) => res && (res.ok || res.type === 'opaque');

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (isCacheable(res)) cache.put(request, res.clone()).catch(() => {});
  return res;
}

async function navigationCacheFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  try {
    return await fetch(request);
  } catch (err) {
    const fallback = (await cache.match('./')) || (await cache.match('index.html'));
    if (fallback) return fallback;
    throw err;
  }
}

async function networkFirst(request, isNavigation) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    // 'no-cache' revalida con el servidor (304 si no cambió) en vez de usar la caché HTTP
    const res = isNavigation ? await fetch(request) : await fetch(request, { cache: 'no-cache' });
    if (res.ok) cache.put(request, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    const cached = (await cache.match(request, { ignoreSearch: true }))
      || (isNavigation ? (await cache.match('./')) || (await cache.match('index.html')) : null);
    if (cached) return cached;
    throw err;
  }
}

async function staleWhileRevalidate(event, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(event.request);
  const network = fetch(event.request)
    .then((res) => {
      if (isCacheable(res)) cache.put(event.request, res.clone()).catch(() => {});
      return res;
    })
    .catch(() => cached || Response.error());
  event.waitUntil(network.then(() => {}, () => {}));
  return cached || network;
}
