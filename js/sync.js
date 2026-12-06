// Firestore 동기화
// - 화면은 지금처럼 Dexie(이 폰)만 읽고 쓴다. 이 모듈이 뒤에서 서버와 맞춘다.
// - 보내기: db.outbox에 쌓인 변경을 서버로 올린다 (오프라인이면 나중에).
// - 받기: serverAt(서버 시각)이 마지막으로 받은 시각 이후인 문서만 구독한다 → 읽기 횟수 최소화.
// - 충돌: updatedAt이 더 늦은 쪽이 남는다.
import { firebaseConfig } from './firebase-config.js';
import { db, SYNC_STORES, SHARED_SETTINGS, enqueue, notifyChange, getSetting, estimateRecordBytes } from './db.js';

const FB = 'https://www.gstatic.com/firebasejs/10.14.1';
const BATCH_MAX = 400;
const USAGE_TTL = 30 * 60000;

export const status = {
  configured: !!firebaseConfig,
  ready: false,     // SDK 로드 완료
  user: null,       // 로그인한 이메일
  pending: 0,       // 보낼 변경 수
  lastSyncAt: null,
  error: null,
};

let F, A, fs, auth;          // firestore 모듈, auth 모듈, 인스턴스
let unsubs = [];
let flushing = false;
let flushAgain = false;
let usageTimer = null;

const emit = () => window.dispatchEvent(new CustomEvent('sync-status'));
const setSetting = (key, value) => db.settings.put({ key, value }); // outbox를 건드리지 않는 내부용
const online = () => navigator.onLine !== false;

function friendly(e) {
  const c = e?.code || '';
  if (c.includes('permission-denied')) return '이 계정은 접근 권한이 없어요 (firestore.rules의 허용 이메일 확인)';
  if (c.includes('resource-exhausted')) return 'Firebase 무료 한도를 넘었어요. 내일 다시 시도되거나, 사진을 지워 공간을 늘려 주세요';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found')) return '이메일 또는 비밀번호가 맞지 않아요';
  if (c.includes('too-many-requests')) return '시도가 너무 많아요. 잠시 뒤에 다시 해 주세요';
  if (c.includes('network')) return '인터넷 연결을 확인해 주세요';
  return e?.message || String(e);
}

/* ---------- 시작 ---------- */
export async function startSync() {
  await countPending();
  if (!firebaseConfig) return emit();
  try {
    const [appM, authM, fsM] = await Promise.all([
      import(`${FB}/firebase-app.js`), import(`${FB}/firebase-auth.js`), import(`${FB}/firebase-firestore.js`),
    ]);
    F = fsM; A = authM;
    const app = appM.initializeApp(firebaseConfig);
    fs = F.initializeFirestore(app, { ignoreUndefinedProperties: true });
    auth = A.getAuth(app);
    status.ready = true;
  } catch (e) {
    // 오프라인으로 처음 켰을 때 등: 이번에는 이 폰에만 저장하고 다음 실행 때 다시 시도
    status.error = '동기화 모듈을 불러오지 못했어요 (오프라인?)';
    return emit();
  }

  A.onAuthStateChanged(auth, (u) => {
    stopListeners();
    status.user = u?.email || null;
    status.error = null;
    emit();
    notifyChange();
    if (u) { startListeners(); flush(); refreshUsage(); }
  });

  window.addEventListener('outbox-changed', () => { countPending(); flush(); });
  window.addEventListener('online', () => flush());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { flush(); refreshUsage(); } });
  window.addEventListener('photos-deleted', () => scheduleUsage(3000));
  emit();
}

export async function login(email, password) {
  if (!auth) throw new Error(status.error || '동기화가 설정되지 않았어요');
  try { await A.signInWithEmailAndPassword(auth, email, password); }
  catch (e) { throw new Error(friendly(e)); }
}
export async function logout() { if (auth) await A.signOut(auth); }
/** 알림 서버에 보낼 Firebase ID 토큰. 로그인 전이면 null */
export async function idToken() { return auth?.currentUser ? auth.currentUser.getIdToken() : null; }

/* ---------- 받기 ---------- */
function stopListeners() { unsubs.forEach((u) => u()); unsubs = []; }

async function startListeners() {
  const seeded = (await getSetting('syncSeeded')) || {};
  for (const store of SYNC_STORES) {
    const since = (await getSetting(`pull:${store}`)) || 0;
    const q = F.query(F.collection(fs, store), F.where('serverAt', '>=', F.Timestamp.fromMillis(since)), F.orderBy('serverAt'));
    let first = true;
    unsubs.push(F.onSnapshot(q, async (snap) => {
      const docs = snap.docChanges().filter((c) => c.type !== 'removed').map((c) => c.doc);
      await applyRemote(store, docs);
      // 이 폰에서 처음 로그인했을 때: 서버에 없는 기존 기록을 올린다
      if (first && !snap.metadata.fromCache) {
        first = false;
        if (!seeded[store]) {
          const remoteIds = new Set(snap.docs.map((d) => d.id));
          const locals = await db[store].toArray();
          for (const r of locals) if (!remoteIds.has(r.id)) await enqueue(store, r.id);
          seeded[store] = true;
          await setSetting('syncSeeded', seeded);
        }
      }
      status.lastSyncAt = new Date().toISOString();
      emit();
    }, onListenError));
  }
  unsubs.push(F.onSnapshot(F.doc(fs, 'shared', 'settings'), applySharedSettings, onListenError));
}

function onListenError(e) { status.error = friendly(e); emit(); }

async function applyRemote(store, docs) {
  if (!docs.length) return;
  const recs = docs.map((d) => { const { serverAt, ...r } = d.data(); return { r: { ...r, id: d.id }, ms: serverAt?.toMillis?.() || 0 }; })
    .filter(({ r }) => typeof r.at === 'string');
  const ids = recs.map(({ r }) => r.id);
  const [locals, queued] = await Promise.all([db[store].bulkGet(ids), db.outbox.bulkGet(ids.map((i) => `${store}/${i}`))]);
  const toPut = [], dropQueue = [], dropPhotos = [], toPush = [];
  let maxMs = 0;
  recs.forEach(({ r, ms }, i) => {
    maxMs = Math.max(maxMs, ms);
    const cur = locals[i];
    const a = r.updatedAt || '', b = cur?.updatedAt || '';
    if (!cur || a > b) {
      toPut.push(r);
      if (queued[i]) dropQueue.push(queued[i].key);
      if (cur?.photoId && cur.photoId !== r.photoId) dropPhotos.push(cur.photoId);
    } else if (a < b && !queued[i]) {
      toPush.push(r.id); // 이 폰 쪽이 더 최신인데 서버가 옛 값 → 다시 올린다
    }
  });
  if (toPut.length || dropQueue.length || dropPhotos.length) {
    await db.transaction('rw', db[store], db.outbox, db.photos, async () => {
      if (toPut.length) await db[store].bulkPut(toPut);
      if (dropQueue.length) await db.outbox.bulkDelete(dropQueue);
      if (dropPhotos.length) await db.photos.bulkDelete(dropPhotos);
    });
  }
  for (const id of toPush) await enqueue(store, id);
  const since = (await getSetting(`pull:${store}`)) || 0;
  if (maxMs > since) await setSetting(`pull:${store}`, maxMs);
  if (toPut.length) { notifyChange(); countPending(); }
}

async function applySharedSettings(snap) {
  const localAt = (await getSetting('sharedUpdatedAt')) || '';
  const queued = await db.outbox.get('shared/settings');
  if (!snap.exists()) {
    if (localAt && !queued) await enqueue('shared', 'settings');
    return;
  }
  const remote = snap.data();
  if ((remote.updatedAt || '') > localAt) {
    for (const k of SHARED_SETTINGS) if (k in remote) await setSetting(k, remote[k]);
    await setSetting('sharedUpdatedAt', remote.updatedAt);
    if (queued) await db.outbox.delete(queued.key);
    notifyChange();
  } else if ((remote.updatedAt || '') < localAt && !queued) {
    await enqueue('shared', 'settings');
  }
}

/* ---------- 보내기 ---------- */
async function countPending() {
  status.pending = await db.outbox.count();
  emit();
}

export async function flush() {
  if (!status.ready || !auth?.currentUser || !online()) return;
  if (flushing) { flushAgain = true; return; }
  flushing = true;
  try {
    do {
      flushAgain = false;
      const items = (await db.outbox.toArray()).sort((a, b) => (a.queuedAt < b.queuedAt ? -1 : 1));
      const photos = items.filter((i) => i.kind === 'photos');
      // AI 일기는 따로 올린다: 서버 규칙에 aiNotes를 아직 안 넣었어도 다른 기록은 올라가게
      const ai = items.filter((i) => i.kind === 'aiNotes');
      const others = items.filter((i) => i.kind !== 'photos' && i.kind !== 'aiNotes');
      for (let i = 0; i < others.length; i += BATCH_MAX) await pushBatch(others.slice(i, i + BATCH_MAX));
      for (let i = 0; i < ai.length; i += BATCH_MAX) await pushBatch(ai.slice(i, i + BATCH_MAX));
      for (const p of photos) await pushPhoto(p);
      if (photos.length) scheduleUsage(3000);
    } while (flushAgain);
    status.error = null;
    status.lastSyncAt = new Date().toISOString();
  } catch (e) {
    status.error = friendly(e);
  } finally {
    flushing = false;
    await countPending();
  }
}

/** 올리는 동안 다시 바뀐 항목은 지우지 않는다 */
async function done(items) {
  await db.transaction('rw', db.outbox, async () => {
    const cur = await db.outbox.bulkGet(items.map((i) => i.key));
    const stale = items.filter((it, i) => cur[i] && cur[i].queuedAt === it.queuedAt).map((i) => i.key);
    await db.outbox.bulkDelete(stale);
  });
}

async function pushBatch(items) {
  const batch = F.writeBatch(fs);
  const serverAt = F.serverTimestamp();
  for (const it of items) {
    if (it.kind === 'shared') {
      const s = {};
      for (const k of SHARED_SETTINGS) s[k] = (await db.settings.get(k))?.value ?? null;
      batch.set(F.doc(fs, 'shared', 'settings'), { ...s, updatedAt: (await getSetting('sharedUpdatedAt')) || new Date().toISOString(), serverAt });
    } else if (SYNC_STORES.includes(it.kind)) {
      const rec = await db[it.kind].get(it.id);
      if (rec) batch.set(F.doc(fs, it.kind, it.id), { ...rec, serverAt });
    }
  }
  await batch.commit();
  await done(items);
}

async function pushPhoto(it) {
  const ref = F.doc(fs, 'photos', it.id);
  if (it.op === 'delete') {
    await F.deleteDoc(ref);
  } else {
    const p = await db.photos.get(it.id);
    if (p) await F.setDoc(ref, { data: p.data, poopId: p.poopId, at: p.at, bytes: p.data.length + 150, serverAt: F.serverTimestamp() });
  }
  await done([it]);
}

/* ---------- 사진 원본 받기 ---------- */
/** 이 폰에 있으면 바로, 없으면 서버에서 받아 캐시한다. 못 받으면 null. */
export async function getPhoto(id) {
  if (!id) return null;
  const local = await db.photos.get(id);
  if (local) return local.data;
  if (!status.ready || !auth?.currentUser || !online()) return null;
  try {
    const snap = await F.getDoc(F.doc(fs, 'photos', id));
    if (!snap.exists()) return null;
    const { data, poopId, at } = snap.data();
    await db.photos.put({ id, data, poopId, at });
    return data;
  } catch { return null; }
}

/* ---------- 저장 공간 ---------- */
function scheduleUsage(ms) {
  clearTimeout(usageTimer);
  usageTimer = setTimeout(() => refreshUsage(true), ms);
}

/** 서버의 사진 용량 합계(집계 쿼리, 읽기 1회)와 기록 어림값을 settings.usage에 저장한다 */
export async function refreshUsage(force = false) {
  if (!status.ready || !auth?.currentUser || !online()) return;
  const prev = await getSetting('usage');
  if (!force && prev && Date.now() - new Date(prev.checkedAt) < USAGE_TTL) return;
  try {
    const agg = await F.getAggregateFromServer(F.collection(fs, 'photos'), { bytes: F.sum('bytes'), n: F.count() });
    const { bytes, n } = agg.data();
    await setSetting('usage', { photoBytes: bytes || 0, photoCount: n || 0, recordBytes: await estimateRecordBytes(), checkedAt: new Date().toISOString() });
    notifyChange();
  } catch (e) {
    status.error = friendly(e);
    emit();
  }
}
