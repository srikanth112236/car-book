/* Kwiqdo app shell service worker.
 * Caches the shell and same-origin static assets. Authenticated API traffic is
 * never cached; private media stays network-only.
 */
const CACHE = 'wh-shell-v6';
const SHELL = [
  '/',
  '/index.html',
  '/offline.html',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/manifest-customer.webmanifest',
  '/manifest-rider.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

// The page asks us to activate a newly installed shell (message from main.tsx).
self.addEventListener('message', (event) => {
  if (event.data?.type === 'WH_SKIP_WAITING') void self.skipWaiting();
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      let assets = SHELL;
      try {
        const response = await fetch('/sw-assets.json', { cache: 'no-store' });
        if (response.ok) {
          const list = await response.json();
          if (Array.isArray(list) && list.length) assets = list;
        }
      } catch {
        /* fall back to the core shell */
      }
      // Cache each asset independently so one transient failure never leaves
      // the whole offline shell empty (cache.addAll is all-or-nothing).
      const urls = [...new Set([...SHELL, ...assets])];
      await Promise.allSettled(
        urls.map(async (url) => {
          try {
            const response = await fetch(url, { cache: 'no-store' });
            if (response.ok) await cache.put(url, response);
          } catch {
            /* individual asset unavailable; retry on next online navigation */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/') || url.pathname.startsWith('/uploads/')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (!response.ok) throw new Error(`Navigation failed: ${response.status}`);
          const copy = response.clone();
          void caches.open(CACHE).then((cache) => cache.put('/index.html', copy));
          return response;
        })
        .catch(async () => {
          return (
            (await caches.match('/index.html')) ||
            (await caches.match('/offline.html')) ||
            new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } })
          );
        }),
    );
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreVary: true }).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          void caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    }),
  );
});

self.addEventListener('sync', (event) => {
  if (event.tag !== 'wh-inspection-sync') return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) client.postMessage({ type: 'WH_SYNC_INSPECTIONS' });
    }),
  );
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag !== 'wh-inspection-sync') return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) client.postMessage({ type: 'WH_SYNC_INSPECTIONS' });
    }),
  );
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'Kwiqdo update', body: event.data ? event.data.text() : '' };
  }
  const data = payload && typeof payload.data === 'object' && payload.data ? payload.data : {};
  const field = (key) => (payload[key] !== undefined && payload[key] !== null ? payload[key] : data[key]);
  const title = payload.title || data.title || 'Kwiqdo update';
  const safeDeepLink = (raw) => {
    const fallback = new URL('/', self.location.origin).href;
    try {
      let text = String(raw || '').trim();
      if (!text || text.length > 1000 || /[\u0000-\u001f\u007f\\]/.test(text)) return fallback;
      const scheme = (text.match(/^([a-z][a-z0-9+.-]*):\/\//i) || [])[1] || '';
      if (scheme.toLowerCase() === 'wheelhouse-captain') {
        text = /free-day/i.test(text) ? '/rider/milestones?tab=wallet' : '/rider/milestones';
      } else if (scheme.toLowerCase() === 'wheelhouse') text = '/portal/rewards';
      if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^https?:\/\//i.test(text)) return fallback;
      if (text.startsWith('//') || (text.startsWith('/') && text.includes('..'))) return fallback;
      const parsed = new URL(text, self.location.origin);
      if (parsed.origin !== self.location.origin) return fallback;
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
      return parsed.href;
    } catch {
      return fallback;
    }
  };
  const deepLink = safeDeepLink(payload.deepLink || data.deepLink || '/');
  const notificationId = String(field('notificationId') || '');
  const eventName = String(field('event') || '');
  const eventSeq = field('eventSeq');
  const expiresRaw = field('expiresAt');
  const expiresAt = expiresRaw ? Date.parse(String(expiresRaw)) : NaN;
  const expired = Number.isFinite(expiresAt) && expiresAt <= Date.now();
  const normalized = {
    ...payload,
    ...(notificationId ? { notificationId } : {}),
    ...(eventName ? { event: eventName } : {}),
    ...(eventSeq !== undefined && eventSeq !== null ? { eventSeq } : {}),
    ...(Number.isFinite(expiresAt) ? { expiresAt: new Date(expiresAt).toISOString() } : {}),
    ...(field('deepLink') ? { deepLink: String(field('deepLink')) } : {}),
    data,
  };
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        client.postMessage({ type: 'WH_PUSH_RECEIVED', payload: normalized });
      }
      if (expired) return; // Critical offers/notifications expire at expiresAt; never show stale alert.
      if (typeof self.registration.sync !== 'undefined' && self.registration.sync) {
        await self.registration.sync.register('wh-inspection-sync').catch(() => undefined);
      }
      await self.registration.showNotification(title, {
        body: payload.body || data.body || 'Open Kwiqdo for details.',
        tag: notificationId || payload.tag || data.tag || 'wheelhouse',
        icon: '/favicon.svg',
        badge: '/favicon.svg',
        data: {
          deepLink,
          ...(notificationId ? { notificationId } : {}),
          ...(eventName ? { event: eventName } : {}),
          ...(eventSeq !== undefined && eventSeq !== null ? { eventSeq } : {}),
        },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  let deepLink = new URL('/', self.location.origin).href;
  try {
    const raw = String(event.notification.data?.deepLink || '/').trim();
    const parsed = new URL(raw, self.location.origin);
    if (
      parsed.origin === self.location.origin &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      !raw.startsWith('//')
    ) {
      deepLink = parsed.href;
    }
  } catch {
    /* fall back to app root */
  }
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if ('focus' in client) {
          client.postMessage({ type: 'WH_PUSH_OPEN', deepLink });
          return client.focus();
        }
      }
      return self.clients.openWindow(deepLink);
    })(),
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) client.postMessage({ type: 'WH_PUSH_RESUBSCRIBE' });
    }),
  );
});
