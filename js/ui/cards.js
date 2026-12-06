// 타임라인 카드 (홈·기록 화면 공용)
import { esc, hhmm, gapMin, guardianPhrase, CALL_LABEL, fmtDuration } from '../model.js';

export function poopCard(p, mealsById) {
  const pending = p.status !== '완료';
  let title;
  if (p.eaten === true) title = `응가 · 식분${p.eatenAmount ? ` <em>${esc(p.eatenAmount.replace('/', '·'))}</em>` : ''}`;
  else if (p.eaten === false) title = '응가 · 안 먹음';
  else title = '응가';

  const subs = [];
  const g = guardianPhrase(p);
  if (g) subs.push(g);
  if (p.eaten && p.called && p.callSec) subs.push(`${p.callSec}초 뒤 호출`);
  if (p.callResult) subs.push(CALL_LABEL[p.callResult] ?? p.callResult);
  if (p.stool && p.stool !== '정상') subs.push(p.stool);
  const gap = gapMin(p.at, mealsById[p.mealId]?.at);
  if (gap !== null && subs.length < 3) subs.push(`식사 후 ${fmtDuration(gap)}`);
  if (!subs.length) subs.push(pending ? '홈캠 보고 나머지를 채워 주세요' : '');

  const cls = ['tl-card', p.eaten ? 'eaten' : '', pending ? 'pending' : ''].join(' ');
  return `<a class="${cls}" href="#/poop/${p.id}" data-id="${p.id}" data-store="poops">
    <div class="time">${hhmm(p.at)}</div>
    <div class="body"><div class="title">${title}</div><div class="sub">${esc(subs.join(' · '))}</div></div>
    ${p.photoThumb ? `<img class="tl-thumb" src="${esc(p.photoThumb)}" alt="">` : ''}
    ${pending ? '<span class="badge">미완성</span>' : '<div class="mark"></div>'}
  </a>`;
}

export function mealCard(m) {
  return `<button type="button" class="tl-card minor" data-id="${m.id}" data-store="meals">
    <div class="time">${hhmm(m.at)}</div><div class="title">식사${m.grams ? ` ${m.grams}g` : ''}${m.probiotic ? ' · 유산균' : ''}</div>
  </button>`;
}

export function walkCard(w) {
  return `<button type="button" class="tl-card minor" data-id="${w.id}" data-store="walks">
    <div class="time">${hhmm(w.at)}</div><div class="title">${w.ongoing ? `${esc(w.kind || '산책')} 중이에요` : `${esc(w.kind || '산책')}${w.minutes ? ` ${w.minutes}분` : ''}`}</div>
  </button>`;
}

/** 배변·식사·산책을 시간 역순으로 섞은 카드 목록 */
export function mixedCards({ poops = [], meals = [], walks = [] }, mealsById, limit = Infinity) {
  const items = [
    ...poops.map((r) => ({ at: r.at, r, f: poopCard })),
    ...meals.map((r) => ({ at: r.at, r, f: mealCard })),
    ...walks.map((r) => ({ at: r.at, r, f: walkCard })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit);
  return items.map((i) => `<div class="tl-item">${i.f(i.r, mealsById)}</div>`).join('');
}
