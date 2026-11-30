// 급여 알림을 눌러 앱이 열렸을 때 뜨는 시트: 밥 줬어요(식사 기록) / 몇 분 뒤 다시 알림(10분 단위)
// 아이폰은 알림창에 버튼을 달 수 없어서 여기서 고른다.
import { SNOOZE_STEP, SNOOZE_MAX, esc, fmtDuration } from '../model.js';
import { openSheet, toast } from '../ui/feedback.js';
import { stepper, bindControls } from '../ui/controls.js';
import { snooze } from '../push.js';
import { openMealWalk } from './mealWalkSheet.js';

let opened = false;

/** 10분 단위로 맞추고 10분~최대 사이로 자른다 */
const fit = (m) => Math.min(SNOOZE_MAX, Math.max(SNOOZE_STEP, Math.ceil((Number(m) || 0) / SNOOZE_STEP) * SNOOZE_STEP));

export function openFeedAlarm(label) {
  if (opened) return;
  opened = true;
  openSheet((el, close) => {
    const state = { minutes: SNOOZE_STEP };
    el.innerHTML = `
      <div class="grip"></div>
      <div>
        <div class="sheet-title">${esc(label || '밥')} 시간이에요</div>
        <div class="sheet-sub">밥을 주고 기록하면 다음 알림이 그 시각에서 5시간 뒤로 맞춰져요</div>
      </div>
      <button type="button" class="btn-primary" data-act="fed">밥 줬어요 · 식사 기록하기</button>
      <div class="q">
        <div class="q-title">다시 알림</div>
        <div class="list-row"><span>미룰 시간</span>${stepper('minutes', state.minutes, '분', SNOOZE_STEP)}</div>
      </div>
      <button type="button" class="btn-secondary" style="height:48px" data-act="snooze">${fmtDuration(state.minutes)} 뒤 다시 알림</button>`;

    const btn = el.querySelector('[data-act="snooze"]');
    const input = el.querySelector('[data-num="minutes"]');
    const showLabel = () => { btn.textContent = `${fmtDuration(fit(state.minutes))} 뒤 다시 알림`; };

    bindControls(el, state, (k, { rerender }) => {
      if (k !== 'minutes') return;
      // −·+ 버튼은 바로 범위 안으로 맞추고, 직접 입력은 저장할 때 맞춘다
      if (document.activeElement !== input) { state.minutes = fit(state.minutes); input.value = state.minutes; }
      showLabel();
    });
    input.addEventListener('blur', () => { state.minutes = fit(state.minutes); input.value = state.minutes; showLabel(); });

    el.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'fed') {
        close();
        openMealWalk('meal');
      } else if (act === 'snooze') {
        const m = fit(state.minutes);
        btn.disabled = true;
        try {
          await snooze(m);
          close();
          toast(`${fmtDuration(m)} 뒤에 다시 알려 드릴게요`);
        } catch (err) {
          btn.disabled = false;
          toast(err.message, 3000);
        }
      }
    });
  }, { label: '급여 알림', onClose: () => { opened = false; } });
}
