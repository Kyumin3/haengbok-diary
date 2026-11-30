// JSON 백업 내보내기·가져오기. 같은 id는 updatedAt이 더 늦은 쪽을 남긴다.
import { db, STORES, setSetting, notifyChange, enqueue } from './db.js';

export const BACKUP_VERSION = 1;

export async function buildBackup() {
  const out = { version: BACKUP_VERSION, exportedAt: new Date().toISOString() };
  // 삭제 표시(tombstone)도 함께 내보내야 다른 폰에서도 지워진다
  for (const s of STORES) out[s] = await db[s].orderBy('at').toArray();
  return out;
}

function fileName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `haengbok-backup-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.json`;
}

/** 아이폰은 공유 시트(파일 앱·카톡 저장), 안 되면 다운로드 */
export async function exportBackup() {
  const data = await buildBackup();
  const name = fileName();
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  let how = 'download';
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      how = 'share';
    } catch (e) {
      if (e.name === 'AbortError') return { cancelled: true };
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
  await setSetting('lastBackupAt', new Date().toISOString());
  notifyChange();
  return { name, counts: Object.fromEntries(STORES.map((s) => [s, data[s].filter((r) => !r.deleted).length])) };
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
