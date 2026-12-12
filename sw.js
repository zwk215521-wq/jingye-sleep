/* 静夜 · Service Worker：代码网络优先(防旧缓存) + 离线音频包缓存优先(省流秒开) */
const CACHE = 'jingye-v7';
const ASSETS = [
  './', 'index.html', 'css/style.css?v=7', 'js/audio.js?v=7', 'js/data.js?v=7', 'js/app.js?v=7',
  'manifest.webmanifest', 'icons/icon.svg', 'voices/manifest.json?v=7',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return; // 本地动态接口不缓存

  // 大体积人声音频包：缓存优先，下载一次后离线秒开、不再重复消耗流量
  if (url.pathname.endsWith('.mp3')) {
    e.respondWith(
      caches.match(e.request, { ignoreSearch: true }).then((hit) => {
        if (hit) return hit;
        return fetch(e.request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // 页面与脚本资源：绕过中间 HTTP 缓存(no-cache)，有更新立刻生效，断网自动回落缓存
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
