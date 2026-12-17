// Keeps a copy of the app's files so it opens without a connection.
// Each request is answered from the copy at once, and the copy is refreshed
// from the network in the background, so a new version shows up on the
// visit after it is published.

const CACHE = 'digit-guesser-v3';
const FILES = [
  './',
  'index.html',
  'css/style.css',
  'js/app.js',
  'js/boot.js',
  'js/codes.js',
  'js/db.js',
  'js/projects.js',
  'manifest.webmanifest',
  'fonts/cinzel.woff2',
  'icons/icon.svg',
  'icons/icon-180.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(FILES))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // Only this app's old copies: other sites on the same host share this storage.
      .then((keys) => keys.filter((k) => k.startsWith('digit-guesser-') && k !== CACHE))
      .then((old) => Promise.all(old.map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(answer(event));
});

async function answer(event) {
  const { request } = event;
  const cache = await caches.open(CACHE);
  const copy = await cache.match(request, { ignoreSearch: true });
  const fresh = fetch(request).then((response) => {
    if (response.ok) cache.put(request, response.clone());
    return response;
  });
  if (copy) {
    event.waitUntil(fresh.catch(() => {}));
    return copy;
  }
  try {
    return await fresh;
  } catch (err) {
    if (request.mode === 'navigate') {
      const page = await cache.match('./');
      if (page) return page;
    }
    throw err;
  }
}
