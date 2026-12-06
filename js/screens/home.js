// S01 홈
import { todayKey, addDays, fmtDayLong, hhmm, minutesBetween, nowISO, fmtDuration, esc, CALL_SUCCESS } from '../model.js';
import { list, listAll, lastMeal, getSettings, get, usageOf, WARN_RATIO, ongoingWalk } from '../db.js';
import { mixedCards } from '../ui/cards.js';
import { icons } from '../ui/icons.js';
import { ui, bounce, toast } from '../ui/feedback.js';
import { openQuickRecord } from './quickSheet.js';
import { openMealWalk } from './mealWalkSheet.js';
import { openDupes } from './dupeSheet.js';
import { findDupes } from '../dupes.js';

export const FACE = 'assets/haengbok-face.png';

export async function render(view) {
  const today = todayKey();
  const tomorrow = addDays(today, 1);
  const [s, poops, meals, walks, last, allPoops, walking] = await Promise.all([
    getSettings(), list('poops', today, tomorrow), list('meals', today, tomorrow), list('walks', today, tomorrow), lastMeal(), listAll('poops'), ongoingWalk(),
  ]);
  const pending = allPoops.filter((p) => p.status !== '완료').sort((a, b) => (a.at < b.at ? 1 : -1));
  const eatenToday = poops.filter((p) => p.eaten).length;
  const calls = poops.filter((p) => p.called);
  const callOk = calls.filter((p) => CALL_SUCCESS.includes(p.callResult)).length;

  // 직전 식사가 오늘 목록에 없더라도 카드에 '식사 후 N분'을 보여 주기 위해 연결된 식사를 모은다
  const mealsById = Object.fromEntries(meals.map((m) => [m.id, m]));
  for (const p of poops) if (p.mealId && !mealsById[p.mealId]) { const m = await get('meals', p.mealId); if (m) mealsById[m.id] = m; }

  const walkFor = () => (walking ? fmtDuration(minutesBetween(walking.at, nowISO())) : '');
  const sinceMeal = () => (last ? `마지막 식사 ${hhmm(last.at)} · <b>${fmtDuration(minutesBetween(last.at, nowISO()))} 지남</b>` : '식사를 기록하면 경과 시간이 보여요');

  const backupDays = s.lastBackupAt ? (Date.now() - new Date(s.lastBackupAt)) / 86400000 : Infinity;
  // 백업한 적이 없으면 안내를 띄우지 않고, 마지막 백업이 7일 넘었을 때만 알린다
  const showBackup = !!s.lastBackupAt && allPoops.length > 0 && backupDays >= 7;
  const dupes = await findDupes();
  const usage = usageOf(s);
  const showUsage = usage && usage.ratio >= WARN_RATIO;

  const today3 = { poops, meals, walks };
  const todayCount = poops.length + meals.length + walks.length;

  view.innerHTML = `
    <header class="home-hero">
      <div class="home-top">
        <span>${fmtDayLong(today)}${s.role ? ` · ${esc(s.role)} 보호자` : ''}</span>
        ${s.role ? '' : '<a href="#/settings" style="color:var(--teal-600);font-weight:700">내 역할 정하기</a>'}
      </div>
      <div class="face-wrap" id="face">
        <div class="ring"></div><div class="disc"></div>
        <img src="${s.photo || FACE}" alt="${esc(s.dogName)} 얼굴" class="${s.photo ? 'photo' : ''}">
      </div>
      <div class="dog-name">${esc(s.dogName)}</div>
      <div class="since-meal" id="since">${sinceMeal()}</div>
    </header>

    <div class="tiles3">
      <div class="tile"><div class="tile-label">오늘 응가</div><div class="tile-value">${poops.length}<small>회</small></div></div>
      <div class="tile"><div class="tile-label">식분</div><div class="tile-value ${eatenToday ? 'bad' : 'good'}">${eatenToday}<small>회</small></div></div>
      <div class="tile"><div class="tile-label">호출 성공</div><div class="tile-value">${callOk}<small>/${calls.length}</small></div></div>
    </div>

    <div class="home-actions">
      <button type="button" class="btn-record" data-act="poop">${icons.plus}응가 기록하기</button>
      <div class="grid2">
        <button type="button" class="btn-mini" data-act="meal">${icons.meal}식사</button>
        <button type="button" class="btn-mini ${walking ? 'on' : ''}" data-act="walk">${icons.walk}${walking ? '산책 중' : '산책'}</button>
      </div>
      ${walking ? `
      <div class="walk-live" role="status">
        <span class="paw-dot" aria-hidden="true">🐾</span>
        <div style="flex:1;min-width:0">
          <div class="t">산책 중 · <b id="walk-for">${walkFor()}</b></div>
          <div class="s">${walking.at.slice(0, 10) === today ? '' : `${Number(walking.at.slice(5, 7))}/${Number(walking.at.slice(8, 10))} `}${hhmm(walking.at)}에 시작했어요</div>
        </div>
        <button type="button" class="btn-small" data-act="walk">산책 끝</button>
      </div>` : ''}
    </div>

    ${pending.slice(0, 3).map((p) => `
      <a class="pending-card" href="#/poop/${p.id}">
        <div class="dot"></div>
        <div style="flex:1;min-width:0">
          <div class="t">${p.at.slice(0, 10) === today ? '' : `${Number(p.at.slice(5, 7))}/${Number(p.at.slice(8, 10))} `}${hhmm(p.at)} 기록이 미완성이에요</div>
          <div class="s">홈캠 보고 나머지를 채워 주세요</div>
        </div>
        ${icons.chevR}
      </a>`).join('')}
    ${pending.length > 3 ? `<a class="pending-card" href="#/log?pending=1" style="border-style:solid;border-color:var(--line-soft)"><div style="flex:1" class="s">미완성 기록 ${pending.length - 3}건 더 보기</div>${icons.chevR}</a>` : ''}

    ${showUsage ? `<a class="banner danger" href="#/settings?photos=1"><span>⚠️</span><span>저장 공간이 <b>${Math.min(100, Math.round(usage.ratio * 100))}%</b> 찼어요. 설정에서 오래된 사진을 지워 주세요.</span></a>` : ''}
    ${dupes.length ? `<button type="button" class="banner" data-act="dupes"><span>🔍</span><span>중복 의심 기록이 <b>${dupes.length}건</b> 있어요. 눌러서 확인해 주세요.</span></button>` : ''}
    ${showBackup ? `<a class="banner" href="#/settings"><span>💾</span><span>마지막 백업이 <b>${Math.floor(backupDays)}일 전</b>이에요. 백업 파일을 내보내 두세요.</span></a>` : ''}

    <section class="home-section">
      <h3>오늘 기록 <a href="#/log">전체 보기</a></h3>
      ${todayCount
        ? `<div class="tl-list">${mixedCards(today3, mealsById, 3)}</div>`
        : `<div class="empty card"><img src="${FACE}" alt="">오늘은 아직 기록이 없어요</div>`}
    </section>`;

  if (showUsage && !ui.usageWarned) {
    ui.usageWarned = true;
    toast(`저장 공간이 ${Math.min(100, Math.round(usage.ratio * 100))}% 찼어요. 오래된 사진을 지워 주세요`, 3600);
  }

  if (ui.bounceNext) {
    ui.bounceNext = false;
    requestAnimationFrame(() => bounce(view.querySelector('#face img')));
  }

  view.addEventListener('click', onClick);
  const timer = setInterval(() => {
    const el = view.querySelector('#since'); if (el) el.innerHTML = sinceMeal();
    const w = view.querySelector('#walk-for'); if (w) w.textContent = walkFor();
  }, 30000);

  async function onClick(e) {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'poop') openQuickRecord();
    else if (act === 'meal') openMealWalk('meal');
    else if (act === 'walk') openMealWalk('walk');
    else if (act === 'dupes') openDupes();
    const card = e.target.closest('.tl-card[data-store="meals"], .tl-card[data-store="walks"]');
    if (card) {
      const rec = await get(card.dataset.store, card.dataset.id);
      if (rec) openMealWalk(card.dataset.store === 'meals' ? 'meal' : 'walk', rec);
    }
  }

  return () => { clearInterval(timer); view.removeEventListener('click', onClick); };
}
