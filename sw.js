/* MyPhoto — service worker : coquille hors ligne + cache des photos */
const SHELL = 'myphoto-shell-v4';
const IMAGES = 'myphoto-images-v1';
const COEUR = ['./', './index.html', './envoyer.html', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(COEUR)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(cles => Promise.all(cles.filter(c => c !== SHELL && c !== IMAGES).map(c => caches.delete(c))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('message', e => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });

async function cacheDAbord(req) {
  const c = await caches.open(IMAGES);
  const deja = await c.match(req, { ignoreVary: true });
  if (deja) return deja;
  let res;
  try { res = await fetch(req.url, { mode: 'cors', credentials: 'omit' }); }
  catch (e) { res = await fetch(req); }
  if (res && (res.ok || res.type === 'opaque')) {
    await c.put(req, res.clone());
    const cles = await c.keys();
    if (cles.length > 400) for (const k of cles.slice(0, cles.length - 400)) await c.delete(k);
  }
  return res;
}

async function reseauDAbord(req, secours) {
  const c = await caches.open(SHELL);
  try {
    const res = await fetch(req);
    if (res && res.ok) await c.put(req, res.clone());
    return res;
  } catch (e) {
    const deja = (await c.match(req, { ignoreVary: true })) || (secours && await c.match(secours));
    if (deja) return deja;
    if (req.url.endsWith('photos.json'))
      return new Response('{"photos":[],"maj":null,"horsLigne":true}', { headers: { 'Content-Type': 'application/json' } });
    return Response.error();
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === self.location.origin) {
    if (req.mode === 'navigate') {
      const secours = u.pathname.endsWith('/envoyer.html') ? './envoyer.html' : './index.html';
      e.respondWith(reseauDAbord(req, secours)); return;
    }
    if (u.pathname.endsWith('/photos.json')) { e.respondWith(reseauDAbord(req)); return; }
    if (/\/(thumbs|icons)\//.test(u.pathname) || /\.(svg|webmanifest|png)$/.test(u.pathname)) {
      e.respondWith(cacheDAbord(req)); return;
    }
    return;
  }
  if ((u.hostname === 'cdn.jsdelivr.net' || u.hostname === 'unpkg.com') && u.pathname.includes('/megajs@')) {
    e.respondWith(cacheDAbord(req)); return;
  }
  if (/github(usercontent)?\.com$/.test(u.hostname) && u.pathname.includes('/releases/download/')) {
    e.respondWith(cacheDAbord(req));
  }
});
