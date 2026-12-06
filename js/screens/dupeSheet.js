// 중복 의심 확인 시트: 두 기록을 나란히 보여 주고 남길 쪽을 고른다
import { esc, hhmmss, fmtDayLong, guardianPhrase, CALL_LABEL, stoolOf } from '../model.js';
import { findDupes, mergeDupe, ignoreDupe, STORE_NAME, WINDOW_MIN } from '../dupes.js';
import { openSheet, toast } from '../ui/feedback.js';

const v = (x) => (x === null || x === undefined || x === '' ? '–' : esc(x));
const yn = (x, yes, no) => (x === true ? yes : x === false ? no : '–');

function rows(store, r) {
  if (store === 'meals') return [['양', r.grams ? `${r.grams}g` : '–']];
  if (store === 'walks') return [['종류', v(r.kind || '산책')], ['시간', r.minutes ? `${r.minutes}분` : '–']];
  return [
    ['기록', v(r.recordedBy)],
    ['상태', r.status === '완료' ? '완료' : '미완성'],
    ['식분', yn(r.eaten, `먹음${r.eatenAmount ? ` (${esc(r.eatenAmount)})` : ''}`, '안 먹음')],
    ['사람', v(guardianPhrase(r))],
    ['거리', v(r.distance)],
    ['첫 행동', v(r.firstAction)],
    ['호출', v(r.callResult && (CALL_LABEL[r.callResult] ?? r.callResult))],
    ['변', [stoolOf(r), r.amount].filter(Boolean).map(esc).join(' · ') || '–'],
    ['메모', r.note ? esc(r.note.length > 40 ? `${r.note.slice(0, 40)}…` : r.note) : '–'],
  ];
}

function column(store, r, side) {
  return `<div class="dupe-col">
    <div class="dupe-time num">${hhmmss(r.at)}</div>
    ${r.photoThumb ? `<img class="dupe-thumb" src="${esc(r.photoThumb)}" alt="">` : ''}
    <dl>${rows(store, r).map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join('')}</dl>
    <button type="button" class="btn-primary" style="height:44px;font-size:14px" data-keep="${side}">이걸 남기기</button>
  </div>`;
}

export function openDupes() {
  openSheet(async (el, close) => {
    let list = await findDupes();
    let busy = false;

    const render = () => {
      if (!list.length) { close(); return; }
      const { store, a, b } = list[0];
      el.innerHTML = `
        <div class="grip"></div>
        <div>
          <div class="sheet-title">중복 의심 ${STORE_NAME[store]} 기록</div>
          <div class="sheet-sub">${fmtDayLong(a.at.slice(0, 10))} · ${WINDOW_MIN[store]}분 안에 두 번 기록됐어요 · 남은 ${list.length}건</div>
        </div>
        <div class="dupe-grid">${column(store, a, 'a')}${column(store, b, 'b')}</div>
        <p class="set-note">남기는 기록의 빈 항목은 다른 기록 값으로 채워져요${store === 'poops' ? '. 사진이 없으면 다른 기록의 사진을 가져와요' : ''}.</p>
        <div class="foot" style="grid-template-columns:1fr 1fr">
          <button type="button" class="btn-secondary" data-act="later">나중에</button>
          <button type="button" class="btn-secondary" data-act="both">둘 다 남기기</button>
        </div>`;
    };

    render();

    el.addEventListener('click', async (e) => {
      if (busy || !list.length) return;
      const keep = e.target.closest('[data-keep]')?.dataset.keep;
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!keep && !act) return;
      if (act === 'later') return close();
      busy = true;
      const { store, a, b } = list[0];
      try {
        if (act === 'both') await ignoreDupe(a, b);
        else if (keep === 'a') await mergeDupe(store, a, b);
        else await mergeDupe(store, b, a);
        list = await findDupes();
        if (!list.length) toast('중복 의심 기록을 모두 정리했어요');
        render();
      } catch (err) {
        toast(`정리하지 못했어요: ${err.message}`, 3200);
      }
      busy = false;
    });
  }, { label: '중복 의심 기록' });
}
