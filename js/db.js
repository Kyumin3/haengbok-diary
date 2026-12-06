import Dexie from '../vendor/dexie.mjs';
import { uuid, minutesBetween, OLD_STOOL_BEFORE } from './model.js';

export const db = new Dexie('haengbok');
db.version(1).stores({
  poops: 'id, at, status, updatedAt',
  meals: 'id, at, updatedAt',
  walks: 'id, at, updatedAt',
  settings: 'key',
});
// v2: 사진 원본(이 폰 캐시), 서버로 보낼 변경 목록(outbox)
db.version(2).stores({
  photos: 'id',
  outbox: 'key',
});
// v3: AI 일기 (AI에게 물어본 질문과 받은 답)
db.version(3).stores({
  aiNotes: 'id, at, updatedAt',
});

export const STORES = ['poops', 'meals', 'walks'];
/** 서버와 주고받는 기록. AI 일기는 중복 찾기·백업·엑셀에는 넣지 않아 STORES와 따로 둔다. */
export const SYNC_STORES = [...STORES, 'aiNotes'];
/** 두 폰이 같이 쓰는 설정. 역할·마지막 백업 같은 건 폰마다 다르다. */
export const SHARED_SETTINGS = ['dogName', 'photo', 'customSignals', 'dupesIgnored', 'walkAlarmEvery'];
const stamp = () => new Date().toISOString();
const alive = (r) => !r.deleted;

// 변경 알림: 화면이 다시 그려지도록
export function notifyChange() { window.dispatchEvent(new CustomEvent('data-changed')); }

/* ---------- 동기화 대기열 ---------- */
/** kind: poops|meals|walks|aiNotes|photos|shared. 같은 key는 마지막 요청만 남는다. */
export async function enqueue(kind, id, extra = {}) {
  await db.outbox.put({ key: `${kind}/${id}`, kind, id, ...extra, queuedAt: stamp() });
  window.dispatchEvent(new CustomEvent('outbox-changed'));
}

/* ---------- 설정 ---------- */
const SETTING_DEFAULTS = {
  dogName: '행복이', role: null, photo: null, lastBackupAt: null,
  customSignals: [], dupesIgnored: [], lastMealGrams: 22, lastProbiotic: false, lastWalkMinutes: 30, lastWalkKind: '산책',
  walkAlarmEvery: 10, walkPushSkipOthers: false,
  aiDraft: null, // AI 탭에서 만든 데이터·쓰던 답 (이 폰에만)
  usage: null, // { photoBytes, photoCount, recordBytes, checkedAt }
};
export async function getSettings() {
  const rows = await db.settings.toArray();
  const s = { ...SETTING_DEFAULTS };
  for (const r of rows) s[r.key] = r.value;
  return s;
}
export async function getSetting(key) { return (await db.settings.get(key))?.value ?? SETTING_DEFAULTS[key] ?? null; }
export async function setSetting(key, value) {
  await db.settings.put({ key, value });
  if (SHARED_SETTINGS.includes(key)) {
    await db.settings.put({ key: 'sharedUpdatedAt', value: stamp() });
    await enqueue('shared', 'settings');
  }
}

/* ---------- 공통 저장·삭제 ---------- */
export async function put(store, rec) {
  const r = { ...rec, id: rec.id || uuid(), updatedAt: stamp() };
  await db[store].put(r);
  await enqueue(store, r.id);
  notifyChange();
  return r;
}
/** 삭제는 다른 폰과 병합할 수 있도록 tombstone으로 남긴다. 붙어 있던 사진은 서버에서도 지운다 (keepPhoto면 남긴다). */
export async function softDelete(store, id, { keepPhoto = false } = {}) {
  const r = await db[store].get(id);
  if (!r) return;
  if (r.photoId && !keepPhoto) await removePhoto(r.photoId);
  await db[store].put({ id, at: r.at, deleted: true, updatedAt: stamp() });
  await enqueue(store, id);
  notifyChange();
}
export async function get(store, id) {
  const r = await db[store].get(id);
  return r && alive(r) ? r : null;
}
/** [from, to) 범위의 기록. from/to는 'YYYY-MM-DD' 또는 전체 시각 문자열, 생략 가능. */
export async function list(store, from, to) {
  let c = db[store].orderBy('at');
  if (from || to) c = db[store].where('at').between(from || '', to || '￿', true, false);
  return (await c.toArray()).filter(alive);
}
export async function listAll(store) { return (await db[store].toArray()).filter(alive); }

/* ---------- 배변 ---------- */
/** at 이전 가장 최근 기록 (식사는 24시간, 산책은 12시간 이내만) */
async function latestBefore(store, at, maxMin) {
  const rows = await db[store].where('at').belowOrEqual(at).reverse().limit(20).toArray();
  const r = rows.find(alive);
  return r && minutesBetween(r.at, at) < maxMin ? r : null;
}
export const prevMeal = (at) => latestBefore('meals', at, 1440);
export const prevWalk = (at) => latestBefore('walks', at, 720);
/** 진행 중인 산책(산책 시작만 누르고 끝을 안 누른 기록). 여러 개면 가장 늦게 시작한 것 */
export async function ongoingWalk() {
  const rows = await db.walks.filter((r) => r.ongoing === true && !r.deleted).toArray();
  return rows.sort((a, b) => (a.at < b.at ? 1 : -1))[0] || null;
}

export async function savePoop(p) {
  const rec = { ...p };
  // undefined = 아직 자동 연결 전, null = 사용자가 '없음'을 고름
  if (rec.mealId === undefined) rec.mealId = (await prevMeal(rec.at))?.id ?? null;
  if (rec.walkId === undefined) rec.walkId = (await prevWalk(rec.at))?.id ?? null;
  return put('poops', rec);
}

/** 예전 '약간 무름'(정도 구분 전 '무름')을 '중간 무름'으로 바꾼다. 다른 폰에서 받은 예전 기록도 받을 때마다 바꾼다. */
let migrating = false;
export async function migrateOldStools() {
  if (migrating) return;
  migrating = true;
  try {
    const rows = await db.poops.filter((r) => alive(r) && (
      (r.stool === '약간 무름' && r.updatedAt < OLD_STOOL_BEFORE) || r.stool === '살짝 무름' // 잠깐 배포됐던 v15의 이름
    )).toArray();
    for (const r of rows) await put('poops', { ...r, stool: r.stool === '살짝 무름' ? '약간 무름' : '중간 무름' });
  } finally {
    migrating = false;
  }
}

export async function lastMeal() {
  const rows = await db.meals.orderBy('at').reverse().limit(20).toArray();
  return rows.find(alive) || null;
}

/* ---------- 응가 사진 ----------
 * 배변 기록에는 photoId와 작은 썸네일(photoThumb)만 넣는다.
 * 원본은 Firestore photos/{id}에 따로 두고, 이 폰에서는 db.photos에 캐시한다.
 */
export async function addPhoto(poopId, at, data) {
  const id = uuid();
  await db.photos.put({ id, data, poopId, at });
  await enqueue('photos', id, { op: 'put' });
  return id;
}
export async function removePhoto(id) {
  await db.photos.delete(id);
  await enqueue('photos', id, { op: 'delete' });
}

/** day('YYYY-MM-DD') 이전에 기록한 응가 중 사진이 있는 것 */
export async function poopsWithPhotoBefore(day) {
  return (await db.poops.where('at').below(day).toArray()).filter((p) => alive(p) && p.photoId);
}
/** day 이전 사진을 모두 지운다. 기록 자체는 남긴다. 지운 장수를 돌려준다. */
export async function deletePhotosBefore(day) {
  const rows = await poopsWithPhotoBefore(day);
  for (const p of rows) {
    await removePhoto(p.photoId);
    await db.poops.put({ ...p, photoId: null, photoThumb: null, updatedAt: stamp() });
    await enqueue('poops', p.id);
  }
  window.dispatchEvent(new CustomEvent('photos-deleted'));
  notifyChange();
  return rows.length;
}

/* ---------- 저장 공간 ---------- */
export const QUOTA_BYTES = 1024 ** 3; // Firestore 무료(Spark) 저장 한도 1GiB
export const WARN_RATIO = 0.9;

/** Firestore에 올라간 기록이 차지하는 양을 이 폰의 사본으로 어림한다 (인덱스 몫 포함). */
export async function estimateRecordBytes() {
  let total = 0;
  for (const s of SYNC_STORES) {
    await db[s].each((r) => {
      const { photoThumb, ...rest } = r;
      total += JSON.stringify(rest).length * 2 + (photoThumb?.length || 0) + 200;
    });
  }
  return total;
}
/** { used, ratio } 또는 아직 확인 전이면 null */
export function usageOf(s) {
  const u = s.usage;
  if (!u) return null;
  const used = (u.photoBytes || 0) + (u.recordBytes || 0);
  return { used, ratio: used / QUOTA_BYTES, photoCount: u.photoCount || 0, checkedAt: u.checkedAt };
}
