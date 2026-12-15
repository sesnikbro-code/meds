// Service worker: lets the app open without internet and shows reminders.
const CACHE = 'meds-v100'; // bump together with APP_VERSION in app.js
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'store.js', 'docs.js', 'doctors.js', 'report.js', 'stock.js', 'notes.js', 'vitals.js', 'rx.js', 'config.js', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // App files: try the network first (to get updates), fall back to the saved copy.
    // cache: 'no-cache' skips the browser's 10-minute HTTP cache, so a new version shows up right away.
    e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match('index.html'))));
  } else if (url.host === 'cdn.jsdelivr.net' || (url.host === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/'))) {
    // Icons font and Firebase library: saved copy first.
    e.respondWith(caches.match(req).then((r) => r || fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
      return res;
    })));
  }
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  if (e.action === 'snooze' || e.action === 'take') {
    // "Taken" / "Snooze 10 min" buttons: tell the app; if it isn't running, open it with the request.
    const keys = e.notification.data?.keys || [];
    const type = e.action;
    e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      if (list.length) { list.forEach((c) => c.postMessage({ type, keys })); return; }
      return self.clients.openWindow(`./#${type}=` + encodeURIComponent(keys.join(',')));
    }));
    return;
  }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
