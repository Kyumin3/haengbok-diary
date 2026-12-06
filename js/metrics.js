// 엑셀 '요약대시보드'·'시간대분석' 시트를 대신하는 계산. DB를 모르는 순수 함수다.
import { gapMin, hourOf, CALL_SUCCESS, DISTANCES, PRE_STATES, STOOLS, AMOUNTS, FIRST_ACTIONS, FIRST_ACTION_ETC, firstActionPick } from './model.js';

/**
 * 보호자와의 거리. 사용자가 직접 고른 거리만 센다.
 * '보호자 없음'일 때 자동으로 채워지는 '다른 공간'이나 거리를 안 고른 기록은 null(통계에서 뺌).
 */
export const distanceOf = (p) => (p.guardian && p.guardian !== '없음' && p.distance) || null;

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const rate = (n, d) => (d ? n / d : null);

/**
 * @param poops 배변 기록 (삭제 제외)
 * @param mealsById { id: meal }
 */
export function computeMetrics(poops, mealsById) {
  // 식분 여부를 모르는 기록(미완성 등)은 비율 계산에서 뺀다
  const known = poops.filter((p) => p.eaten === true || p.eaten === false);
  const eaten = known.filter((p) => p.eaten);
  const calls = poops.filter((p) => p.called === true);
  const callOk = calls.filter((p) => CALL_SUCCESS.includes(p.callResult));
  const gaps = poops
    .map((p) => gapMin(p.at, mealsById[p.mealId]?.at))
    .filter((g) => g !== null);
  const approach = poops.map((p) => p.approachSec).filter((x) => typeof x === 'number');
  const eatenApproach = eaten.map((p) => p.approachSec).filter((x) => typeof x === 'number');

  const group = (pred) => {
    const g = known.filter(pred);
    const e = g.filter((p) => p.eaten).length;
    return { n: g.length, eaten: e, rate: rate(e, g.length) };
  };

  // 시간마다 10분 단위 6칸(slots)도 함께 센다
  const hours = Array.from({ length: 24 }, (_, h) => ({
    h, poops: 0, eaten: 0, slots: Array.from({ length: 6 }, () => ({ poops: 0, eaten: 0 })),
  }));
  for (const p of poops) {
    const hr = hours[hourOf(p.at)];
    const sl = hr.slots[Math.min(5, Math.floor(Number(p.at.slice(14, 16)) / 10) || 0)];
    hr.poops++; sl.poops++;
    if (p.eaten) { hr.eaten++; sl.eaten++; }
  }

  return {
    total: poops.length,
    pending: poops.filter((p) => p.status !== '완료').length,
    known: known.length,
    eaten: eaten.length,
    eatRate: rate(eaten.length, known.length),
    callTries: calls.length,
    callOk: callOk.length,
    callRate: rate(callOk.length, calls.length),
    gapAvg: avg(gaps), gapMin: gaps.length ? Math.min(...gaps) : null, gapMax: gaps.length ? Math.max(...gaps) : null, gapN: gaps.length,
    approachAvg: avg(approach), eatenApproachAvg: avg(eatenApproach), eatenApproachN: eatenApproach.length,
    byGuardian: {
      '없음': group((p) => p.guardian === '없음'),
      '엄마': group((p) => p.guardian === '엄마'),
      '아빠': group((p) => p.guardian === '아빠'),
      '둘 다': group((p) => p.guardian === '둘 다'),
    },
    present: group((p) => p.guardian && p.guardian !== '없음'),
    eyeOn: group((p) => p.eyeContact === true),
    // 연결된 식사에 유산균을 넣었는지. 유산균 기능 전에 저장한 식사(값 없음)는 양쪽 모두에서 뺀다
    probioticOn: group((p) => mealsById[p.mealId]?.probiotic === true),
    probioticOff: group((p) => mealsById[p.mealId]?.probiotic === false),
    eyeOff: group((p) => p.eyeContact === false && p.guardian && p.guardian !== '없음'),
    byDistance: Object.fromEntries(DISTANCES.map((d) => [d, group((p) => distanceOf(p) === d)])),
    // 보호자 없음 기록은 거리를 묻지 않으므로 '거리 안 적은 건수'에서도 뺀다
    distanceUnknown: known.filter((p) => p.guardian !== '없음' && !distanceOf(p)).length,
    // 카테고리별 식분율 (값을 안 고른 기록은 그 카테고리에서 빠진다)
    byPreState: Object.fromEntries(PRE_STATES.map((v) => [v, group((p) => p.preState === v)])),
    byStool: Object.fromEntries(STOOLS.map((v) => [v, group((p) => p.stool === v)])),
    byAmount: Object.fromEntries(AMOUNTS.map((v) => [v, group((p) => p.amount === v)])),
    byFirstAction: Object.fromEntries([...FIRST_ACTIONS, FIRST_ACTION_ETC].map((v) => [v, group((p) => firstActionPick(p.firstAction) === v)])),
    hours,
  };
}

export const pct = (r) => (r === null || r === undefined ? '–' : `${Math.round(r * 100)}%`);
export const round = (x) => (x === null || x === undefined ? '–' : String(Math.round(x)));
