'use strict';

const CACHE = 'lernapp-shell-v35';
const SHELL = [
  '/lernapp.html',
  '/lernapp/offline.html',
  '/lernapp/share.html',
  '/lernapp.webmanifest?v=4',
  '/lernapp-logo.png?v=4',
  '/lernapp-icon-180.png?v=4',
  '/lernapp-icon-192.png?v=4',
  '/lernapp-icon-512.png?v=4',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key.startsWith('lernapp-shell-') && key !== CACHE)
        .map((key) => caches.delete(key))
    ))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/lernapp/' && event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.match('/lernapp.html')));
    return;
  }
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (error) {
    console.error('Could not parse Lernapp statistics push:', error);
  }
  event.waitUntil(self.registration.showNotification(data.title || 'Lernapp-Statistik', {
    body: data.body || 'Eine neue Lernapp-Statistik ist verfügbar.',
    icon: '/lernapp-icon-192.png?v=4',
    badge: '/lernapp-icon-192.png?v=4',
    tag: data.tag || 'learning-app-stats',
    data: { url: data.url || '/lernapp/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const requestedUrl = new URL(event.notification.data?.url || '/lernapp/', self.location.origin);
  const destination = requestedUrl.origin === self.location.origin
    ? requestedUrl.href
    : new URL('/lernapp/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        const app = clients.find((client) => new URL(client.url).origin === self.location.origin);
        if (app) return app.navigate(destination).then(() => app.focus());
        return self.clients.openWindow(destination);
      })
  );
});
