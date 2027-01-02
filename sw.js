/* nx-eye: service worker
 *
 * Two modes:
 *  - Deployed by GitHub Actions: the workflow replaces BUILD_ID with the commit.
 *    → The app is served from the cache (instant start, works offline). Each
 *      deploy creates a fresh cache and the app shows "New version available".
 *  - Unstamped (local, or "Deploy from a branch"):
 *    → Network-first with cache fallback: always the latest files when
 *      online, and it keeps working offline.
 *
 * When you add a file to the app, add it to PRECACHE.
 * `node tools/verify-precache.mjs` checks this (so does the deploy workflow).
 */
const CACHE_VERSION = '2.11.0';
const BUILD_ID = 'dev';
const IS_DEV = BUILD_ID === 'dev';

const PREFIX = 'nx-eye-';
const OLD_PREFIXES = ['scrap-studio-', 'nx-402-']; // former names: their caches are deleted on activate
const SHELL_CACHE = `${PREFIX}shell-${CACHE_VERSION}-${BUILD_ID}`;
const FONT_CACHE = `${PREFIX}fonts-v1`;

const PRECACHE = [
  './',
  'index.html',
  'art.html',
  'manifest.webmanifest',
  'css/theme.css',
  'css/layout.css',
  'css/components.css',
  'css/art.css',
  'js/theme-boot.js',
  'js/main.js',
  'js/dom.js',
  'js/state.js',
  'js/utils.js',
  'js/ui.js',
  'js/storage.js',
  'js/migrate.js',
  'js/assets.js',
  'js/session.js',
  'js/undo.js',
  'js/viewport.js',
  'js/halftone.js',
  'js/tear-engine.js',
  'js/tear-mode.js',
  'js/history.js',
  'js/board.js',
  'js/layers.js',
  'js/layers-panel.js',
  'js/paper-compositor.js',
  'js/modes.js',
  'js/input.js',
  'js/sample.js',
  'js/pwa.js',
  'js/bridge.js',
  'js/art/main.js',
  'js/art/app.js',
  'js/art/timelapse.js',
  'js/art/color.js',
  'js/art/controls.js',
  'js/art/brush-panel.js',
  'js/art/tip.js',
  'js/art/lines.js',
  'js/art/linework.js',
  'js/art/measure.js',
  'js/art/keys.js',
  'js/art/tools.js',
  'js/art/text.js',
  'js/art/fontpicker.js',
  'js/art/collage.js',
  'js/art/panels.js',
  'js/art/transform-mode.js',
  'js/art/transform.js',
  'js/art/live.js',
  'js/art/cursors.js',
  'js/art/selection.js',
  'js/art/effects.js',
  'js/art/filters.js',
  'js/art/liquify.js',
  'js/art/retouch.js',
  'js/art/crop.js',
  'js/art/side-windows.js',
  'js/art/guides.js',
  'js/art/psd.js',
  'js/art/document.js',
  'js/art/tiles.js',
  'js/art/blend.js',
  'js/art/brush.js',
  'js/art/shapes.js',
  'js/art/stamps.js',
  'js/art/textures.js',
  'js/art/view.js',
  'js/art/pen-ui.js',
  'js/art/dock.js',
  'js/art/files.js',
  'js/art/tablet.js',
  'js/art/presets.js',
  'js/art/store.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png'
];

// ---------------------------------------------------------------------------
// Install: precache the app (bypassing the HTTP cache) and the fonts
// ---------------------------------------------------------------------------
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' })));
    await precacheFonts(cache).catch(() => { /* Google Fonts unreachable: cached on first use instead */ });
    if (IS_DEV) await self.skipWaiting();
  })());
});

/** Reads the Google Fonts <link>s from index.html and caches the CSS + latin .woff2 files. */
async function precacheFonts(shellCache) {
  const pages = await Promise.all(['index.html', 'art.html'].map((p) => shellCache.match(p)));
  const html = (await Promise.all(pages.filter(Boolean).map((r) => r.text()))).join('\n');
  const cssUrls = [...html.matchAll(/href="(https:\/\/fonts\.googleapis\.com\/css2[^"]+)"/g)]
    .map((m) => m[1].replace(/&amp;/g, '&'));
  const fontCache = await caches.open(FONT_CACHE);

  await Promise.all(cssUrls.map(async (cssUrl) => {
    const res = await fetch(cssUrl, { mode: 'cors', credentials: 'omit' });
    if (!res.ok) return;
    await fontCache.put(cssUrl, res.clone());
    const css = await res.text();
    // Each @font-face is preceded by /* subset */; latin and latin-ext are enough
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
// Activate: delete caches from previous versions (only this app's)
// ---------------------------------------------------------------------------
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => (key.startsWith(PREFIX) || OLD_PREFIXES.some((p) => key.startsWith(p))) && key !== SHELL_CACHE && key !== FONT_CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

// ---------------------------------------------------------------------------
// Requests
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
    // 'no-cache' revalidates with the server (304 if unchanged) instead of trusting the HTTP cache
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
