// 오프라인 지원: 앱 파일은 미리 캐시하고, 글꼴·Firebase SDK(CDN)는 처음 받을 때 캐시한다.
// 앱 파일을 고치면 VERSION을 올려야 폰에 새 버전이 깔린다.
const VERSION = 'v10';
const APP_CACHE = `haengbok-app-${VERSION}`;
const FONT_CACHE = 'haengbok-fonts';

const APP_FILES = [
  './', 'index.html', 'manifest.webmanifest',
  'css/tokens.css', 'css/app.css',
  'js/app.js', 'js/db.js', 'js/model.js', 'js/metrics.js', 'js/backup.js',
  'js/sync.js', 'js/photo.js', 'js/firebase-config.js', 'js/dupes.js',
  'js/ui/controls.js', 'js/ui/feedback.js', 'js/ui/icons.js', 'js/ui/cards.js',
  'js/screens/home.js', 'js/screens/quickSheet.js', 'js/screens/dupeSheet.js', 'js/screens/mealWalkSheet.js', 'js/screens/detail.js',
  'js/screens/timeline.js', 'js/screens/stats.js', 'js/screens/settings.js',
  'vendor/dexie.mjs',
  'assets/haengbok-face.png',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP_CACHE).then((c) => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('haengbok-app-') && k !== APP_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 글꼴 CDN: 캐시 우선
  if (url.hostname === 'cdn.jsdelivr.net' || (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/'))) {
    e.respondWith(
      caches.open(FONT_CACHE).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') c.put(req, res.clone());
        return res;
      }).catch(() => new Response('', { status: 504 }))
    );
    return;
  }
  if (url.origin !== location.origin) return;

  // 화면 이동은 항상 index.html (해시 라우팅)
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('index.html').then((hit) => hit || fetch(req)));
    return;
  }
  // 앱 파일: 캐시 우선, 없으면 네트워크
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
});
