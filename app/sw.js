// Service worker: la app y la ortofoto funcionan sin seÃ±al.
const SHELL = 'co26-app-v29';
const ORTO = 'co26-orto-v1';
const ARCHIVOS = [
  './', 'index.html', 'revision.html', 'manifest.webmanifest', 'css/app.css', 'css/revision.css',
  'lib/leaflet/leaflet.css', 'lib/leaflet/leaflet.js', 'lib/leaflet/images/marker-icon.png', 'lib/leaflet/images/marker-shadow.png',
  'data/capas.js', 'data/formulario.js', 'data/teselas.js', 'data/catastro_local.js',
  'data/config.js', 'js/sync.js', 'js/expr.js', 'js/db.js', 'js/mapa.js', 'js/zip.js', 'js/exportar.js', 'js/form.js', 'js/app.js', 'js/revision.js',
  'img/icon-192.png', 'img/icon-512.png', 'img/vacio.png',
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('co26-app-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/api/') || url.pathname.includes('/fotos_locales/')) return;
  if (url.pathname.includes('/tiles/')) {
    // ortofoto: primero el telÃ©fono, si no la red (y se guarda)
    e.respondWith(caches.open(ORTO).then(async c => {
      const hit = await c.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      try { const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r; }
      catch { return caches.match('img/vacio.png'); }
    }));
    return;
  }
  // app: red primero (para recibir actualizaciones), si no hay seÃ±al, la copia guardada
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const cp = r.clone(); caches.open(SHELL).then(c => c.put(e.request, cp)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
