// QuickLog opens from the Home Screen without signal, from the copy saved on the phone at the last visit.
// Network first: with a connection, every start loads the current version and saves it for next time.
// Fonts and the label readers come from other sites; the browser's own cache keeps those.
const CACHE = 'quicklog-v1';
const FILES = ['./', 'i18n.js', 'app.js', 'scan.js', 'manifest.json', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  // Other projects can share this site's address, so only QuickLog's own old copies are removed.
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('quicklog-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // Every address of the page (./, index.html, with a ?query) is the one page.
  const key = req.mode === 'navigate' ? self.registration.scope : req.url;
  e.respondWith(fetch(req).then(res => {
    if (res.ok && res.type === 'basic') {
      const save = res.clone();
      const saved = caches.open(CACHE).then(c => c.put(key, save)).catch(() => {});
      try { e.waitUntil(saved); } catch (x) {}
    }
    return res;
  }, err => caches.match(key).then(hit => hit || Promise.reject(err))));
});
