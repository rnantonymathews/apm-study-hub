const CACHE_NAME = 'apm-study-hub-v51';

const APP_SHELL_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './hub/styles.css',
  './hub/app.js',
  './hub/finale-player.js',
  './hub/finale-flowchart.js',
  './hub/ai.js',
  './hub/live-tutor.js',
  './hub/live-pcm-worklet.js',
  './hub/notebook.js',
  './hub/pdf-reader.js',
  './hub/icons/icon.svg',
  './hub/icons/icon-192.png',
  './hub/icons/icon-512.png',
  './hub/vendor/pdfjs/pdf.min.mjs',
  './hub/vendor/pdfjs/pdf.worker.min.mjs',
  './hub/vendor/pdfjs/pdf_viewer.css',
  './hub/data/chapters.json',
  './hub/data/chapter-podcasts.json',
  './hub/data/finale-series.json',
  './hub/data/finale-flowchart.json',
  './hub/data/glance-excel.json',
  './hub/data/formulas.json',
  './hub/data/flashcards.json',
  './hub/data/discussions.json',
  './hub/data/questions.json',
  './hub/data/cbe-cases.json',
  './hub/data/flowcharts.json',
  './hub/data/acca-articles.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.pathname.startsWith('/api/')) return;

  // Never cache partial 206 byte-range responses (Cache API rejects 206); pass through directly
  if (req.headers.has('range')) {
    event.respondWith(fetch(req));
    return;
  }

  // Network-first for HTML / JS / CSS and updated JSON datasets
  const isCode =
    req.mode === 'navigate' ||
    /\.(html|js|mjs|css)$/i.test(url.pathname) ||
    url.pathname.endsWith('/acca-articles.json') ||
    url.pathname.endsWith('/chapter-podcasts.json') ||
    url.pathname.endsWith('/finale-series.json') ||
    url.pathname.endsWith('/finale-flowchart.json') ||
    url.pathname.endsWith('/glance-excel.json') ||
    url.pathname.endsWith('/cbe-cases.json') ||
    url.pathname.endsWith('/');
  if (isCode) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Cache-first for JSON bundles, PDFs, and icons (and cache opened chapter PDFs automatically for offline reading!)
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});
