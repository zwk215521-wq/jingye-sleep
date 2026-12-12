/* 静夜 · Service Worker：缓存全部静态资源，实现完全离线 */
const CACHE = 'jingye-v6';
const ASSETS = [
  './', 'index.html', 'css/style.css', 'js/audio.js', 'js/data.js', 'js/app.js',
  'manifest.webmanifest', 'icons/icon.svg', 'voices/manifest.json',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// 网络优先、失败回落缓存：在线时总能拿到最新版本，离线时照常使用
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/api/')) return; // 语音接口直连本地服务
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
