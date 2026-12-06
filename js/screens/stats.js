// S05 통계: 엑셀 요약대시보드 + 시간대분석 대체
import { todayKey, addDays, dayKey, DISTANCES, DISTANCE_HINT, PRE_STATES, STOOLS, AMOUNTS, FIRST_ACTIONS, FIRST_ACTION_ETC } from '../model.js';
import { list, listAll } from '../db.js';
import { computeMetrics, pct, round } from '../metrics.js';
import { FACE } from './home.js';

const PERIODS = [['7', '7일'], ['14', '14일'], ['28', '28일'], ['all', '전체']];
const mem = { period: 'all', hour: null };

function heatColor(h) {
  if (!h.poops) return 'var(--empty)';
  if (!h.eaten) return 'var(--mint-300)';
  // 식분 비율이 높을수록 진한 코랄
  const r = h.eaten / h.poops;
  return `color-mix(in srgb, var(--coral-500) ${Math.round(45 + r * 55)}%, white)`;
}

/** 카테고리마다 [이름, [[상황 문구, group], ...]] */
function categories(m) {
  return [
    ['사람 존재', [['보호자 없을 때', m.byGuardian['없음']], ['엄마만 있을 때', m.byGuardian['엄마']],
      ['아빠만 있을 때', m.byGuardian['아빠']], ['둘 다 있을 때', m.byGuardian['둘 다']]]],
    ['아이컨택', [['아이컨택했을 때', m.eyeOn], ['아이컨택 안 했을 때', m.eyeOff]]],
    ['유산균', [['유산균 넣은 식사 뒤', m.probioticOn], ['유산균 안 넣은 식사 뒤', m.probioticOff]]],
    ['보호자 거리', DISTANCES.map((d) => [`보호자가 ${d}에 있을 때`, m.byDistance[d]])],
    ['직전 상태', PRE_STATES.map((v) => [`'${v}'일 때`, m.byPreState[v]])],
    ['배변 상태', STOOLS.map((v) => [`변이 '${v}'일 때`, m.byStool[v]])],
    ['변 양', AMOUNTS.map((v) => [`양이 '${v}'일 때`, m.byAmount[v]])],
    // '즉시 식분'은 늘 식분이라 비교에서 뺀다
    ['배변 후 첫 행동', [...FIRST_ACTIONS.filter((v) => v !== '즉시 식분'), FIRST_ACTION_ETC].map((v) => [`첫 행동이 '${v}'일 때`, m.byFirstAction[v]])],
  ];
}

function insight(m, days) {
  if (m.known < 3) return { lines: [], t: '기록이 쌓이면 위험한 상황을 알려 드려요.', s: '식분 여부가 들어간 기록이 3건 이상 필요해요.' };
  // 카테고리마다 2건 이상 기록된 상황끼리 비교한다
  const lines = categories(m).map(([cat, list]) => {
    const groups = list.filter(([, g]) => g.n >= 2);
    if (groups.length < 2) return [cat, '비교할 기록이 아직 부족해요.'];
    const worst = [...groups].sort((a, b) => b[1].rate - a[1].rate)[0];
    const best = [...groups].sort((a, b) => a[1].rate - b[1].rate)[0];
    if (!(worst[1].rate > 0)) return [cat, '식분이 없었어요.'];
    let t = `${worst[0]} 식분 위험이 가장 높아요 (${pct(worst[1].rate)}).`;
    if (best[1].rate < worst[1].rate) t += ` ${best[0]}는 ${pct(best[1].rate)}예요.`;
    return [cat, t];
  });
  const t = m.eaten ? '상황별로 식분 위험을 비교했어요.' : '이 기간에는 식분이 없었어요. 잘하고 있어요!';
  const s = m.known < 30 || days < 14
    ? `기록이 ${m.known}건뿐이라 2~4주 더 쌓아서 판단해요. 각 상황은 2건 이상 기록돼야 비교해요.`
    : `${m.known}건 기준이에요. 각 상황은 2건 이상 기록돼야 비교해요.`;
  return { lines: m.eaten ? lines : [], t, s };
}

export async function render(view) {
  const draw = async () => {
    const today = todayKey();
    const from = mem.period === 'all' ? null : addDays(today, -(Number(mem.period) - 1));
    const to = addDays(today, 1);
    const [poops, meals] = await Promise.all([from ? list('poops', from, to) : listAll('poops'), listAll('meals')]);
    const mealsById = Object.fromEntries(meals.map((x) => [x.id, x]));
    const m = computeMetrics(poops, mealsById);
    const spanDays = poops.length ? new Set(poops.map((p) => dayKey(p.at))).size : 0;
    const ins = insight(m, spanDays);

    const bars = [
      ['보호자 없음', m.byGuardian['없음']], ['엄마 있음', m.byGuardian['엄마']], ['아빠 있음', m.byGuardian['아빠']],
      ['둘 다 있음', m.byGuardian['둘 다']], ['아이컨택 O', m.eyeOn], ['아이컨택 X', m.eyeOff],
      ['유산균 O', m.probioticOn], ['유산균 X', m.probioticOff],
    ].filter(([, g]) => g.n > 0);

    const distBars = DISTANCES.map((d) => [d, m.byDistance[d]]).filter(([, g]) => g.n > 0);
    const barRows = (list) => list.map(([label, g]) => `
              <div class="bar-row">
                <div class="bl">${label}</div>
                <div class="bt"><div class="bf" style="width:${Math.round((g.rate || 0) * 100)}%;${g.rate ? '' : 'min-width:0'}"></div></div>
                <div class="bv"><b>${pct(g.rate)}</b> ${g.eaten}/${g.n}</div>
              </div>`).join('');

    const heatRow = (start) => m.hours.slice(start, start + 12).map((h) =>
      `<button type="button" data-hour="${h.h}" class="${mem.hour === h.h ? 'sel' : ''}" style="background:${heatColor(h)}" aria-label="${h.h}시 응가 ${h.poops}회 식분 ${h.eaten}회"></button>`).join('');
    const hourInfo = mem.hour === null
      ? '칸을 누르면 그 시간의 횟수가 보여요'
      : (() => { const h = m.hours[mem.hour]; return `<b>${String(h.h).padStart(2, '0')}시</b> · 응가 ${h.poops}회 · 식분 ${h.eaten}회${h.poops ? ` (${pct(h.eaten / h.poops)})` : ''}`; })();
    // 고른 시간을 10분 단위 6칸 막대로 펼친다 (아래 코랄 = 식분, 위 민트 = 응가만)
    const slotChart = mem.hour === null ? '' : (() => {
      const h = m.hours[mem.hour];
      const max = Math.max(1, ...h.slots.map((s) => s.poops));
      const hh = String(h.h).padStart(2, '0');
      return `<div class="slot-chart" aria-label="${hh}시 10분 단위 기록">
        ${h.slots.map((s, i) => `
          <div class="slot">
            <div class="sv">${s.poops ? `${s.poops}회` : ''}</div>
            <div class="st" aria-label="${hh}:${i}0부터 10분 동안 응가 ${s.poops}회 식분 ${s.eaten}회">
              ${s.poops - s.eaten ? `<div class="sm" style="height:${(s.poops - s.eaten) / max * 100}%"></div>` : ''}
              ${s.eaten ? `<div class="sc" style="height:${s.eaten / max * 100}%"></div>` : ''}
            </div>
            <div class="sl">${i * 10}~${i * 10 + 10}분</div>
          </div>`).join('')}
      </div>`;
    })();

    view.innerHTML = `
      <div class="page-head">
        <h1 class="page-title">통계</h1>
        <div class="period" role="group" aria-label="기간">
          ${PERIODS.map(([k, l]) => `<button type="button" class="${mem.period === k ? 'on' : ''}" data-period="${k}" aria-pressed="${mem.period === k}">${l}</button>`).join('')}
        </div>
      </div>

      <div class="stats-body">
        ${!poops.length ? `<div class="empty card"><img src="${FACE}" alt="">이 기간에는 응가 기록이 없어요</div>` : `
        <div class="tiles2">
          <div class="stile"><div class="k">식분율</div><div class="v c num">${pct(m.eatRate)}</div><div class="n">${m.known}회 중 ${m.eaten}회</div></div>
          <div class="stile"><div class="k">호출 성공률</div><div class="v g num">${pct(m.callRate)}</div><div class="n">${m.callTries}회 중 ${m.callOk}회</div></div>
          <div class="stile"><div class="k">평균 식사→응가</div><div class="v num">${round(m.gapAvg)}<small>분</small></div><div class="n">${m.gapN ? `${round(m.gapMin)}분 ~ ${round(m.gapMax)}분` : '식사 연결 없음'}</div></div>
          <div class="stile"><div class="k">변 접근까지</div><div class="v num">${round(m.eatenApproachAvg ?? m.approachAvg)}<small>초</small></div><div class="n">${m.eatenApproachN ? `식분 ${m.eatenApproachN}회 평균` : '기록 없음'}</div></div>
        </div>

        <section class="box">
          <h2 class="section-title">시간대별 식분</h2>
          <div class="heat">${heatRow(0)}</div>
          <div class="heat-axis"><span>0시</span><span>3시</span><span>6시</span><span>9시</span></div>
          <div class="heat" style="margin-top:6px">${heatRow(12)}</div>
          <div class="heat-axis"><span>12시</span><span>15시</span><span>18시</span><span>21시</span></div>
          <div class="legend">
            <span><i style="background:var(--coral-500)"></i>식분</span>
            <span><i style="background:var(--mint-300)"></i>응가만</span>
            <span><i style="background:var(--empty);border:1px solid #DDEBEB"></i>기록 없음</span>
          </div>
          <div class="heat-info">${hourInfo}</div>
          ${slotChart}
        </section>

        <section class="box">
          <h2 class="section-title">상황별 식분율</h2>
          <div class="bars">
            ${bars.length ? barRows(bars) : '<div class="muted" style="font-size:13px">사람 존재를 기록하면 비교할 수 있어요</div>'}
          </div>
        </section>

        <section class="box">
          <h2 class="section-title">보호자 거리별 식분율</h2>
          <div class="bars">
            ${distBars.length ? barRows(distBars) : '<div class="muted" style="font-size:13px">보호자와의 거리를 기록하면 비교할 수 있어요</div>'}
          </div>
          <p class="set-note" style="margin:8px 0 0">${DISTANCES.map((d) => `${d}: ${DISTANCE_HINT[d]}`).join(' · ')}${m.distanceUnknown ? `<br>거리를 기록하지 않은 ${m.distanceUnknown}건은 빼고 계산했어요.` : ''}</p>
        </section>

        <div class="insight">
          <img src="${FACE}" alt="">
          <div><b>${ins.t}</b>${ins.lines.length ? `
            <ul class="insight-list">${ins.lines.map(([cat, t]) => `<li><b>${cat}</b> · ${t}</li>`).join('')}</ul>` : '<br>'}<span>${ins.s}</span></div>
        </div>

        <details class="box">
          <summary>엑셀 대시보드 지표 10개</summary>
          <table class="metric-table">
            <tr><td>총 배변 횟수</td><td>${m.total}회${m.pending ? ` <span class="muted" style="font-weight:400">(미완성 ${m.pending})</span>` : ''}</td></tr>
            <tr><td>식분 횟수</td><td>${m.eaten}회</td></tr>
            <tr><td>식분율</td><td>${pct(m.eatRate)}</td></tr>
            <tr><td>호출 시도 횟수</td><td>${m.callTries}회</td></tr>
            <tr><td>호출 성공 횟수</td><td>${m.callOk}회</td></tr>
            <tr><td>호출 성공률</td><td>${pct(m.callRate)}</td></tr>
            <tr><td>평균 식사→배변</td><td>${m.gapAvg === null ? '–' : `${m.gapAvg.toFixed(1)}분`}</td></tr>
            <tr><td>평균 변 접근시간</td><td>${m.approachAvg === null ? '–' : `${m.approachAvg.toFixed(1)}초`}</td></tr>
            <tr><td>사람 없을 때 식분율</td><td>${pct(m.byGuardian['없음'].rate)}</td></tr>
            <tr><td>아이컨택 O일 때 식분율</td><td>${pct(m.eyeOn.rate)}</td></tr>
          </table>
          <p class="set-note" style="margin:8px 0 0">식분율은 식분 여부가 기록된 응가만으로 계산해요.</p>
        </details>`}

        <p class="vet-note">이 기록은 행동 패턴 파악용이에요. 반복 구토·설사·체중 감소 같은 증상이 있으면 수의사 진료가 우선이에요.</p>
      </div>`;
  };

  await draw();

  const onClick = (e) => {
    const p = e.target.closest('[data-period]');
    if (p) { mem.period = p.dataset.period; return draw(); }
    const h = e.target.closest('[data-hour]');
    if (h) { const v = Number(h.dataset.hour); mem.hour = mem.hour === v ? null : v; return draw(); }
  };
  view.addEventListener('click', onClick);
  return { onData: draw, cleanup: () => view.removeEventListener('click', onClick) };
}
