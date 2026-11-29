/* 我的账本 PWA Service Worker：离线缓存 + 导航兜底 + 版本更新 */
const CACHE_VERSION = 'v2';
const CACHE_PREFIX = 'bank-pwa-';
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;

// Service Worker 位于构建 base 目录下（本地为 /，线上为 /bank/）
const APP_SCOPE = new URL('./', self.location.href);
const APP_SHELL = [
  '',
  'index.html',
  'manifest.json',
  'icon.webp',
  'apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
].map((path) => new URL(path, APP_SCOPE).href);

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

// 首次安装即缓存应用外壳与构建产物（含带 hash 的 JS/CSS/字体/图片），保证离线可用
async function precache() {
  const cache = await caches.open(CACHE_NAME);
  const urls = new Set(APP_SHELL);

  try {
    const response = await fetch(new URL('precache-manifest.json', APP_SCOPE), { cache: 'reload' });
    if (response.ok) {
      const { files } = await response.json();
      files.forEach((file) => urls.add(new URL(file, APP_SCOPE).href));
    }
  } catch {
    // 清单不存在时仅预缓存应用外壳
  }

  await Promise.all(
    [...urls].map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)),
  );
}

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheKeys = await caches.keys();
    await Promise.all(
      cacheKeys
        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map((key) => caches.delete(key)),
    );
    await self.clients.claim();
  })());
});

// 页面侧点击「立即更新」后让等待中的新 SW 直接接管
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(APP_SCOPE.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }

  // Vite 构建产物文件名带 hash，可长期缓存
  if (url.pathname.includes('/assets/')) {
    event.respondWith(cacheFirst(request));
    return;
  }

  event.respondWith(staleWhileRevalidate(request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return (await cache.match(request))
      || (await cache.match(new URL('index.html', APP_SCOPE).href))
      || (await cache.match(APP_SCOPE.href))
      || Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response && response.ok) {
    cache.put(request, response.clone());
  }
  return response;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);

  const network = fetch(request).then((response) => {
    if (response && response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  }).catch(() => undefined);

  return cached || (await network) || Response.error();
}
