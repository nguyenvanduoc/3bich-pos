// Service worker: lưu sẵn giao diện trong máy -> mở app tức thì kể cả mạng chậm.
// Mỗi lần sửa giao diện, tăng VERSION để các máy tải bản mới.
const VERSION = 'pos-v1';
const SHELL = ['/', '/index.html', '/css/app.css', '/js/core.js', '/js/print.js', '/js/app.js', '/js/admin.js',
  '/manifest.webmanifest', '/icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Giao diện: trả bản trong máy ngay, đồng thời tải bản mới ở nền (stale-while-revalidate).
// API (/api/...): luôn đi thẳng lên server, không cache.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const key = e.request.mode === 'navigate' ? '/index.html' : e.request;
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const cached = await cache.match(key);
    const fresh = fetch(e.request).then((res) => {
      if (res.ok) cache.put(key, res.clone());
      return res;
    }).catch(() => cached);
    return cached || fresh;
  }));
});
