// JSON 백업 내보내기·가져오기(같은 id는 updatedAt이 더 늦은 쪽을 남긴다), 엑셀로 내보내기.
import { db, STORES, setSetting, notifyChange, enqueue } from './db.js';
import { makeXlsx, XLSX_TYPE } from './xlsx.js';
import { dayKey, hhmm, weekday, gapMin, fmtMD } from './model.js';

export const BACKUP_VERSION = 1;

export async function buildBackup() {
  const out = { version: BACKUP_VERSION, exportedAt: new Date().toISOString() };
  // 삭제 표시(tombstone)도 함께 내보내야 다른 폰에서도 지워진다
  for (const s of STORES) out[s] = await db[s].orderBy('at').toArray();
  return out;
}

function fileName(prefix, ext) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${prefix}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.${ext}`;
}

/** 아이폰은 공유 시트(파일 앱·카톡 저장), 안 되면 다운로드. 취소하면 false */
async function saveFile(blob, name, type) {
  const file = new File([blob], name, { type });
  let how = 'download';
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      how = 'share';
    } catch (e) {
      if (e.name === 'AbortError') return false;
      how = 'download';
    }
  }
  if (how === 'download') {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  return true;
}

export async function exportBackup() {
  const data = await buildBackup();
  const name = fileName('haengbok-backup', 'json');
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  if (!(await saveFile(blob, name, 'application/json'))) return { cancelled: true };
  await setSetting('lastBackupAt', new Date().toISOString());
  notifyChange();
  return { name, counts: Object.fromEntries(STORES.map((s) => [s, data[s].filter((r) => !r.deleted).length])) };
}

/* ---------- 엑셀로 내보내기 (보기용. 다시 가져올 수는 없다) ---------- */
const ox = (v) => (v === true ? 'O' : v === false ? 'X' : '');
const val = (v) => (v === null || v === undefined || v === '' ? '' : v);
const linkAt = (r) => (r ? `${fmtMD(r.at)} ${hhmm(r.at)}` : '');

/** 시트 3개(응가·식사·산책 놀이)의 줄. 지운 기록은 뺀다 */
export function excelSheets({ poops, meals, walks }) {
  const alive = (rows) => rows.filter((r) => !r.deleted).sort((a, b) => (a.at < b.at ? -1 : 1));
  const mealsById = Object.fromEntries(meals.map((m) => [m.id, m]));
  const walksById = Object.fromEntries(walks.map((w) => [w.id, w]));
  const day = (at) => [dayKey(at), weekday(dayKey(at)), hhmm(at)];
  const poopRows = alive(poops).map((p) => {
    const meal = mealsById[p.mealId], walk = walksById[p.walkId];
    const gap = gapMin(p.at, meal?.at);
    return [
      ...day(p.at), p.status === '완료' ? '완료' : '미완성', val(p.recordedBy),
      ox(p.eaten), val(p.eatenAmount), val(p.stool), val(p.amount), val(p.preState), (p.signals || []).join(', '),
      val(p.guardian), ox(p.eyeContact), val(p.distance), val(p.firstAction), val(p.approachSec),
      ox(p.called), val(p.callSec), val(p.callResult), ox(p.rewarded), ox(p.recovered),
      linkAt(meal), gap === null ? '' : Math.round(gap), walk ? `${linkAt(walk)} ${walk.kind || '산책'}` : '', val(p.note),
    ];
  });
  const mealRows = alive(meals).map((m) => [...day(m.at), val(m.grams), ox(m.probiotic)]);
  const walkRows = alive(walks).map((w) => [
    ...day(w.at), w.endAt ? hhmm(w.endAt) : '', val(w.kind || '산책'), w.ongoing ? '진행 중' : val(w.minutes),
  ]);
  return [
    { name: '응가', rows: [['날짜', '요일', '시각', '기록 상태', '기록한 사람', '식분', '먹은 양', '변 상태', '양', '직전 상태', '배변 전 신호',
      '사람 존재', '아이컨택', '보호자와의 거리', '배변 후 첫 행동', '변 접근까지(초)', '호출', '호출 시점(초)', '호출 반응', '트릿파티 보상', '변 회수 성공',
      '직전 식사', '식사 후(분)', '직전 산책·놀이', '메모'], ...poopRows] },
    { name: '식사', rows: [['날짜', '요일', '먹은 시각', '사료(g)', '유산균'], ...mealRows] },
    { name: '산책·놀이', rows: [['날짜', '요일', '시작 시각', '끝난 시각', '종류', '시간(분)'], ...walkRows] },
  ];
}

export async function exportExcel() {
  const [poops, meals, walks] = await Promise.all(STORES.map((s) => db[s].toArray()));
  const blob = makeXlsx(excelSheets({ poops, meals, walks }));
  const name = fileName('haengbok-records', 'xlsx');
  if (!(await saveFile(blob, name, XLSX_TYPE))) return { cancelled: true };
  return { name };
}

function validate(data) {
  if (!data || typeof data !== 'object') throw new Error('JSON 형식이 아니에요');
  if (!STORES.some((s) => Array.isArray(data[s]))) throw new Error('행복이 응가일기 백업 파일이 아니에요');
  if (data.version > BACKUP_VERSION) throw new Error('더 새로운 버전 앱의 백업이에요. 앱을 새로고침해 주세요');
}

/** 병합 결과 { added, updated, skipped } */
export async function mergeBackup(data) {
  validate(data);
  const result = { added: 0, updated: 0, skipped: 0 };
  const changed = [];
  await db.transaction('rw', STORES.map((s) => db[s]), async () => {
    for (const s of STORES) {
      const incoming = (data[s] || []).filter((r) => r && typeof r.id === 'string' && typeof r.at === 'string');
      if (!incoming.length) continue;
      const existing = await db[s].bulkGet(incoming.map((r) => r.id));
      const toPut = [];
      incoming.forEach((r, i) => {
        const cur = existing[i];
        if (!cur) { toPut.push(r); if (!r.deleted) result.added++; }
        else if ((r.updatedAt || '') > (cur.updatedAt || '')) { toPut.push(r); result.updated++; }
        else result.skipped++;
      });
      if (toPut.length) await db[s].bulkPut(toPut);
      toPut.forEach((r) => changed.push([s, r.id]));
    }
  });
  // 가져온 기록도 서버로 올린다
  for (const [s, id] of changed) await enqueue(s, id);
  notifyChange();
  return result;
}

export async function importFile(file) {
  const text = await file.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('JSON 파일을 읽을 수 없어요'); }
  return mergeBackup(data);
}
