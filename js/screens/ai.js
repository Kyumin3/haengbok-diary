// AI 탭: 마지막 AI 일기 뒤로 생긴 기록을 글로 뽑아 AI 앱에 묻고, 받은 답을 붙여넣어 일기처럼 남긴다.
// 앱이 AI를 직접 부르지 않는다 (비용 0원). 글은 askText.js가 만든다.
import { esc, nowISO, dayKey, hhmm, fmtDayLong } from '../model.js';
import { listAll, put, softDelete, get, getSettings, setSetting } from '../db.js';
import { pct } from '../metrics.js';
import { buildAskData, splitProgressNote, answerBody, fmtAt, sinceOf, NOTE_MARK } from '../askText.js';
import { openSheet, toast, confirmSheet } from '../ui/feedback.js';
import { autoGrow } from '../ui/controls.js';
import { FACE } from './home.js';

// sent: 만든 글, from·to: 글에 담은 기간, madeAt: 글을 만든 시각(UTC), info: 건수 안내
const EMPTY_DRAFT = { answer: '', sent: '', from: null, to: null, madeAt: null, eatRate: null, info: '' };

/** AI 답의 간단한 꾸밈(**굵게**, # 제목)만 살려서 보여 준다. esc 먼저 해서 안전하다. */
function rich(text) {
  return esc(text).split('\n').map((l) => {
    const h = /^#{1,6}\s*(.*)$/.exec(l);
    if (h) return `<b>${h[1]}</b>`;
    return l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  }).join('\n');
}

const sortNew = (a, b) => (a.at < b.at ? 1 : -1);
const when = (at) => `${fmtDayLong(dayKey(at))} ${hhmm(at)}`;
const range = (n) => (n.dataTo ? `${n.dataFrom ? fmtAt(n.dataFrom) : '처음'} ~ ${fmtAt(n.dataTo)} 기록` : '');
const rateText = (r) => (typeof r === 'number' ? `그 기간 식분율 ${pct(r)}` : '');
const joinDot = (...xs) => xs.filter(Boolean).join(' · ');

async function copyText(text, fallbackEl) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 클립보드를 못 쓰는 브라우저: 글을 선택해 두고 직접 복사하게 한다
    fallbackEl.focus();
    fallbackEl.select();
    try { return document.execCommand('copy'); } catch { return false; }
  }
}

/** 일기 카드: 답을 길게 보여 주고, 누르면 전체를 연다 */
function noteCard(n) {
  return `<button type="button" class="ai-card" data-note="${esc(n.id)}">
    <div class="ai-meta">${esc(joinDot(when(n.at), n.by))}</div>
    <div class="ai-q-line">${esc(joinDot(range(n), rateText(n.eatRate)))}</div>
    <div class="ai-text ai-clip">${rich(answerBody(n.answer))}</div>
    ${n.memo ? `<div class="ai-memo">메모 · ${esc(n.memo)}</div>` : ''}
    <div class="ai-more">전체 보기</div>
  </button>`;
}

function openNote(id) {
  openSheet(async (el, close) => {
    const n = await get('aiNotes', id);
    if (!n) { close(); return; }
    let memo = n.memo || '';
    let at = n.at.slice(0, 16);
    el.innerHTML = `<div class="grip"></div>
      <div>
        <div class="sheet-title">AI 기록일기</div>
        <div class="sheet-sub">${esc(joinDot(when(n.at), n.by && `${n.by}가 물어봤어요`))}</div>
      </div>
      ${n.dataTo ? `<div class="info-line">${esc(joinDot(range(n), rateText(n.eatRate)))}</div>` : ''}
      <div class="q">
        <div class="q-title">AI 답</div>
        <div class="ai-text">${rich(answerBody(n.answer))}</div>
      </div>
      ${n.note ? `<div class="q"><div class="q-title">${NOTE_MARK}</div><div class="info-line ai-text">${rich(n.note)}</div>
        <div class="set-note">다음 데이터를 만들 때 가장 최근 ${NOTE_MARK}를 함께 넣어요.</div></div>` : ''}
      <div class="q">
        <div class="q-title">물어본 날짜·시각</div>
        <input class="field" type="datetime-local" data-at value="${esc(at)}">
      </div>
      <div class="q">
        <div class="q-title">우리 메모</div>
        <textarea class="field" rows="3" style="min-height:88px" data-memo placeholder="물어본 내용, 해 본 것, 느낀 점을 적어 두세요">${esc(memo)}</textarea>
      </div>
      <details class="ai-sent">
        <summary>그때 보낸 데이터 보기</summary>
        <div class="ai-text">${esc(n.sent || '')}</div>
      </details>
      <div class="foot">
        <button class="btn-secondary btn-danger" data-a="del">삭제</button>
        <button class="btn-primary" data-a="save">저장</button>
      </div>`;
    el.querySelector('[data-memo]').addEventListener('input', (e) => { memo = e.target.value; autoGrow(e.target); });
    el.querySelector('[data-at]').addEventListener('input', (e) => { at = e.target.value; });
    el.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'save') {
        if (!at) return toast('날짜를 골라 주세요');
        await put('aiNotes', { ...n, memo: memo.trim(), at: at.slice(0, 16) === n.at.slice(0, 16) ? n.at : `${at.slice(0, 16)}:00` });
        toast('저장했어요');
        close();
      } else if (a === 'del') {
        if (!(await confirmSheet('이 AI 기록일기를 지울까요? 두 폰 모두에서 지워져요.<br>지우면 다음 데이터는 그 전 기록일기 뒤부터 뽑아요.'))) return;
        await softDelete('aiNotes', n.id);
        toast('지웠어요');
        close();
      }
    });
  }, { label: 'AI 기록일기' });
}

/** 다음 데이터의 기준이 되는 일기: 데이터를 가장 늦게까지 담은 것 (날짜를 앞으로 고쳐도 기준은 그대로) */
const sortData = (a, b) => ((a.dataTo || a.at) < (b.dataTo || b.at) ? 1 : -1);

export async function render(view) {
  const s0 = await getSettings();
  const draft = { ...EMPTY_DRAFT, ...(s0.aiDraft || {}) };
  let saveTimer;
  const saveDraft = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; setSetting('aiDraft', { ...draft }); }, 400);
  };

  const lastNote = async () => (await listAll('aiNotes')).sort(sortData)[0] || null;

  /** 마지막 일기 뒤로 생긴 기록을 글로 만든다 */
  const makeData = async () => {
    const [s, poops, meals, walks, last] = await Promise.all([
      getSettings(), listAll('poops'), listAll('meals'), listAll('walks'), lastNote(),
    ]);
    const madeAt = new Date().toISOString();
    const r = buildAskData({ poops, meals, walks, lastNote: last, now: nowISO(), dogName: s.dogName });
    const c = r.counts;
    const info = joinDot(
      `응가 ${c.poops} · 식사 ${c.meals} · 산책 ${c.walks}`,
      r.edited && `고친 예전 기록 ${r.edited}`,
    );
    return { ...r, madeAt, info };
  };

  view.innerHTML = `
    <div class="page-head"><h1 class="page-title">AI</h1></div>
    <div class="stats-body">
      <div class="seg ai-tabs" role="tablist">
        <button type="button" role="tab" data-pane="diary">AI 기록일기</button>
        <button type="button" role="tab" data-pane="ask">질문하기</button>
      </div>

      <div class="stack" style="gap:10px" data-pane-body="diary">
        <button type="button" class="btn-primary" data-act="register">AI 답 등록하기</button>
        <div class="stack" style="gap:10px" data-list></div>
      </div>

      <div class="stack" style="gap:10px" data-pane-body="ask" hidden>
        <section class="box stack">
          <h2 class="section-title">AI에게 물어볼 데이터</h2>
          <p class="set-note" style="margin:0" data-since></p>
          <button type="button" class="btn-primary" data-act="make">AI에게 물어볼 데이터 만들기</button>
          <div class="stack" data-made hidden>
            <div class="info-line" data-info></div>
            <textarea class="field ai-preview" readonly data-text aria-label="AI에게 보낼 데이터"></textarea>
            <button type="button" class="btn-secondary" style="height:48px" data-act="copy">다시 복사하기</button>
            <p class="set-note" style="margin:0">쓰시는 AI 앱에 붙여넣고, 맨 끝 [질문] 아래에 궁금한 것을 이어서 적어 물어보세요. 답을 받으면 'AI 기록일기'에서 등록해 주세요.</p>
          </div>
        </section>

      </div>
    </div>`;

  const $ = (sel) => view.querySelector(sel);
  const textEl = $('[data-text]');
  const showPane = (name) => {
    view.querySelectorAll('[data-pane]').forEach((b) => {
      const on = b.dataset.pane === name;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on);
    });
    view.querySelectorAll('[data-pane-body]').forEach((el) => { el.hidden = el.dataset.paneBody !== name; });
    if (name === 'diary') markLong();
  };
  const showMade = () => {
    $('[data-made]').hidden = !draft.sent;
    textEl.value = draft.sent;
    $('[data-info]').textContent = draft.info;
  };

  const markLong = () => view.querySelectorAll('.ai-clip').forEach((el) => {
    if (el.clientHeight) el.classList.toggle('long', el.scrollHeight > el.clientHeight + 2);
  });
  const drawList = async () => {
    const notes = await listAll('aiNotes');
    const since = sinceOf([...notes].sort(sortData)[0] || null);
    $('[data-since]').textContent = since
      ? `마지막 AI 기록일기(${fmtAt(since)}까지 데이터) 뒤로 새로 생기거나 고친 기록만 뽑아요.`
      : '아직 AI 기록일기가 없어서 지금까지의 기록을 모두 뽑아요.';
    $('[data-list]').innerHTML = notes.length
      ? notes.sort(sortNew).map(noteCard).join('')
      : `<div class="empty card"><img src="${FACE}" alt="">아직 AI 기록일기가 없어요<br>'질문하기'에서 데이터를 만들어 물어보고<br>받은 답을 위에서 등록해 주세요</div>`;
    // 넘치는 답만 아래를 흐리게 (숨긴 탭에서는 높이를 못 재므로 탭을 열 때 다시 잰다)
    markLong();
  };
  await drawList();
  showPane('diary');
  showMade();

  /** AI 답 등록 시트: 큰 입력 칸 + 물어본 날짜 */
  const openRegister = () => openSheet((el, close) => {
    // 데이터를 만든 시각에 물어봤을 테니 그 시각을 기본으로 (없으면 지금)
    let at = (draft.to || nowISO()).slice(0, 16);
    el.innerHTML = `<div class="grip"></div>
      <div>
        <div class="sheet-title">AI 답 등록</div>
        <div class="sheet-sub">${draft.sent
          ? esc(`질문하기에서 만든 데이터(${draft.from ? fmtAt(draft.from) : '처음'} ~ ${fmtAt(draft.to)})와 함께 저장해요`)
          : '만든 데이터 없이 답만 저장해요. 다음 데이터는 이 날짜 뒤부터 뽑아요.'}</div>
      </div>
      <div class="q">
        <div class="q-title">물어본 날짜·시각</div>
        <input class="field" type="datetime-local" data-reg-at value="${esc(at)}" max="${esc(nowISO().slice(0, 16))}">
      </div>
      <div class="q">
        <div class="row" style="justify-content:space-between">
          <div class="q-title">AI 답</div>
          <button type="button" class="btn-small" data-a="paste">붙여넣기</button>
        </div>
        <textarea class="field ai-answer" data-reg-answer placeholder="AI 답을 여기에 붙여넣어 주세요. 길어도 괜찮아요.">${esc(draft.answer)}</textarea>
        <div class="set-note">답 끝의 '${NOTE_MARK}'는 따로 모아 다음 데이터에 같이 넣어요.</div>
      </div>
      <div class="foot">
        <button class="btn-secondary" data-a="cancel">닫기</button>
        <button class="btn-primary" data-a="save" ${draft.answer.trim() ? '' : 'disabled'}>저장</button>
      </div>`;
    const ta = el.querySelector('[data-reg-answer]');
    const saveBtn = el.querySelector('[data-a="save"]');
    const setAnswer = (v) => { draft.answer = v; saveBtn.disabled = !v.trim(); saveDraft(); };
    ta.addEventListener('input', () => setAnswer(ta.value));
    el.querySelector('[data-reg-at]').addEventListener('input', (e) => { at = e.target.value; });
    el.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'cancel') close();
      else if (a === 'paste') {
        try {
          const t = await navigator.clipboard.readText();
          if (!t.trim()) return toast('복사한 글이 없어요');
          ta.value = t;
          setAnswer(t);
        } catch {
          ta.focus();
          toast('칸을 길게 눌러 붙여넣어 주세요', 3000);
        }
      } else if (a === 'save') {
        const answer = draft.answer.trim();
        if (!answer) return;
        if (!at) return toast('날짜를 골라 주세요');
        const s = await getSettings();
        await put('aiNotes', {
          at: `${at.slice(0, 16)}:00`, by: s.role || null,
          dataFrom: draft.sent ? draft.from : null, dataTo: draft.sent ? draft.to : null,
          madeAt: draft.sent ? draft.madeAt : new Date().toISOString(), eatRate: draft.sent ? draft.eatRate : null,
          sent: draft.sent, answer, note: splitProgressNote(answer), memo: '',
        });
        Object.assign(draft, EMPTY_DRAFT);
        clearTimeout(saveTimer);
        saveTimer = null;
        await setSetting('aiDraft', null);
        showMade();
        close();
        window.scrollTo(0, 0);
        toast('AI 기록일기에 저장했어요');
      }
    });
  }, { label: 'AI 답 등록' });

  const onClick = async (e) => {
    const pane = e.target.closest('[data-pane]');
    if (pane) { showPane(pane.dataset.pane); window.scrollTo(0, 0); return; }
    const card = e.target.closest('[data-note]');
    if (card) return openNote(card.dataset.note);

    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'register') openRegister();
    else if (act === 'make') {
      const r = await makeData();
      if (!r.text) {
        Object.assign(draft, { sent: '', info: '' });
        showMade();
        saveDraft();
        return toast('마지막 AI 기록일기 뒤로 새 기록이 없어요', 2600);
      }
      Object.assign(draft, { sent: r.text, from: r.from, to: r.to, madeAt: r.madeAt, eatRate: r.eatRate, info: r.info });
      showMade();
      saveDraft();
      const ok = await copyText(r.text, textEl);
      toast(ok ? '복사했어요. AI 앱에 붙여넣어 주세요' : '아래 글을 길게 눌러 직접 복사해 주세요', 2600);
    } else if (act === 'copy') {
      const ok = await copyText(draft.sent, textEl);
      toast(ok ? '복사했어요' : '글을 길게 눌러 직접 복사해 주세요');
    }
  };

  view.addEventListener('click', onClick);

  return {
    // 다른 폰에서 바뀌면 목록만 새로 그린다 (쓰던 답은 그대로)
    onData: drawList,
    cleanup: () => {
      if (saveTimer) { clearTimeout(saveTimer); setSetting('aiDraft', { ...draft }); }
      view.removeEventListener('click', onClick);
    },
  };
}
