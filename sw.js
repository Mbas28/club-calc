// School Club Calculator service worker. Bump VERSION on every release.
const VERSION = '1.0.6';
const CACHE = `clubcalc-${VERSION}`;
const SHELL = ['./', './index.html', './styles.css', './config.js', './js/app.js', './js/logic.js', './js/store.js', './js/crypto.js',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];
const FB = 'https://www.gstatic.com/firebasejs/';

// Always pull fresh copies on install (bypass the browser's HTTP cache).
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u =>
    fetch(new Request(u, { cache: 'reload' })).then(r => { if (!r.ok) throw new Error(u); return c.put(u, r); })))));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k.startsWith('clubcalc-')) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (req.url.startsWith(FB)) { // Firebase SDK: versioned URL, cache-first
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  if (url.origin !== location.origin || url.pathname.endsWith('/sw.js')) return;
  // App files: this version's cached copy (works offline, consistent set); network if missing.
  const key = req.mode === 'navigate' ? './index.html' : req;
  e.respondWith(caches.open(CACHE).then(c => c.match(key, { ignoreSearch: true })).then(hit => hit || fetch(req)));
});
