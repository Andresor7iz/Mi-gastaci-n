// Service worker: guarda la app para que abra sin internet.
// Sube VERSION cada vez que cambies archivos de la app.
const VERSION = 'gq-v10';
const ARCHIVOS = ['./', 'index.html', 'styles.css', 'effects.js', 'app.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !k.startsWith(VERSION)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Tipografías de Google Fonts: caché primero, así funcionan sin internet tras la primera carga
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(VERSION + '-fuentes').then(c => c.match(e.request).then(r => r || fetch(e.request).then(res => {
      if (res.ok || res.type === 'opaque') c.put(e.request, res.clone());
      return res;
    }))));
    return;
  }
  if (url.origin !== location.origin) return; // Google Sheets va directo a la red
  // Red primero (para recibir actualizaciones), caché si no hay conexión.
  e.respondWith(
    // no-cache: siempre pregunta al servidor si hay versión nueva (evita la caché HTTP de 10 min de GitHub Pages)
    fetch(url.href, { cache: 'no-cache' }).then(r => {
      if (!r.ok) throw new Error(r.status);
      const copia = r.clone();
      caches.open(VERSION).then(c => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
