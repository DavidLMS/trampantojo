// Guarda la app para que funcione sin conexión. Sirve lo guardado y actualiza por detrás.
const C = 'trampantojo-v1';
const SHELL = ['./', 'index.html', 'guia.html', 'css/app.css', 'css/guia.css', 'icon.svg', 'manifest.webmanifest', 'assets/demo.mp4', 'vendor/mediabunny.min.mjs', 'vendor/mediabunny-aac-encoder.min.mjs', ...['app', 'store', 'keyer', 'media', 'player', 'bench', 'export', 'ai'].map(f => `js/${f}.js`)];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('trampantojo-') && x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || e.request.headers.has('range')) return;
  e.respondWith(caches.open(C).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});
