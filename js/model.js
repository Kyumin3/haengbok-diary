// 선택지(엑셀에서 쓰던 값 그대로 저장한다)와 날짜·계산 도우미

export const GUARDIANS = ['없음', '엄마', '아빠', '둘 다'];
export const CALL_RESULTS = ['즉시 반응', '늦게 반응', '무반응', '해당없음'];
export const CALL_LABEL = { '해당없음': '호출 안 함' };
export const CALL_SUCCESS = ['즉시 반응', '늦게 반응']; // 엑셀 대시보드 B6 기준
export const STOOLS = ['정상', '약간 무름', '중간 무름', '많이 무름', '설사', '단단함'];
/** 입력 화면은 '무름'을 먼저 고르고 그 아래에서 정도를 고른다. 정도를 안 고르면 '무름'으로 저장한다. */
export const STOOL_SOFT = '무름';
export const STOOL_SOFT_LEVELS = ['약간 무름', '중간 무름', '많이 무름'];
export const STOOL_KINDS = ['정상', STOOL_SOFT, '설사', '단단함'];
export const STOOL_KIND_SHORT = { '단단함': '단단' };
export const STOOL_LEVEL_SHORT = { '약간 무름': '약간', '중간 무름': '중간', '많이 무름': '많이' };
export const stoolKind = (v) => (v === STOOL_SOFT || STOOL_SOFT_LEVELS.includes(v) ? STOOL_SOFT : v ?? null);
/**
 * 정도를 나누기 전에는 '무름' 하나뿐이었고 저장값이 '약간 무름'이었다.
 * 이 시각(UTC) 전에 저장된 '약간 무름'은 예전 값이라 '중간 무름'으로 바꾼다 (db.js migrateOldStools).
 */
export const OLD_STOOL_BEFORE = '2026-12-06T07:07:30Z';
export const AMOUNTS = ['소', '중', '대'];
export const EATEN_AMOUNTS = ['한입/소량', '절반', '거의 전부', '전부'];
export const PRE_STATES = ['수면 중 기상', '깬 채 혼자', '식사 직후', '산책 직후'];
export const DEFAULT_SIGNALS = ['패드 냄새 맡기', '패드 위 안절부절', '빙글빙글', '놀이 중단'];
export const ROLES = ['엄마', '아빠'];
export const DISTANCES = ['1m 이내', '1~3m', '3m 초과', '다른 공간'];
export const DISTANCE_HINT = {
  '1m 이내': '바로 개입할 수 있는 거리',
  '1~3m': '가까이 있지만 즉각 개입이 어려울 수 있는 거리',
  '3m 초과': '즉각적인 개입이 어려운 거리',
  '다른 공간': '같은 공간에 보호자가 없음',
};
/** 배변 후 첫 행동. 이 밖의 값(예전 자유 입력 포함)은 '기타'로 보고 그 글을 그대로 둔다. 글 없이 '기타'만 고르면 '기타'로 저장한다. */
export const FIRST_ACTIONS = ['보호자 응시', '배변물 응시', '즉시 식분'];
export const FIRST_ACTION_ETC = '기타';
export const firstActionPick = (v) => (!v ? null : FIRST_ACTIONS.includes(v) ? v : FIRST_ACTION_ETC);
export const WALK_KINDS = ['산책', '놀이'];
/**
 * 산책 타이머 알림. 산책 시작을 누르면 알림 서버가 '산책 시작한 지 N분 지났어요'를 주기마다 보낸다.
 * 0 = 주기 알림 끄기. 끝을 깜빡해도 WALK_ALARM_CAP_MIN에 마지막 알림을 한 번 보내고 멈춘다.
 * 상한을 바꾸면 push-worker/worker.js의 같은 상수도 바꾼다.
 */
export const WALK_ALARM_EVERY = [10, 15, 20, 30, 0];
export const WALK_ALARM_CAP_MIN = 120;
/** 시작·끝 시각으로 활동 시간(분). 끝이 시작보다 앞이면 null */
export function walkMinutes(startAt, endAt) {
  if (!startAt || !endAt) return null;
  const m = Math.round((parseAt(endAt) - parseAt(startAt)) / 60000);
  return m >= 1 ? m : null;
}

/** 모든 시각은 시간대 없는 현지 시각 문자열 'YYYY-MM-DDTHH:mm:ss'로 저장한다 (정렬·인덱스 가능). */
const pad = (n) => String(n).padStart(2, '0');

export function toLocalISO(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export const nowISO = () => toLocalISO(new Date());
export const parseAt = (at) => new Date(at.length === 16 ? at + ':00' : at);
export const dayKey = (at) => at.slice(0, 10);
export const todayKey = () => dayKey(nowISO());
export const hourOf = (at) => Number(at.slice(11, 13));
export const hhmm = (at) => at.slice(11, 16);
export const hhmmss = (at) => at.slice(11, 19);

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
export function weekday(key) { return WEEK[new Date(key + 'T00:00:00').getDay()]; }
export function fmtDayLong(key) {
  const d = new Date(key + 'T00:00:00');
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})`;
}
export function fmtMD(at) { return `${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))}`; }
export function addDays(key, n) {
  const d = new Date(key + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return toLocalISO(d).slice(0, 10);
}

/** 두 시각 사이 분. */
export function minutesBetween(fromAt, toAt) {
  return (parseAt(toAt) - parseAt(fromAt)) / 60000;
}

/**
 * 식사→배변 간격(분). 엑셀 E열 = MOD(배변-식사, 1)*1440.
 * 날짜까지 알고 있으므로 실제 차이를 쓰고, 24시간이 넘으면 연결이 끊긴 것으로 보고 null.
 */
export function gapMin(poopAt, mealAt) {
  if (!poopAt || !mealAt) return null;
  const m = minutesBetween(mealAt, poopAt);
  if (m < 0 || m >= 1440) return null;
  return m;
}

/* ---------- 급여 알림 ----------
 * 그날 처음 기록한 식사를 아침으로 본다. 아침은 기상 시간이 달라 알리지 않고,
 * 직전 식사 + 5시간에 다음 급여(2차~4차)를 알린다. 4차를 먹은 뒤로는 알리지 않는다.
 */
export const FEED_GAP_MIN = 300;
export const FEED_MAX = 4;
export const SNOOZE_MIN = [10, 30]; // 안드로이드 알림창 버튼. sw.js의 같은 상수와 맞춘다
export const SNOOZE_STEP = 10;      // 앱 안 급여 알림 시트에서 10분 단위로 미룬다
export const SNOOZE_MAX = 180;      // push-worker의 SNOOZE_MAX_MIN과 같은 값

/** todayAts: 오늘 식사 시각들, now: 지금 시각. { dueAt, label, basisAt } 또는 알릴 게 없으면 null */
export function nextFeeding(todayAts, now = nowISO()) {
  const ats = [...todayAts].sort();
  const n = ats.length;
  if (n < 1 || n >= FEED_MAX) return null;
  const basisAt = ats[n - 1];
  const due = new Date(parseAt(basisAt).getTime() + FEED_GAP_MIN * 60000);
  if (due <= parseAt(now)) return null;
  return { dueAt: toLocalISO(due), label: `${n + 1}차 급여`, basisAt };
}

export function fmtDuration(min) {
  min = Math.max(0, Math.floor(min));
  const h = Math.floor(min / 60), m = min % 60;
  if (h === 0) return `${m}분`;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function newPoop(at = nowISO()) {
  return {
    id: uuid(), at, mealId: undefined, walkId: undefined,
    preState: null, stool: null, amount: null, guardian: null, eyeContact: null, distance: null,
    firstAction: '', approachSec: null, eaten: null, eatenAmount: null,
    called: null, callSec: null, callResult: null, rewarded: null, recovered: null,
    signals: [], note: '', recordedBy: null, status: '임시', photoId: null, photoThumb: null,
  };
}

/** 사람 존재 문구: '아빠 있음', '보호자 없음', '아빠 아이컨택' */
export function guardianPhrase(p) {
  if (!p.guardian) return null;
  if (p.guardian === '없음') return '보호자 없음';
  return `${p.guardian === '둘 다' ? '엄마·아빠' : p.guardian} ${p.eyeContact ? '아이컨택' : '있음'}`;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
