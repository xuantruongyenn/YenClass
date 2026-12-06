const CACHE_NAME = 'hofuda-static-v1';
const PUBLIC_ASSETS = [
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/auth.css'
];
const PUBLIC_SET = new Set(PUBLIC_ASSETS);

const OFFLINE_HTML = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#087e8b">
<title>Ngoại tuyến · Hofuda</title>
<style>
  body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;font-family:system-ui,-apple-system,sans-serif;background:#f3f7f6;color:#203b46}
  main{max-width:380px;width:100%;background:#fff;border:1px solid #dfe8e6;border-radius:16px;padding:28px;text-align:center;box-shadow:0 12px 40px #173d4612}
  .mark{width:52px;height:52px;margin:0 auto 14px;border-radius:14px;background:#112f38;color:#eab56f;display:grid;place-items:center;font-weight:750;font-size:24px}
  h1{margin:0 0 8px;font-size:22px}
  p{margin:0 0 20px;color:#607880;font-size:14px;line-height:1.55}
  a.btn{display:inline-block;text-decoration:none;border-radius:10px;padding:11px 22px;background:#087e8b;color:#fff;font:650 15px/1 system-ui,sans-serif}
</style>
</head>
<body>
<main>
  <div class="mark" aria-hidden="true">H</div>
  <h1>Hofuda đang ngoại tuyến</h1>
  <p>Không có kết nối mạng để đồng bộ sổ lớp. Vui lòng kiểm tra Wi-Fi hoặc 4G/5G rồi thử lại.</p>
  <a class="btn" href="">Thử lại</a>
</main>
</body>
</html>`;

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.allSettled(PUBLIC_ASSETS.map(url => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Never intercept or cache private API endpoints.
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => new Response(OFFLINE_HTML, {
        status: 503,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
      }))
    );
    return;
  }

  if (PUBLIC_SET.has(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async cache => {
        const cached = await cache.match(request);
        const fetched = fetch(request).then(response => {
          if (response && response.ok) cache.put(request, response.clone());
          return response;
        }).catch(() => null);
        return cached || (await fetched) || Response.error();
      })
    );
  }
});
