// 급여 알림 (Web Push)
// - 이 폰에서 받기 켜기·끄기: 브라우저 구독을 만들어 알림 서버(Cloudflare Worker)에 등록한다.
// - 오늘 식사가 바뀌면 다음 급여 시각을 계산해 서버에 알린다. 서버는 그 시각에 알림 켠 폰 모두에 푸시를 보낸다.
//   알림을 켜지 않은 폰도 로그인해 있으면 식사 변경은 보낸다 (다른 폰이 알림을 받으므로).
// - 같은 날 식사 변경 중 가장 나중 것(rev)만 서버에 남는다 → 오프라인이던 폰이 옛 일정으로 덮어쓰지 못한다.
import { PUSH_WORKER_URL, VAPID_PUBLIC_KEY } from './push-config.js';
import { db, getSetting, setSetting, ongoingWalk } from './db.js';
import { status as sync, idToken } from './sync.js';
import { nextFeeding, nowISO, todayKey, addDays, parseAt, hhmm, uuid, WALK_ALARM_CAP_MIN } from './model.js';

export const pushConfigured = () => !!(PUSH_WORKER_URL && VAPID_PUBLIC_KEY);
const online = () => navigator.onLine !== false;

export function pushEnv() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  return { ios, standalone, supported, permission: supported ? Notification.permission : 'unsupported' };
}

export async function deviceId() {
  let id = await getSetting('pushDeviceId');
  if (!id) { id = uuid(); await setSetting('pushDeviceId', id); }
  return id;
}

/** 알림을 눌러 앱을 막 연 경우 로그인 복원이 늦으므로 잠깐 기다린다. */
async function waitToken(ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const t = await idToken();
    if (t || Date.now() > end) return t;
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function api(path, body = {}) {
  if (!pushConfigured()) throw new Error('알림 서버가 아직 설정되지 않았어요');
  const token = await waitToken();
  if (!token) throw new Error('동기화에 로그인해야 알림을 쓸 수 있어요');
  let res;
  try {
    res = await fetch(PUSH_WORKER_URL.replace(/\/$/, '') + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ deviceId: await deviceId(), ...body }),
    });
  } catch { throw new Error('알림 서버에 연결하지 못했어요. 인터넷을 확인해 주세요'); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `알림 서버 오류 (${res.status})`);
  return j;
}

function keyBytes(b64u) {
  const s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function registration() {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new Error('앱 설치 정보(서비스 워커)가 없어요. 앱을 다시 열어 주세요');
  return reg;
}

/**
 * 이 폰의 알림 구독을 만든다. kinds: { feed, walk } 이 폰에서 받을 알림 종류.
 * 권한 요청은 버튼 누른 직후 첫 동작이어야 한다 (아이폰 조건).
 */
export async function enablePush(kinds = { feed: true, walk: true }) {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('알림이 허용되지 않았어요. 폰 설정에서 이 앱의 알림을 허용해 주세요');
  const reg = await registration();
  const sub = (await reg.pushManager.getSubscription())
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) });
  await api('/subscribe', {
    subscription: sub.toJSON(), label: await getSetting('role'),
    feed: !!kinds.feed, walk: !!kinds.walk, skipOthersWalk: !!(await getSetting('walkPushSkipOthers')),
  });
  await setSetting('pushOn', true);
  await setSetting('pushFeed', !!kinds.feed);
  await setSetting('pushWalk', !!kinds.walk);
  await syncFeedSchedule(true);
  await syncWalkPush(true);
}

export async function disablePush() {
  await setSetting('pushOn', false);
  await setSetting('pushFeed', false);
  await setSetting('pushWalk', false);
  try { await api('/unsubscribe'); } finally {
    const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    await sub?.unsubscribe().catch(() => {});
  }
}

export const isPushOn = () => getSetting('pushOn');

/**
 * 이 폰이 받는 알림 종류. 구독(pushOn)이 있어야 켜진 것으로 본다.
 * 종류를 나누기 전에 알림을 켠 폰은 pushFeed·pushWalk 값이 없으므로 둘 다 받는 것으로 본다 (서버도 같음).
 */
export function pushKinds(s) {
  const sub = !!s.pushOn && pushEnv().permission === 'granted';
  return { sub, feed: sub && s.pushFeed !== false, walk: sub && s.pushWalk !== false };
}

/**
 * 급여·산책 알림을 따로 켜고 끈다. cur는 화면에 그려진 지금 상태(pushKinds 결과).
 * 구독이 없으면 권한 요청부터 해야 하므로(아이폰), 이 함수 첫 동작 전에 다른 await를 두지 않는다.
 */
export async function setPushKind(kind, on, cur) {
  const next = { feed: cur.feed, walk: cur.walk, [kind]: on };
  if (on && !cur.sub) return enablePush(next);
  if (!next.feed && !next.walk) return disablePush();
  await api('/prefs', { [kind]: on });
  await setSetting(kind === 'feed' ? 'pushFeed' : 'pushWalk', on);
  if (on && kind === 'feed') await syncFeedSchedule(true);
  if (on && kind === 'walk') await syncWalkPush(true);
}

/** { sched: { dueAt(ms), label } | null, subscribed, devices } */
export const pushStatus = () => api('/status');
export const testPush = () => api('/test');
export const snooze = (minutes) => api('/snooze', { minutes });

/** 상대방이 시작한 산책 알림을 이 폰에서 받지 않기 (급여 알림과 별개) */
export async function setWalkSkipOthers(on) {
  await api('/prefs', { skipOthersWalk: !!on });
  await setSetting('walkPushSkipOthers', !!on);
}

/* ---------- 산책 타이머 알림을 서버에 알리기 ----------
 * 진행 중인 산책이 있으면 { walk }를, 이 폰이 알고 있던 산책이 끝났거나 지워졌으면 { end: id }를 보낸다.
 * 서버는 한 번 끝난 산책 id는 다시 시작하지 않으므로, 늦게 동기화된 폰이 끝난 산책을 되살리지 못한다.
 * 산책 기록을 받은 폰 모두가 보내지만, 같은 내용이면 서버는 덮어쓰기만 한다.
 */
let walkBusy = false, walkAgain = false;
export async function syncWalkPush(force = false) {
  if (!pushConfigured() || !sync.user) return;
  if (!online()) return setSetting('walkPushPending', true);
  if (walkBusy) { walkAgain = true; return; }
  walkBusy = true;
  try {
    const w = await ongoingWalk();
    const sent = (await getSetting('walkPushSent')) || null; // { id, sig }
    const ends = new Set((await getSetting('walkPushEnds')) || []);
    if (sent && sent.id !== w?.id) ends.add(sent.id);
    for (const id of ends) {
      await api('/walk', { end: id });
      ends.delete(id);
      await setSetting('walkPushEnds', [...ends]);
      if (sent?.id === id) await setSetting('walkPushSent', null);
    }
    if (w) {
      const body = {
        walk: {
          id: w.id,
          startAt: parseAt(w.at).getTime(),
          every: Number(await getSetting('walkAlarmEvery')) || 0,
          cap: WALK_ALARM_CAP_MIN,
          startedBy: w.startedBy || null,
          dogName: (await getSetting('dogName')) || '행복이',
        },
      };
      const sig = JSON.stringify(body);
      if (force || sig !== sent?.sig) {
        await api('/walk', body);
        await setSetting('walkPushSent', { id: w.id, sig });
      }
    }
    await setSetting('walkPushPending', false);
  } catch {
    await setSetting('walkPushPending', true);
  } finally {
    walkBusy = false;
    if (walkAgain) { walkAgain = false; syncWalkPush(); }
  }
}

/** 이 폰에서 산책을 끝내거나 지웠을 때: 서버 알림을 꼭 멈추도록 끝낸 id를 남겨 둔다 */
export async function markWalkEnded(id) {
  const ends = new Set((await getSetting('walkPushEnds')) || []);
  ends.add(id);
  await setSetting('walkPushEnds', [...ends]);
}

/* ---------- 다음 급여 시각을 서버에 알리기 ---------- */
async function todayMeals() {
  const t = todayKey();
  return db.meals.where('at').between(t, addDays(t, 1), true, false).toArray(); // 지운 기록(tombstone) 포함
}

let busy = false, again = false;
/** 오늘 식사로 다음 급여 시각을 계산해 서버에 보낸다. 지난번에 보낸 것과 같으면 보내지 않는다. */
export async function syncFeedSchedule(force = false) {
  if (!pushConfigured() || !sync.user) return;
  if (!online()) return setSetting('feedPushPending', true);
  if (busy) { again = true; return; }
  busy = true;
  try {
    const rows = await todayMeals();
    const rev = rows.reduce((m, r) => (r.updatedAt > m ? r.updatedAt : m), '');
    if (!rev) return; // 오늘 식사 기록이 아직 없다
    const next = nextFeeding(rows.filter((r) => !r.deleted).map((r) => r.at), nowISO());
    const dogName = (await getSetting('dogName')) || '행복이';
    const body = {
      rev,
      dueAt: next ? parseAt(next.dueAt).getTime() : null,
      label: next?.label ?? null,
      title: next ? `${dogName} 배고파요 🐾` : null,
      body: next ? `${next.label} 시간이에요 · 마지막 밥 ${hhmm(next.basisAt)}` : null,
    };
    const sig = JSON.stringify(body);
    if (!force && sig === (await getSetting('feedPushSent'))) return;
    await api('/schedule', body);
    await setSetting('feedPushSent', sig);
    await setSetting('feedPushPending', false);
  } catch {
    await setSetting('feedPushPending', true); // 다음에 인터넷이 되거나 앱을 다시 열 때 보낸다
  } finally {
    busy = false;
    if (again) { again = false; syncFeedSchedule(); }
  }
}

let timer;
const later = (ms = 1500) => { clearTimeout(timer); timer = setTimeout(() => { syncFeedSchedule(); syncWalkPush(); }, ms); };

export function startPush() {
  if (!pushConfigured()) return;
  // 식사 저장·삭제·합치기·다른 폰에서 받은 변경 모두 data-changed로 온다
  window.addEventListener('data-changed', () => later());
  window.addEventListener('online', () => later(500));
  window.addEventListener('sync-status', () => { if (sync.user) later(); });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && ((await getSetting('feedPushPending')) || (await getSetting('walkPushPending')))) later(500);
  });
}
