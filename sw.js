'use strict';
const SHELL = 'tangent-shell-13', MEDIA = 'tangent-media';
const FILES = ['./', 'index.html', 'style.css', 'rank.js', 'app.js', 'manifest.webmanifest', 'fonts/hanken-grotesk.woff2', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('tangent-shell-') && k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  if (u.origin === location.origin) {
    // Newest version when online, the kept copy when not.
    e.respondWith(fetch(r).then((a) => { if (a.ok) { const c = a.clone(); caches.open(SHELL).then((k) => k.put(r, c)); } return a; }).catch(async () => (await caches.match(r)) || (r.mode === 'navigate' ? caches.match('index.html') : Response.error())));
  } else if (u.hostname.endsWith('.wikimedia.org') && r.destination === 'image') {
    e.respondWith((async () => {
      const c = await caches.open(MEDIA), hit = await c.match(r.url); if (hit) return hit;
      const a = await fetch(r);
      if (a.ok) { c.put(r.url, a.clone()); c.keys().then((ks) => { for (const k of ks.slice(0, Math.max(0, ks.length - 200))) c.delete(k); }); }
      return a;
    })());
  }
});
