// S04 기록 (타임라인): 주간 날짜 바, 시간순 카드, 필터, 왼쪽 스와이프 삭제
import { todayKey, addDays, weekday, fmtDayLong, hhmm, fmtMD } from '../model.js';
import { list, listAll, get, softDelete } from '../db.js';
import { mixedCards } from '../ui/cards.js';
import { icons } from '../ui/icons.js';
import { confirmSheet, toast } from '../ui/feedback.js';
import { openMealWalk } from './mealWalkSheet.js';
import { openDupes } from './dupeSheet.js';
import { findDupes } from '../dupes.js';
import { FACE } from './home.js';

const SWIPE = 88;
// 화면을 다시 열어도 고른 날짜·필터를 기억한다
const mem = { day: null, eatOnly: false, pendingOnly: false };

function mondayOf(key) {
  const d = new Date(key + 'T00:00:00');
  const back = (d.getDay() + 6) % 7;
  return addDays(key, -back);
}

export async function render(view, params) {
  const today = todayKey();
  if (params.query.get('pending')) { mem.pendingOnly = true; mem.eatOnly = false; }
  if (params.query.get('day')) mem.day = params.query.get('day');
  if (!mem.day || mem.day > today) mem.day = today;

  const draw = async () => {
    const day = mem.day;
    const weekStart = mondayOf(day);
    const weekEnd = addDays(weekStart, 7);
    const [weekPoops, weekMeals, weekWalks] = await Promise.all([
      list('poops', weekStart, weekEnd), list('meals', weekStart, weekEnd), list('walks', weekStart, weekEnd),
    ]);

    let poops, meals, walks;
    if (mem.pendingOnly) {
      poops = (await listAll('poops')).filter((p) => p.status !== '완료');
      meals = []; walks = [];
    } else {
      const inDay = (r) => r.at.slice(0, 10) === day;
      poops = weekPoops.filter(inDay); meals = weekMeals.filter(inDay); walks = weekWalks.filter(inDay);
    }
    const dayPoops = weekPoops.filter((r) => r.at.slice(0, 10) === day);
    const dayMeals = weekMeals.filter((r) => r.at.slice(0, 10) === day);
    if (mem.eatOnly) { poops = poops.filter((p) => p.eaten); meals = []; walks = []; }

    // 카드에 '식사 후 N분'을 보여 주기 위해 연결된 식사를 모은다
    const mealsById = Object.fromEntries([...weekMeals].map((m) => [m.id, m]));
    for (const p of poops) if (p.mealId && !mealsById[p.mealId]) { const m = await get('meals', p.mealId); if (m) mealsById[m.id] = m; }

    const dupes = await findDupes();
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    const dots = (k) => {
      const ps = weekPoops.filter((p) => p.at.slice(0, 10) === k);
      const dot = (p) => `<i class="${p.eaten ? 'c' : ''}"></i>`;
      if (ps.length <= 4) return ps.map(dot).join('');
      // 5번 이상인 날은 점 3개 + '+남은 수'. 식분 점을 먼저 넣어 숨겨지지 않게 한다
      const shown = [...ps.filter((p) => p.eaten), ...ps.filter((p) => !p.eaten)].slice(0, 3);
      const rest = ps.length - 3;
      const restEaten = ps.filter((p) => p.eaten).length > 3;
      return `${shown.map(dot).join('')}<b class="more ${restEaten ? 'c' : ''}">+${rest}</b>`;
    };

    let listHtml;
    if (mem.pendingOnly) {
      const sorted = [...poops].sort((a, b) => (a.at < b.at ? 1 : -1));
      listHtml = sorted.length
        ? sorted.map((p, i) => {
          const head = i === 0 || sorted[i - 1].at.slice(0, 10) !== p.at.slice(0, 10) ? `<div class="label" style="margin:6px 4px 0">${fmtDayLong(p.at.slice(0, 10))}</div>` : '';
          return head + mixedCards({ poops: [p] }, mealsById);
        }).join('')
        : '';
    } else {
      listHtml = mixedCards({ poops, meals, walks }, mealsById);
    }

    view.innerHTML = `
      <header class="tl-head">
        <h1 class="page-title">기록</h1>
        <div class="week-nav">
          <button type="button" data-act="prev" aria-label="이전 주">${icons.left}</button>
          <span>${Number(weekStart.slice(5, 7))}월 ${Number(weekStart.slice(8, 10))}일 – ${Number(addDays(weekStart, 6).slice(5, 7))}월 ${Number(addDays(weekStart, 6).slice(8, 10))}일</span>
          <button type="button" data-act="next" aria-label="다음 주" ${weekEnd > today ? 'disabled' : ''}>${icons.right}</button>
        </div>
        <div class="week">
          ${days.map((k) => `
            <button type="button" class="day ${k === day && !mem.pendingOnly ? 'sel' : ''} ${k === today ? 'today' : ''}" data-day="${k}" ${k > today ? 'disabled' : ''}>
              <span class="dw">${weekday(k)}</span><span class="dd">${Number(k.slice(8, 10))}</span><span class="dots">${dots(k)}</span>
            </button>`).join('')}
        </div>
      </header>

      ${dupes.length ? `<button type="button" class="banner" data-act="dupes"><span>🔍</span><span>중복 의심 기록이 <b>${dupes.length}건</b> 있어요. 눌러서 확인해 주세요.</span></button>` : ''}
      <div class="tl-summary">
        <div class="counts">${mem.pendingOnly
          ? `미완성 <b class="c">${poops.length}</b>건 · 모든 날짜`
          : `응가 <b>${dayPoops.length}</b> · 식분 <b class="c">${dayPoops.filter((p) => p.eaten).length}</b> · 식사 <b>${dayMeals.length}</b>`}</div>
        <div class="row" style="gap:6px">
          <button type="button" class="filter eat ${mem.eatOnly ? 'on' : ''}" data-act="eat" aria-pressed="${mem.eatOnly}">식분만</button>
          <button type="button" class="filter ${mem.pendingOnly ? 'on' : ''}" data-act="pending" aria-pressed="${mem.pendingOnly}">미완성</button>
        </div>
      </div>

      <div class="tl-wrap">
        ${listHtml
          ? `<div class="tl-list">${listHtml}</div><p class="label" style="text-align:center;margin:14px 0 0">카드를 왼쪽으로 밀면 삭제할 수 있어요</p>`
          : `<div class="empty card"><img src="${FACE}" alt="">${mem.pendingOnly ? '미완성 기록이 없어요' : mem.eatOnly ? '이날은 식분 기록이 없어요' : `${fmtDayLong(day)}에는 기록이 없어요`}</div>`}
      </div>`;

    // 스와이프용 삭제 버튼을 카드 뒤에 깐다
    view.querySelectorAll('.tl-item').forEach((item) => {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'tl-del';
      del.textContent = '삭제';
      del.tabIndex = -1;
      item.prepend(del);
    });
  };

  await draw();

  /* ---------- 스와이프 삭제 ---------- */
  let drag = null;
  let swallowClick = false;
  let openCard = null;
  const closeOpen = () => { if (openCard) { openCard.style.transform = ''; openCard = null; } };

  const onDown = (e) => {
    const card = e.target.closest('.tl-card');
    if (!card) return;
    drag = { card, x: e.clientX, y: e.clientY, dx: 0, active: false, base: card === openCard ? -SWIPE : 0 };
  };
  const onMove = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.active) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        drag.active = true;
        drag.card.classList.add('dragging');
        if (openCard && openCard !== drag.card) closeOpen();
      } else if (Math.abs(dy) > 10) { drag = null; return; }
      else return;
    }
    drag.dx = dx;
    const x = Math.min(0, Math.max(-SWIPE - 20, drag.base + dx));
    drag.card.style.transform = `translateX(${x}px)`;
  };
  const onUp = () => {
    if (!drag) return;
    if (drag.active) {
      swallowClick = true;
      drag.card.classList.remove('dragging');
      const x = drag.base + drag.dx;
      if (x < -SWIPE / 2) { drag.card.style.transform = `translateX(${-SWIPE}px)`; openCard = drag.card; }
      else { drag.card.style.transform = ''; if (openCard === drag.card) openCard = null; }
    }
    drag = null;
  };

  const onClick = async (e) => {
    if (swallowClick) { swallowClick = false; e.preventDefault(); return; }
    const del = e.target.closest('.tl-del');
    if (del) {
      const card = del.parentElement.querySelector('.tl-card');
      const store = card.dataset.store;
      const rec = await get(store, card.dataset.id);
      closeOpen();
      if (!rec) return;
      const what = store === 'poops' ? '응가' : store === 'meals' ? '식사' : '활동';
      if (await confirmSheet(`${fmtMD(rec.at)} ${hhmm(rec.at)} ${what} 기록을 지울까요?`)) {
        await softDelete(store, rec.id);
        toast('지웠어요');
      }
      return;
    }
    const card = e.target.closest('.tl-card');
    if (card && openCard) { e.preventDefault(); closeOpen(); return; }
    if (card && card.dataset.store !== 'poops') {
      const rec = await get(card.dataset.store, card.dataset.id);
      if (rec) openMealWalk(card.dataset.store === 'meals' ? 'meal' : 'walk', rec);
      return;
    }
    const dayBtn = e.target.closest('[data-day]');
    if (dayBtn) { mem.day = dayBtn.dataset.day; mem.pendingOnly = false; return draw(); }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'prev') { mem.day = addDays(mondayOf(mem.day), -1); mem.pendingOnly = false; return draw(); }
    if (act === 'next') { const n = addDays(mondayOf(mem.day), 7); mem.day = n > today ? today : n; mem.pendingOnly = false; return draw(); }
    if (act === 'dupes') return openDupes();
    if (act === 'eat') { mem.eatOnly = !mem.eatOnly; return draw(); }
    if (act === 'pending') { mem.pendingOnly = !mem.pendingOnly; return draw(); }
  };

  view.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  view.addEventListener('click', onClick, true);

  return {
    onData: () => { openCard = null; draw(); },
    cleanup: () => {
      view.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      view.removeEventListener('click', onClick, true);
    },
  };
}
