// S02 빠른 기록: 식분 O/X → 보호자 → 호출 반응 → 저장 (나머지는 '임시'로 남김)
import { GUARDIANS, CALL_RESULTS, CALL_LABEL, EATEN_AMOUNTS, nowISO, hhmmss, hhmm, gapMin, newPoop, toLocalISO, fmtDuration } from '../model.js';
import { savePoop, prevMeal, getSettings } from '../db.js';
import { chips, bindControls } from '../ui/controls.js';
import { openSheet, toast, pawConfetti, ui } from '../ui/feedback.js';
import { icons } from '../ui/icons.js';

export function openQuickRecord() {
  const state = { at: nowISO(), eaten: null, eatenAmount: null, guardian: null, callResult: null };
  let mealInfo = '';

  openSheet(async (el, close) => {
    const settings = await getSettings();

    const loadMeal = async () => {
      const m = await prevMeal(state.at);
      const g = m && gapMin(state.at, m.at);
      mealInfo = m
        ? `직전 식사 <b>${hhmm(m.at)}${m.grams ? ` · ${m.grams}g` : ''}</b> → ${fmtDuration(g)} 뒤`
        : '최근 24시간 안에 식사 기록이 없어요';
    };

    const render = () => {
      el.innerHTML = `
        <div class="grip"></div>
        <div class="row" style="justify-content:space-between">
          <div>
            <div class="sheet-title">응가 기록</div>
            <div class="sheet-sub">3번만 탭하면 저장돼요</div>
          </div>
          <label class="time-pill">${icons.clock}<span class="num">${hhmmss(state.at)}</span>
            <input type="time" step="1" value="${hhmmss(state.at)}" data-time aria-label="배변 시각">
          </label>
        </div>
        <div class="info-line">${mealInfo}</div>
        <div class="q">
          <div class="q-title">1. 변을 먹었나요?</div>
          <div class="eaten-q">
            <button type="button" class="big-choice no ${state.eaten === false ? 'on' : ''}" data-k="eaten" data-v="false">안 먹었어요</button>
            <button type="button" class="big-choice yes ${state.eaten === true ? 'on' : ''}" data-k="eaten" data-v="true">먹었어요</button>
          </div>
          ${state.eaten ? `<div class="label">얼마나 먹었나요? (선택)</div>${chips('eatenAmount', EATEN_AMOUNTS, state.eatenAmount, { size: 'sm' })}` : ''}
        </div>
        <div class="q">
          <div class="q-title">2. 누가 있었나요?</div>
          ${chips('guardian', GUARDIANS, state.guardian)}
        </div>
        <div class="q">
          <div class="q-title">3. 호출에 반응했나요?</div>
          ${chips('callResult', CALL_RESULTS, state.callResult, { labels: CALL_LABEL })}
        </div>
        <div class="foot">
          <button type="button" class="btn-secondary" data-act="detail" ${state.eaten === null ? 'disabled' : ''}>자세히 쓰기</button>
          <button type="button" class="btn-primary" data-act="save" ${state.eaten === null ? 'disabled' : ''}>${state.eaten === null ? '변을 먹었는지 골라 주세요' : '저장하기'}</button>
        </div>`;
    };

    await loadMeal();
    render();

    bindControls(el, state, (k, { rerender }) => {
      if (k === 'eaten' && !state.eaten) state.eatenAmount = null;
      if (rerender) render();
    });

    el.addEventListener('change', async (e) => {
      if (!e.target.matches('[data-time]') || !e.target.value) return;
      const [h, m, s = '00'] = e.target.value.split(':');
      const d = new Date();
      d.setHours(+h, +m, +s, 0);
      // 자정 직후에 늦은 밤 시각을 고르면 어제로 본다
      if (d - new Date() > 5 * 60000) d.setDate(d.getDate() - 1);
      state.at = toLocalISO(d);
      await loadMeal();
      render();
    });

    el.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act || state.eaten === null) return;
      const rec = {
        ...newPoop(state.at),
        eaten: state.eaten,
        eatenAmount: state.eaten ? state.eatenAmount : null,
        guardian: state.guardian,
        distance: state.guardian === '없음' ? '다른 공간' : null,
        callResult: state.callResult,
        called: state.callResult ? state.callResult !== '해당없음' : null,
        recordedBy: settings.role,
      };
      const saved = await savePoop(rec);
      ui.bounceNext = true;
      if (state.eaten === false) pawConfetti();
      if (act === 'detail') {
        location.hash = `#/poop/${saved.id}`;
      } else {
        close();
        toast(state.eaten ? '저장했어요. 홈캠 보고 나머지를 채워 주세요' : '잘했어 행복아! 저장했어요');
      }
    });
  }, { label: '응가 기록' });
}
