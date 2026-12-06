// S07 식사·산책 기록 바텀시트. 마지막 입력값을 기본으로 채운다.
import { nowISO, WALK_KINDS } from '../model.js';
import { put, softDelete, getSettings, setSetting } from '../db.js';
import { chips, stepper, sw, bindControls } from '../ui/controls.js';
import { openSheet, toast, confirmSheet } from '../ui/feedback.js';

/** kind: 'meal' | 'walk', rec: 수정할 기존 기록(없으면 새 기록) */
export function openMealWalk(kind, rec = null) {
  const isMeal = kind === 'meal';
  const store = isMeal ? 'meals' : 'walks';

  openSheet(async (el, close) => {
    const s = await getSettings();
    const state = rec
      ? { ...rec }
      : isMeal
        ? { at: nowISO().slice(0, 16), grams: s.lastMealGrams, probiotic: !!s.lastProbiotic }
        : { at: nowISO().slice(0, 16), minutes: s.lastWalkMinutes, kind: s.lastWalkKind };
    state.at = state.at.slice(0, 16);

    const render = () => {
      el.innerHTML = `
        <div class="grip"></div>
        <div>
          <div class="sheet-title">${isMeal ? '식사' : '산책·놀이'} ${rec ? '수정' : '기록'}</div>
          <div class="sheet-sub">${isMeal ? '응가 기록에 직전 식사로 자동 연결돼요' : '응가 기록에 직전 활동으로 자동 연결돼요'}</div>
        </div>
        <div class="q">
          <div class="q-title">${isMeal ? '먹은 시각' : '시작 시각'}</div>
          <input class="field" type="datetime-local" data-text="at" value="${state.at}">
        </div>
        ${isMeal ? `
        <div class="q">
          <div class="q-title">식사량</div>
          <div class="list-row"><span>사료</span>${stepper('grams', state.grams, 'g')}</div>
          <div class="list-row"><span>유산균 넣었어요</span>${sw('probiotic', state.probiotic)}</div>
        </div>` : `
        <div class="q">
          <div class="q-title">종류</div>
          ${chips('kind', WALK_KINDS, state.kind)}
        </div>
        <div class="q">
          <div class="q-title">시간</div>
          <div class="list-row"><span>활동 시간</span>${stepper('minutes', state.minutes, '분', 5)}</div>
        </div>`}
        <div class="foot ${rec ? '' : 'one'}">
          ${rec ? '<button type="button" class="btn-secondary btn-danger" data-act="del">삭제</button>' : ''}
          <button type="button" class="btn-primary" data-act="save">저장하기</button>
        </div>`;
    };
    render();

    bindControls(el, state, (k, { rerender }) => { if (rerender) render(); });

    el.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'save') {
        if (!state.at) return toast('시각을 넣어 주세요');
        const out = { ...state, at: state.at.length === 16 ? `${state.at}:00` : state.at };
        await put(store, out);
        if (isMeal && out.grams) await setSetting('lastMealGrams', out.grams);
        if (isMeal) await setSetting('lastProbiotic', !!out.probiotic);
        if (!isMeal) {
          if (out.minutes) await setSetting('lastWalkMinutes', out.minutes);
          if (out.kind) await setSetting('lastWalkKind', out.kind);
        }
        close();
        toast(isMeal ? '식사를 기록했어요' : `${out.kind || '산책'}을 기록했어요`);
      } else if (act === 'del') {
        close();
        if (await confirmSheet(`이 ${isMeal ? '식사' : '활동'} 기록을 지울까요?`)) {
          await softDelete(store, rec.id);
          toast('지웠어요');
        }
      }
    });
  }, { label: isMeal ? '식사 기록' : '산책 기록' });
}
