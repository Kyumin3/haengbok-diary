// S07 식사·산책 기록 바텀시트. 마지막 입력값을 기본으로 채운다.
// 산책은 '지금 산책 시작' → (진행 중) → '산책 끝'으로 기록하거나, 시작·끝 시각을 직접 넣어 기록한다.
import { nowISO, toLocalISO, parseAt, fmtDuration, hhmm, walkMinutes, WALK_KINDS } from '../model.js';
import { put, softDelete, getSettings, setSetting, ongoingWalk } from '../db.js';
import { chips, stepper, sw, bindControls } from '../ui/controls.js';
import { openSheet, toast, confirmSheet } from '../ui/feedback.js';
import { deviceId, markWalkEnded, pushConfigured } from '../push.js';
import { status as sync } from '../sync.js';

const min16 = (at) => at.slice(0, 16);
const full = (at) => (at.length === 16 ? `${at}:00` : at);
const plusMin = (at, m) => toLocalISO(new Date(parseAt(at).getTime() + m * 60000));

/** kind: 'meal' | 'walk', rec: 수정할 기존 기록(없으면 새 기록) */
export async function openMealWalk(kind, rec = null) {
  const isMeal = kind === 'meal';
  const store = isMeal ? 'meals' : 'walks';
  // 산책 버튼을 눌렀는데 진행 중인 산책이 있으면 바로 '산책 끝' 화면을 연다
  if (!isMeal && !rec) rec = await ongoingWalk();

  openSheet(async (el, close) => {
    const s = await getSettings();
    const now = min16(nowISO());
    let state;
    // 산책 화면 모드: start(지금 시작) | manual(시각 직접 입력) | end(진행 중 산책 끝내기)
    let mode = null;
    if (isMeal) {
      state = rec ? { ...rec } : { at: nowISO(), grams: s.lastMealGrams, probiotic: !!s.lastProbiotic };
    } else if (rec?.ongoing) {
      mode = 'end';
      state = { ...rec, endAt: now };
    } else if (rec) {
      mode = 'manual';
      state = { ...rec, endAt: rec.endAt || plusMin(rec.at, rec.minutes || s.lastWalkMinutes) };
    } else {
      state = { at: plusMin(now, -s.lastWalkMinutes), endAt: now, kind: s.lastWalkKind };
      mode = state.kind === '산책' ? 'start' : 'manual';
    }
    state.at = min16(state.at);
    if (state.endAt) state.endAt = min16(state.endAt);
    const every = Number(s.walkAlarmEvery) || 0;

    const dur = () => {
      const m = walkMinutes(state.at, state.endAt);
      return m ? `활동 시간 <b>${fmtDuration(m)}</b>` : '<span class="warn-text">끝난 시각이 시작 시각보다 뒤여야 해요</span>';
    };
    const timeFields = (startLabel) => `
        <div class="q">
          <div class="q-title">${startLabel}</div>
          <input class="field" type="datetime-local" data-text="at" value="${state.at}">
        </div>
        <div class="q">
          <div class="q-title">끝난 시각</div>
          <input class="field" type="datetime-local" data-text="endAt" value="${state.endAt}">
          <div class="walk-dur" data-dur>${dur()}</div>
        </div>`;

    const mealBody = () => `
        <div>
          <div class="sheet-title">식사 ${rec ? '수정' : '기록'}</div>
          <div class="sheet-sub">응가 기록에 직전 식사로 자동 연결돼요</div>
        </div>
        <div class="q">
          <div class="q-title">먹은 시각</div>
          <input class="field" type="datetime-local" data-text="at" value="${state.at}">
        </div>
        <div class="q">
          <div class="q-title">식사량</div>
          <div class="list-row"><span>사료</span>${stepper('grams', state.grams, 'g')}</div>
          <div class="list-row"><span>유산균 넣었어요</span>${sw('probiotic', state.probiotic)}</div>
        </div>
        <div class="foot ${rec ? '' : 'one'}">
          ${rec ? '<button type="button" class="btn-secondary btn-danger" data-act="del">삭제</button>' : ''}
          <button type="button" class="btn-primary" data-act="save">저장하기</button>
        </div>`;

    const walkBody = () => {
      if (mode === 'end') {
        return `
        <div>
          <div class="sheet-title">산책 끝</div>
          <div class="sheet-sub">${hhmm(full(state.at))}에 시작한 산책이에요. 끝난 시각을 확인하고 저장해 주세요</div>
        </div>
        ${timeFields('시작 시각')}
        <div class="foot">
          <button type="button" class="btn-secondary btn-danger" data-act="cancel-walk">산책 취소</button>
          <button type="button" class="btn-primary" data-act="save">산책 끝 저장</button>
        </div>`;
      }
      const head = `
        <div>
          <div class="sheet-title">산책·놀이 ${rec ? '수정' : '기록'}</div>
          <div class="sheet-sub">응가 기록에 직전 활동으로 자동 연결돼요</div>
        </div>
        <div class="q">
          <div class="q-title">종류</div>
          ${chips('kind', WALK_KINDS, state.kind)}
        </div>`;
      if (mode === 'start') {
        const alarmOn = every && pushConfigured() && sync.user;
        return `${head}
        <button type="button" class="btn-primary walk-start" data-act="start">▶ 지금 산책 시작</button>
        <p class="set-note" style="margin:0;text-align:center">${alarmOn ? `산책하는 동안 ${every}분마다 알려 드려요. 끝나면 '산책 끝'을 눌러 주세요` : "끝나면 홈에서 '산책 끝'을 눌러 주세요"}</p>
        <button type="button" class="link-btn" data-act="manual">지난 산책 직접 기록하기</button>`;
      }
      return `${head}
        ${timeFields('시작 시각')}
        <div class="foot ${rec ? '' : 'one'}">
          ${rec ? '<button type="button" class="btn-secondary btn-danger" data-act="del">삭제</button>' : ''}
          <button type="button" class="btn-primary" data-act="save">저장하기</button>
        </div>`;
    };

    const render = () => {
      el.innerHTML = `<div class="grip"></div>${isMeal ? mealBody() : walkBody()}`;
    };
    render();

    bindControls(el, state, (k, { rerender }) => {
      if (k === 'kind' && !rec) {
        if (!state.kind) state.kind = '산책';
        mode = state.kind === '산책' ? 'start' : 'manual';
      }
      if (rerender) render();
      else if (k === 'at' || k === 'endAt') { const d = el.querySelector('[data-dur]'); if (d) d.innerHTML = dur(); }
    });

    el.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'manual') { mode = 'manual'; state.endAt = min16(nowISO()); render(); return; }
      if (act === 'start') {
        await put('walks', { at: nowISO(), kind: '산책', ongoing: true, minutes: null, startedBy: await deviceId() });
        await setSetting('lastWalkKind', '산책');
        close();
        toast('산책을 시작했어요. 끝나면 홈에서 \'산책 끝\'을 눌러 주세요', 2600);
        return;
      }
      if (act === 'save') {
        if (!state.at) return toast('시각을 넣어 주세요');
        if (isMeal) {
          const out = { ...state, at: full(state.at) };
          await put(store, out);
          if (out.grams) await setSetting('lastMealGrams', out.grams);
          await setSetting('lastProbiotic', !!out.probiotic);
          close();
          toast('식사를 기록했어요');
          return;
        }
        const minutes = walkMinutes(state.at, state.endAt);
        if (!minutes) return toast('끝난 시각이 시작 시각보다 뒤여야 해요');
        const wasOngoing = !!rec?.ongoing;
        if (wasOngoing) await markWalkEnded(rec.id);
        const out = { ...state, at: full(state.at), endAt: full(state.endAt), minutes, ongoing: false };
        await put(store, out);
        await setSetting('lastWalkMinutes', minutes);
        if (out.kind) await setSetting('lastWalkKind', out.kind);
        close();
        toast(`${out.kind || '산책'} ${fmtDuration(minutes)}을 기록했어요`);
      } else if (act === 'del' || act === 'cancel-walk') {
        close();
        const q = act === 'cancel-walk' ? '진행 중인 산책을 취소할까요?<br><span class="muted" style="font-size:13px">이 산책 기록이 지워지고 산책 알림도 멈춰요.</span>'
          : `이 ${isMeal ? '식사' : '활동'} 기록을 지울까요?`;
        if (await confirmSheet(q, act === 'cancel-walk' ? { ok: '산책 취소' } : undefined)) {
          if (!isMeal && rec.ongoing) await markWalkEnded(rec.id);
          await softDelete(store, rec.id);
          toast('지웠어요');
        }
      }
    });
  }, { label: isMeal ? '식사 기록' : '산책 기록' });
}
