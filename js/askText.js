// AI에게 물어볼 데이터. 마지막 AI 일기 뒤로 생긴 기록만 글로 뽑는다 (AI를 부르지 않는다).
// DB를 모르는 순수 함수라 node로 따로 불러 시험할 수 있다.
import { dayKey, hhmm, fmtDayLong, fmtMD, gapMin, guardianPhrase } from './model.js';
import { computeMetrics, distanceOf, pct, round } from './metrics.js';

export const NOTE_MARK = '진행 노트';
export const NOTE_MAX = 800;

const oneLine = (s) => String(s).replace(/\s*\n\s*/g, ' / ').trim();
/** 'YYYY-MM-DDTHH:mm' → '12/6 19:31' */
export const fmtAt = (at) => `${fmtMD(at)} ${hhmm(at)}`;

/** 데이터를 뽑을 기준. 마지막 일기가 데이터를 만든 시각(없으면 저장 시각). 처음이면 null */
export const sinceOf = (lastNote) => (lastNote ? lastNote.dataTo || lastNote.at : null);

function poopLine(p, mealsById) {
  const t = [`${hhmm(p.at)} 응가${p.status !== '완료' ? '(미완성)' : ''}`];
  if (p.eaten === true) t.push(`식분 O${p.eatenAmount ? `(${p.eatenAmount})` : ''}`);
  else if (p.eaten === false) t.push('식분 X');
  const g = guardianPhrase(p);
  if (g) t.push(`${g}${distanceOf(p) ? ` ${distanceOf(p)}` : ''}`);
  if (p.preState) t.push(`직전 ${p.preState}`);
  if (p.signals?.length) t.push(`신호 ${p.signals.join('/')}`);
  if (p.stool) t.push(`변 ${p.stool}`);
  if (p.amount) t.push(`양 ${p.amount}`);
  if (p.firstAction) t.push(`첫 행동 ${p.firstAction}`);
  if (typeof p.approachSec === 'number') t.push(`변 접근 ${p.approachSec}초`);
  if (p.called === true && p.callResult !== '해당없음') t.push(`호출${p.callSec ? ` ${p.callSec}초 뒤` : ''}${p.callResult ? ` ${p.callResult}` : ''}`);
  if (p.rewarded === true) t.push('트릿 보상');
  if (p.recovered === true) t.push('변 회수');
  const gap = gapMin(p.at, mealsById[p.mealId]?.at);
  if (gap !== null) t.push(`식사 ${Math.round(gap)}분 뒤`);
  if (p.note?.trim()) t.push(`메모: ${oneLine(p.note)}`);
  return t.join(' · ');
}
const mealLine = (m) => `${hhmm(m.at)} 식사${m.grams ? ` ${m.grams}g` : ''}${m.probiotic === true ? ' · 유산균 O' : m.probiotic === false ? ' · 유산균 X' : ''}`;
const walkLine = (w) => `${hhmm(w.at)} ${w.kind || '산책'}${w.ongoing ? ' 중' : w.minutes ? ` ${w.minutes}분` : ''}`;

/** 기록을 날짜별로 묶어 줄로 쓴다 */
function dayLines(items) {
  const out = [];
  let day = null;
  for (const { at, line } of items.sort((a, b) => (a.at < b.at ? -1 : 1))) {
    if (dayKey(at) !== day) { day = dayKey(at); out.push(`(${fmtDayLong(day)})`); }
    out.push(`- ${line}`);
  }
  return out;
}

/**
 * @param o.poops, o.meals, o.walks 삭제 제외 기록
 * @param o.lastNote 가장 최근 AI 일기 (없으면 null)
 * @param o.now 지금 현지 시각 'YYYY-MM-DDTHH:mm:ss'
 * @param o.dogName 강아지 이름
 * @returns { text, from, to, counts, edited, eatRate } 새 기록도 고친 기록도 없으면 text는 null
 */
export function buildAskData({ poops, meals, walks, lastNote, now, dogName }) {
  const mealsById = Object.fromEntries(meals.map((x) => [x.id, x]));
  const from = sinceOf(lastNote);
  const editedAfter = lastNote ? lastNote.madeAt || lastNote.updatedAt || '' : null;
  const isNew = (r) => !from || r.at >= from;
  // 기준 시각 전 기록인데 지난번 데이터를 만든 뒤 고친 것 (나중에 채운 미완성 기록 등)
  const isEdited = (r) => !!from && r.at < from && (r.updatedAt || '') > editedAfter;

  const pick = (rows) => ({ fresh: rows.filter(isNew), edited: rows.filter(isEdited) });
  const P = pick(poops), M = pick(meals), W = pick(walks);
  const counts = { poops: P.fresh.length, meals: M.fresh.length, walks: W.fresh.length };
  const edited = P.edited.length + M.edited.length + W.edited.length;
  const m = computeMetrics(P.fresh, mealsById);
  const base = { from, to: now, counts, edited, eatRate: m.eatRate };
  if (!counts.poops && !counts.meals && !counts.walks && !edited) return { ...base, text: null };

  const items = (g) => [
    ...g(P).map((r) => ({ at: r.at, line: poopLine(r, mealsById) })),
    ...g(M).map((r) => ({ at: r.at, line: mealLine(r) })),
    ...g(W).map((r) => ({ at: r.at, line: walkLine(r) })),
  ];

  const L = [];
  L.push('강아지 배변 훈련 기록이에요. 특히 자기 변을 먹는 행동(식분)을 줄이는 게 목표예요.');
  L.push('보호자(엄마·아빠)가 앱에 남긴 기록을 앱이 정리했어요.');
  L.push('');
  L.push('[강아지]');
  L.push(`이름: ${dogName || '행복이'}`);
  L.push('');
  L.push(`[기간] ${from ? `지난번 물어본 뒤 ${fmtAt(from)}` : '처음 기록'}부터 ${fmtAt(now)}까지`);
  L.push('');

  L.push('[이 기간 요약]');
  L.push(`- 응가 ${counts.poops}회, 식사 ${counts.meals}회, 산책·놀이 ${counts.walks}회`);
  L.push(`- 식분율: ${m.known ? `${pct(m.eatRate)} (${m.known}회 중 ${m.eaten}회)` : '식분 여부를 적은 응가가 아직 없어요'}${typeof lastNote?.eatRate === 'number' ? ` / 지난번 기간 ${pct(lastNote.eatRate)}` : ''}`);
  if (m.callTries) L.push(`- 호출 성공률: ${pct(m.callRate)} (${m.callTries}회 중 ${m.callOk}회)`);
  if (m.gapN) L.push(`- 식사 후 응가까지 평균 ${round(m.gapAvg)}분`);
  if (m.eatenApproachN) L.push(`- 먹었을 때 변에 다가가기까지 평균 ${round(m.eatenApproachAvg)}초`);
  const sit = [
    ['보호자 없을 때', m.byGuardian['없음']], ['엄마만 있을 때', m.byGuardian['엄마']],
    ['아빠만 있을 때', m.byGuardian['아빠']], ['둘 다 있을 때', m.byGuardian['둘 다']],
    ['아이컨택했을 때', m.eyeOn], ['보호자는 있지만 아이컨택 안 했을 때', m.eyeOff],
    ['유산균 넣은 식사 뒤', m.probioticOn], ['유산균 안 넣은 식사 뒤', m.probioticOff],
  ].filter(([, g]) => g.n > 0);
  if (sit.length) L.push(`- 상황별 식분율: ${sit.map(([t, g]) => `${t} ${pct(g.rate)}(${g.eaten}/${g.n})`).join(', ')}`);
  L.push('');

  if (counts.poops || counts.meals || counts.walks) {
    L.push('[기록]');
    L.push(...dayLines(items((g) => g.fresh)));
    L.push('');
  }
  if (edited) {
    L.push('[지난번 뒤에 고치거나 채운 예전 기록]');
    L.push(...dayLines(items((g) => g.edited)));
    L.push('');
  }

  if (lastNote?.note?.trim()) {
    L.push('[지난번에 정리해 준 진행 노트]');
    L.push(lastNote.note.trim());
    L.push('');
  }

  L.push('[부탁]');
  L.push('전문 용어 없이 쉬운 말로, 집에서 바로 해 볼 수 있게 답해 주세요. 건강 문제가 의심되면 수의사 진료를 먼저 권해 주세요.');
  L.push(`답 맨 끝에는 "${NOTE_MARK}:"라고 쓰고, 다음에 다시 물을 때 참고할 지금까지의 흐름과 다음 목표를 5줄 안으로 정리해 주세요.`);
  L.push('');
  L.push('[질문]');
  return { ...base, text: L.join('\n') };
}

/**
 * 답에서 '진행 노트' 제목 줄을 찾는다 (마지막 것).
 * '진행 노트:', '**진행 노트:**', '## 진행 노트'처럼 줄 맨 앞에 제목으로 쓴 것만 센다.
 * 문장 속에 '진행 노트'라는 말이 섞인 줄은 세지 않는다.
 * @returns { start: 제목 줄 시작 위치, rest: 제목 뒤 글 } 또는 null
 */
// 앞에는 #, *, -, 이모지 같은 꾸밈만 올 수 있다 (글자·숫자가 오면 문장으로 본다)
const NOTE_LINE = new RegExp(`^[^\\p{L}\\p{N}\\n]*${NOTE_MARK}[ \\t*_]*(?::|$)`, 'gmu');
function findNote(s) {
  let m, last = null;
  NOTE_LINE.lastIndex = 0;
  while ((m = NOTE_LINE.exec(s))) last = { start: m.index, rest: s.slice(m.index + m[0].length) };
  return last;
}

/** 답 끝의 '진행 노트:' 아래를 떼어 낸다. 없으면 null */
export function splitProgressNote(answer) {
  const f = findNote(String(answer || ''));
  if (!f) return null;
  const note = f.rest.replace(/^[\s*_:]+/, '').trim(); // '**진행 노트:**'의 닫는 꾸밈 지우기
  return note ? note.slice(0, NOTE_MAX) : null;
}

/** 화면에 보일 답: 끝의 진행 노트 부분은 따로 보여 주므로 뺀다 (저장된 답은 그대로 둔다) */
export function answerBody(answer) {
  const s = String(answer || '');
  if (!splitProgressNote(s)) return s;
  // 진행 노트 앞에 붙은 구분선(---)·빈 줄도 함께 정리한다
  return s.slice(0, findNote(s).start).replace(/(\s*(-{3,}|\*{3,}|_{3,}))+\s*$/, '').trimEnd();
}

/** 일기 목록에 보일 답의 첫 줄 (꾸밈 기호 빼고) */
export function firstLine(answer) {
  const clean = (l) => l.replace(/[#*_>`]/g, '').replace(/^[-\s]+/, '').trim();
  const lines = String(answer || '').split('\n');
  // '## 요약' 같은 제목 줄은 건너뛰고 본문 첫 줄을 쓴다
  const body = lines.filter((l) => !/^\s*#/.test(l)).map(clean).find(Boolean);
  return body || lines.map(clean).find(Boolean) || '';
}
