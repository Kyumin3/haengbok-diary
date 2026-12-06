// 오프라인 지원: 앱 파일은 미리 캐시하고, 글꼴·Firebase SDK(CDN)는 처음 받을 때 캐시한다.
// 앱 파일을 고치면 VERSION을 올려야 폰에 새 버전이 깔린다.
const VERSION = 'v24';
const APP_CACHE = `haengbok-app-${VERSION}`;
const FONT_CACHE = 'haengbok-fonts';

const APP_FILES = [
  './', 'index.html', 'manifest.webmanifest',
  'css/tokens.css', 'css/app.css',
  'js/app.js', 'js/db.js', 'js/model.js', 'js/metrics.js', 'js/backup.js', 'js/xlsx.js',
  'js/askText.js', 'js/sync.js', 'js/photo.js', 'js/firebase-config.js', 'js/dupes.js', 'js/push.js', 'js/push-config.js',
  'js/ui/controls.js', 'js/ui/feedback.js', 'js/ui/icons.js', 'js/ui/cards.js',
  'js/screens/home.js', 'js/screens/quickSheet.js', 'js/screens/dupeSheet.js', 'js/screens/mealWalkSheet.js', 'js/screens/feedAlarmSheet.js', 'js/screens/detail.js',
  'js/screens/timeline.js', 'js/screens/stats.js', 'js/screens/ai.js', 'js/screens/settings.js',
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

/* ---------- 급여·산책 알림 (Web Push) ----------
 * 알림 서버(push-worker)가 보낸 내용: { title, body, label, tag, deviceId, deviceKey, api }
 * tag 'walk'는 산책 타이머 알림: 다시 알림 버튼 없이, 누르면 앱 홈을 연다.
 * 안드로이드는 알림창에 '10분 뒤'·'30분 뒤' 버튼을 단다 (js/model.js SNOOZE_MIN과 같은 값).
 * 아이폰은 버튼을 지원하지 않아, 알림을 누르면 앱의 급여 알림 시트에서 고른다.
 */
const SNOOZE_MIN = [10, 30];

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data?.text() || '' }; }
  const walk = d.tag === 'walk';
  const canAct = !walk && (self.Notification && Notification.maxActions) >= SNOOZE_MIN.length && d.api;
  e.waitUntil(self.registration.showNotification(d.title || '행복이 응가일기', {
    body: d.body || '',
    tag: d.tag || 'feed',
    renotify: true,
    requireInteraction: !walk,
    icon: 'icons/icon-192.png',
    badge: 'icons/favicon.png',
    actions: canAct ? SNOOZE_MIN.map((m) => ({ action: `s${m}`, title: `${m}분 뒤` })) : [],
    data: d,
  }));
});

self.addEventListener('notificationclick', (e) => {
  const n = e.notification;
  const d = n.data || {};
  n.close();

  // 알림창 버튼: 앱을 열지 않고 서버에 다시 알림을 부탁한다
  const m = /^s(\d+)$/.exec(e.action || '');
  if (m && d.api) {
    e.waitUntil(fetch(`${d.api}/snooze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: d.deviceId, deviceKey: d.deviceKey, minutes: Number(m[1]), label: d.label }),
    }).catch(() => {}));
    return;
  }

  // 알림 본문: 앱을 열고 급여 알림 시트를 띄운다 (산책 알림은 홈만 연다)
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (d.tag === 'walk') {
      if (wins[0]) { await wins[0].focus(); wins[0].postMessage({ type: 'walk-alarm' }); return; }
      await self.clients.openWindow(new URL('./#/', self.registration.scope).href);
      return;
    }
    if (wins[0]) {
      await wins[0].focus();
      wins[0].postMessage({ type: 'feed-alarm', label: d.label });
      return;
    }
    const url = new URL(`./?feed=1&label=${encodeURIComponent(d.label || '')}#/`, self.registration.scope);
    await self.clients.openWindow(url.href);
  })());
});
