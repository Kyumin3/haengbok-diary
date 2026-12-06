// 해시 라우터: #/ 홈, #/log 기록, #/stats 통계, #/ai AI, #/settings 설정, #/poop/:id 상세
import * as home from './screens/home.js';
import * as timeline from './screens/timeline.js';
import * as stats from './screens/stats.js';
import * as ai from './screens/ai.js';
import * as settings from './screens/settings.js';
import * as detail from './screens/detail.js';
import { icons } from './ui/icons.js';
import { db, migrateOldStools } from './db.js';
import { startSync } from './sync.js';
import { startPush } from './push.js';
import { openFeedAlarm } from './screens/feedAlarmSheet.js';

const TABS = [
  ['', '홈', icons.home], ['log', '기록', icons.list], ['stats', '통계', icons.stats], ['ai', 'AI', icons.ai], ['settings', '설정', icons.gear],
];

const app = document.getElementById('app');
let viewRef = document.getElementById('view');
const tabbar = document.getElementById('tabbar');

tabbar.innerHTML = TABS.map(([r, l, i]) => `<a class="tab" href="#/${r}" data-tab="${r}">${i}${l}</a>`).join('');

let current = null; // { cleanup, onData }
let navDepth = 0;
let renderSeq = 0;

function parse() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  return { name: parts[0] || '', id: parts[1], query: new URLSearchParams(qs) };
}

async function route() {
  const seq = ++renderSeq;
  const r = parse();
  if (current?.cleanup) current.cleanup();
  current = null;

  const screen = { '': home, log: timeline, stats, ai, settings, poop: detail }[r.name] || home;
  const isDetail = screen === detail;
  app.classList.toggle('no-tabbar', isDetail);
  tabbar.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === (screen === home ? '' : r.name)));

  // 이전 화면의 리스너가 남지 않도록 view를 새 요소로 바꾼다
  const fresh = viewRef.cloneNode(false);
  viewRef.replaceWith(fresh);
  viewRef = fresh;

  const res = await screen.render(fresh, r);
  if (seq !== renderSeq) { (typeof res === 'function' ? res : res?.cleanup)?.(); return; }
  current = typeof res === 'function' ? { cleanup: res } : res || {};
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', () => { navDepth++; route(); });

// 저장·삭제·가져오기 뒤 현재 화면 갱신
let pending = false;
window.addEventListener('data-changed', () => {
  migrateOldStools(); // 다른 폰에서 받은 예전 기록도 바꾼다
  if (pending) return;
  pending = true;
  queueMicrotask(async () => {
    pending = false;
    if (current?.onData) await current.onData();
    else if (current) {
      const y = window.scrollY;
      await route();
      window.scrollTo(0, y);
    }
  });
});

/** 상세 화면에서 뒤로: 앱 안에서 들어왔으면 history.back, 아니면 홈 */
export function goBack() {
  if (navDepth > 0) history.back();
  else location.hash = '#/';
}

// 저장소를 영구 보관으로 요청 (사파리가 7일 뒤 지우는 것을 막는 데 도움)
navigator.storage?.persist?.().catch(() => {});

// 급여 알림을 눌러 앱이 열리면(?feed) 밥 줬어요·다시 알림 시트를 띄운다
function checkFeedLink() {
  const q = new URLSearchParams(location.search);
  if (!q.has('feed')) return;
  const label = q.get('label');
  q.delete('feed'); q.delete('label');
  history.replaceState(null, '', `${location.pathname}${q.toString() ? `?${q}` : ''}${location.hash}`);
  openFeedAlarm(label);
}
// 앱이 이미 열려 있을 때 알림을 누르면 서비스 워커가 메시지로 알려 준다
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.type === 'feed-alarm') openFeedAlarm(e.data.label);
  else if (e.data?.type === 'walk-alarm' && location.hash !== '#/' && location.hash !== '') location.hash = '#/';
});

db.open().then(migrateOldStools).then(route).then(() => { startSync(); startPush(); checkFeedLink(); }).catch((e) => {
  viewRef.innerHTML = `<div class="empty">저장소를 열 수 없어요.<br>${e.message}<br>사생활 보호 모드라면 일반 모드로 열어 주세요.</div>`;
});

// 로컬 개발 중에는 캐시 때문에 수정이 안 보이므로 ?sw 를 붙였을 때만 등록
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
if ('serviceWorker' in navigator && location.protocol !== 'file:' && (!isLocal || location.search.includes('sw'))) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
