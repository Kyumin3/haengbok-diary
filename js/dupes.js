// 중복 의심: 같은 종류의 기록이 짧은 간격 안에 두 개 있으면 (엄마·아빠가 같은 일을 따로 기록한 경우)
// 자동으로 지우지 않고 사용자가 고르게 한다.
import { minutesBetween } from './model.js';
import { db, STORES, listAll, put, softDelete, getSetting, setSetting } from './db.js';

export const WINDOW_MIN = { poops: 10, meals: 10, walks: 15 };
export const STORE_NAME = { poops: '응가', meals: '식사', walks: '산책·놀이' };

const pairKey = (a, b) => [a, b].sort().join('|');
const isEmpty = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);

/** [{ store, a, b }] 최근 것부터. '중복 아님'으로 표시한 쌍은 뺀다. */
export async function findDupes() {
  const ignored = new Set((await getSetting('dupesIgnored')) || []);
  const out = [];
  for (const store of STORES) {
    const rows = (await listAll(store)).sort((x, y) => (x.at < y.at ? -1 : 1));
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (minutesBetween(a.at, b.at) < WINDOW_MIN[store] && !ignored.has(pairKey(a.id, b.id))) out.push({ store, a, b });
    }
  }
  return out.sort((x, y) => (x.b.at < y.b.at ? 1 : -1));
}

/** 둘 다 남긴다 (두 폰이 같이 기억한다) */
export async function ignoreDupe(a, b) {
  const list = (await getSetting('dupesIgnored')) || [];
  await setSetting('dupesIgnored', [...new Set([...list, pairKey(a.id, b.id)])]);
}

/**
 * keep을 남기고 drop을 지운다.
 * - keep에서 비어 있는 항목은 drop 값으로 채운다 (신호는 합친다)
 * - 한쪽만 완료면 완료로, keep에 사진이 없으면 drop의 사진을 옮긴다
 * - 지운 식사·산책에 연결돼 있던 응가 기록은 남긴 쪽으로 다시 연결한다
 */
export async function mergeDupe(store, keep, drop) {
  const out = { ...keep };
  for (const [k, v] of Object.entries(drop)) {
    if (['id', 'at', 'updatedAt', 'deleted', 'status', 'photoId', 'photoThumb'].includes(k)) continue;
    if (k === 'signals') out.signals = [...new Set([...(keep.signals || []), ...(v || [])])];
    else if (isEmpty(out[k]) && !isEmpty(v)) out[k] = v;
  }
  let movePhoto = false;
  if (store === 'poops') {
    if (keep.status === '완료' || drop.status === '완료') out.status = '완료';
    if (!keep.photoId && drop.photoId) {
      out.photoId = drop.photoId;
      out.photoThumb = drop.photoThumb;
      movePhoto = true;
    }
  }
  await put(store, out);
  await softDelete(store, drop.id, { keepPhoto: movePhoto });

  if (store !== 'poops') {
    const key = store === 'meals' ? 'mealId' : 'walkId';
    const linked = (await db.poops.toArray()).filter((p) => !p.deleted && p[key] === drop.id);
    for (const p of linked) await put('poops', { ...p, [key]: keep.id });
  }
  return out;
}
