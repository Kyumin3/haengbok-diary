import Dexie from '../vendor/dexie.mjs';
import { uuid, minutesBetween } from './model.js';

export const db = new Dexie('haengbok');
db.version(1).stores({
  poops: 'id, at, status, updatedAt',
  meals: 'id, at, updatedAt',
  walks: 'id, at, updatedAt',
  settings: 'key',
});

export const STORES = ['poops', 'meals', 'walks'];
const stamp = () => new Date().toISOString();
const alive = (r) => !r.deleted;

// 변경 알림: 화면이 다시 그려지도록
export function notifyChange() { window.dispatchEvent(new CustomEvent('data-changed')); }

/* ---------- 설정 ---------- */
const SETTING_DEFAULTS = {
  dogName: '행복이', role: null, photo: null, lastBackupAt: null,
  customSignals: [], lastMealGrams: 22, lastWalkMinutes: 30, lastWalkKind: '산책',
};
export async function getSettings() {
  const rows = await db.settings.toArray();
  const s = { ...SETTING_DEFAULTS };
  for (const r of rows) s[r.key] = r.value;
  return s;
}
export async function setSetting(key, value) { await db.settings.put({ key, value }); }

/* ---------- 공통 저장·삭제 ---------- */
export async function put(store, rec) {
  const r = { ...rec, id: rec.id || uuid(), updatedAt: stamp() };
  await db[store].put(r);
  notifyChange();
  return r;
}
/** 삭제는 다른 폰과 병합할 수 있도록 tombstone으로 남긴다. */
export async function softDelete(store, id) {
  const r = await db[store].get(id);
  if (!r) return;
  await db[store].put({ id, at: r.at, deleted: true, updatedAt: stamp() });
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

export async function savePoop(p) {
  const rec = { ...p };
  // undefined = 아직 자동 연결 전, null = 사용자가 '없음'을 고름
  if (rec.mealId === undefined) rec.mealId = (await prevMeal(rec.at))?.id ?? null;
  if (rec.walkId === undefined) rec.walkId = (await prevWalk(rec.at))?.id ?? null;
  return put('poops', rec);
}

export async function lastMeal() {
  const rows = await db.meals.orderBy('at').reverse().limit(20).toArray();
  return rows.find(alive) || null;
}
