// S06 설정: 이름·사진, 내 역할, JSON 백업 내보내기·가져오기
import { ROLES, esc } from '../model.js';
import { getSettings, setSetting, listAll, notifyChange } from '../db.js';
import { exportBackup, importFile } from '../backup.js';
import { chips } from '../ui/controls.js';
import { toast, confirmSheet } from '../ui/feedback.js';
import { FACE } from './home.js';

function fmtWhen(iso) {
  if (!iso) return '아직 없음';
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d) / 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} (${days ? `${days}일 전` : '오늘'})`;
}

/** 사진을 360px 정사각형 JPEG data URL로 줄인다 */
async function shrinkPhoto(file) {
  const bmp = await createImageBitmap(file);
  const size = 360;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const s = Math.min(bmp.width, bmp.height);
  c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.85);
}

export async function render(view) {
  const draw = async () => {
    const s = await getSettings();
    const [poops, meals, walks] = await Promise.all([listAll('poops'), listAll('meals'), listAll('walks')]);
    view.innerHTML = `
      <div class="page-head"><h1 class="page-title">설정</h1></div>
      <div class="set-body">
        <section class="sec">
          <h2 class="section-title">반려견</h2>
          <div class="profile">
            <div class="avatar"><img src="${s.photo || FACE}" alt="" class="${s.photo ? 'photo' : ''}"></div>
            <div class="stack" style="flex:1;gap:8px">
              <input class="field" data-name value="${esc(s.dogName)}" maxlength="12" aria-label="이름">
              <div class="row">
                <label class="btn-small file-btn">사진 바꾸기<input type="file" accept="image/*" data-photo></label>
                ${s.photo ? '<button type="button" class="btn-small" data-act="photo-reset">기본 얼굴로</button>' : ''}
              </div>
            </div>
          </div>
        </section>

        <section class="sec">
          <h2 class="section-title">내 역할</h2>
          <div class="set-note">이 폰에서 남기는 기록의 '기록한 보호자'로 저장돼요.</div>
          ${chips('role', ROLES, s.role)}
        </section>

        <section class="sec">
          <h2 class="section-title">백업·병합 (JSON)</h2>
          <div class="list-row"><span>저장된 기록</span><span class="muted num" style="font-size:13px">응가 ${poops.length} · 식사 ${meals.length} · 산책 ${walks.length}</span></div>
          <div class="list-row"><span>마지막 백업</span><span class="muted num" style="font-size:13px">${fmtWhen(s.lastBackupAt)}</span></div>
          <button type="button" class="btn-primary" data-act="export">백업 파일 내보내기</button>
          <label class="btn-secondary file-btn">백업 파일 가져오기·합치기<input type="file" accept="application/json,.json" data-import></label>
          <p class="set-note">기록은 이 폰 안에만 저장돼요. 엄마·아빠 폰의 기록을 합치려면 한쪽에서 내보낸 파일을 다른 쪽에서 가져오세요. 같은 기록은 더 나중에 고친 쪽이 남고, 지운 기록도 함께 반영돼요. 양쪽 모두 같은 기록을 갖게 하려면 서로 한 번씩 주고받으면 돼요.</p>
        </section>

        <p class="vet-note">행복이 응가일기 · 기록은 행동 패턴 파악용이에요. 구토·설사·체중 감소 같은 증상이 있으면 수의사 진료가 우선이에요.</p>
      </div>`;
  };

  await draw();

  const onClick = async (e) => {
    const role = e.target.closest('[data-k="role"]');
    if (role) {
      const s = await getSettings();
      const v = JSON.parse(role.dataset.v);
      await setSetting('role', s.role === v ? null : v);
      return draw();
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'export') {
      try {
        const r = await exportBackup();
        if (!r.cancelled) toast(`${r.name} 내보냈어요`);
      } catch (err) { toast(`내보내기 실패: ${err.message}`); }
    } else if (act === 'photo-reset') {
      await setSetting('photo', null); notifyChange();
    }
  };

  const onChange = async (e) => {
    const t = e.target;
    if (t.matches('[data-import]') && t.files[0]) {
      const f = t.files[0];
      t.value = '';
      if (!(await confirmSheet(`<b>${esc(f.name)}</b><br>이 파일의 기록을 이 폰의 기록과 합칠까요?`, { ok: '합치기', danger: false }))) return;
      try {
        const r = await importFile(f);
        toast(`새로 ${r.added}건, 갱신 ${r.updated}건, 그대로 ${r.skipped}건`, 3200);
      } catch (err) { toast(err.message, 3200); }
    } else if (t.matches('[data-photo]') && t.files[0]) {
      try { await setSetting('photo', await shrinkPhoto(t.files[0])); notifyChange(); }
      catch { toast('사진을 읽을 수 없어요'); }
    } else if (t.matches('[data-name]')) {
      await setSetting('dogName', t.value.trim() || '행복이');
      toast('이름을 바꿨어요');
    }
  };

  view.addEventListener('click', onClick);
  view.addEventListener('change', onChange);
  return {
    onData: draw,
    cleanup: () => { view.removeEventListener('click', onClick); view.removeEventListener('change', onChange); },
  };
}
