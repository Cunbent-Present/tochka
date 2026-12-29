// Кэширует оболочку приложения, чтобы оно быстро открывалось и ставилось на телефон.
const CACHE = 'tochka-v71-proposals';
const DATA_CACHE = 'tochka-data-v1';
const MAX_DATA_FILES = 16;
const CORE = [
  './', 'index.html', 'typography.css?v=20261211-commissioner', 'fonts/commissioner-variable.ttf', 'style.css?v=20261213-gray1', 'search.js?v=20261129-search1', 'global-search.js?v=20261229-contacts', 'site-info.js?v=20261229-recheck', 'crm-stats.js?v=20261229-contacts',
  'proposals.js?v=20261229-offers',
  'app.js?v=20261229-offers', 'social-links.js?v=20261202-dm1', 'admin-leads.js?v=20261215-admin1', 'admin-leads.css?v=20261215-admin1', 'workspace.css?v=20261213-gray1', 'workspace.js?v=20261213-gray1',
  'buttons.css?v=20261213-flat-onest', 'design-refresh.css?v=5', 'theme-gray.css?v=20261213-gray1', 'push.js?v=20261127-guide',
  'completeness.js', 'diamond-3d.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'
];
const OPTIONAL = [
  'download.html', 'showcase.html', 'fonts/onest-variable.ttf',
  'golos-cyrillic.woff2', 'golos-latin.woff2',
  'manrope-cyrillic-ext.woff2', 'manrope-cyrillic.woff2',
  'manrope-latin-ext.woff2', 'manrope-latin.woff2',
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css',
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(async cache => {
    await cache.addAll(CORE);
    await Promise.allSettled(OPTIONAL.map(path => cache.add(path)));
    await self.skipWaiting();
  }));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k =>
    k.startsWith('tochka-') && k !== CACHE && k !== DATA_CACHE
  ).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname.endsWith('openfreemap.org')) return;          // тайлы карты не кэшируем
  if (url.hostname.endsWith('openstreetmap.org')) return;

  // Региональный файл меняет версию в URL при обновлении. Повторные открытия не нагружают хостинг.
  const dataPath = new URL('data/', self.registration.scope).pathname;
  const region = url.origin === location.origin && url.pathname.startsWith(dataPath) &&
    /^[-a-z0-9]+\.json$/i.test(url.pathname.slice(dataPath.length)) && url.searchParams.has('v');
  if (region) {
    e.respondWith((async () => {
      const cached = await caches.match(e.request);
      if (cached) return cached;
      const response = await fetch(e.request);
      if (response.ok) e.waitUntil(cacheRegion(e.request, response.clone()));
      return response;
    })());
    return;
  }
  // своё приложение: сначала сеть (свежая версия), при отсутствии сети — кэш
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok && (url.origin === location.origin || url.hostname === 'unpkg.com')) {
        const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}));
      }
      return r;
    }).catch(() => caches.match(e.request))
  );
});

async function cacheRegion(request, response) {
  try {
    const cache = await caches.open(DATA_CACHE);
    const url = new URL(request.url);
    for (const key of await cache.keys()) {
      if (new URL(key.url).pathname === url.pathname && key.url !== request.url)
        await cache.delete(key);
    }
    await cache.put(request, response);
    const keys = await cache.keys();
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_DATA_FILES)))
      await cache.delete(key);
  } catch { /* переполненный кэш не должен мешать загрузке базы */ }
}

self.addEventListener('push', event => {
  let message = {};
  try { message = event.data?.json() || {}; } catch { /* показываем общий текст */ }
  const city = typeof message.city === 'string' ? message.city : '';
  event.waitUntil(self.registration.showNotification(message.title || 'Новые заведения в «Точке»', {
    body: message.body || 'Откройте карту и посмотрите новые заведения без указанного сайта.',
    icon: new URL('icons/icon-192.png', self.registration.scope).href,
    badge: new URL('icons/icon-192.png', self.registration.scope).href,
    tag: `tochka-new-${city}`,
    data: { url: new URL(`./?pushCity=${encodeURIComponent(city)}`, self.registration.scope).href }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = event.notification.data?.url || self.registration.scope;
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const windowClient of windows) {
      if (new URL(windowClient.url).origin === self.location.origin && new URL(windowClient.url).pathname.startsWith(new URL(self.registration.scope).pathname)) {
        await windowClient.navigate(target);
        return windowClient.focus();
      }
    }
    return clients.openWindow(target);
  })());
});
