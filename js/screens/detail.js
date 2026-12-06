// S03 상세 기록: 엑셀 22개 항목 전체 입력, 임시 기록 이어 쓰기
import {
  GUARDIANS, DISTANCES, DISTANCE_HINT, FIRST_ACTIONS, FIRST_ACTION_ETC, firstActionPick, CALL_RESULTS, CALL_LABEL, STOOL_SOFT, STOOL_SOFT_LEVELS, STOOL_KINDS, STOOL_KIND_SHORT, STOOL_LEVEL_SHORT, stoolKind, AMOUNTS, EATEN_AMOUNTS, PRE_STATES, DEFAULT_SIGNALS,
  esc, hhmm, fmtMD, gapMin, fmtDuration, minutesBetween,
} from '../model.js';
import { db, get, savePoop, softDelete, getSettings, setSetting, addPhoto, removePhoto, usageOf } from '../db.js';
import { compressPhoto } from '../photo.js';
import { getPhoto } from '../sync.js';
import { chips, seg, sw, stepper, bindControls } from '../ui/controls.js';
import { toast, confirmSheet, pawConfetti, ui } from '../ui/feedback.js';
import { icons } from '../ui/icons.js';
import { goBack } from '../app.js';

async function nearby(store, at, maxMin) {
  const rows = await db[store].where('at').belowOrEqual(at).reverse().limit(30).toArray();
  return rows.filter((r) => !r.deleted && minutesBetween(r.at, at) < maxMin);
}

export async function render(view, { id }) {
  const orig = await get('poops', id);
  if (!orig) {
    view.innerHTML = `<div class="detail-head"><button class="icon-btn" data-back aria-label="뒤로">${icons.back}</button><div class="h1">기록을 찾을 수 없어요</div></div>
      <div class="empty">지워졌거나 다른 폰의 기록일 수 있어요.</div>`;
    view.querySelector('[data-back]').onclick = goBack;
    return;
  }
  const s = await getSettings();
  const state = structuredClone(orig);
  state.signals = state.signals || [];
  state.stoolKind = stoolKind(state.stool); // 화면용, 저장할 때 뺀다
  state.firstActionPick = firstActionPick(state.firstAction); // 화면용, 저장할 때 뺀다
  let etcText = state.firstActionPick === FIRST_ACTION_ETC && state.firstAction !== FIRST_ACTION_ETC ? state.firstAction : '';
  let dirty = false;
  let adding = false;
  let meals = [], walks = [];
  let photoSrc = null;     // 원본 사진 (받기 전에는 썸네일을 보여 준다)
  let photoNote = '';
  let photoBusy = false;

  const loadLinks = async () => {
    [meals, walks] = await Promise.all([nearby('meals', state.at, 1440), nearby('walks', state.at, 1440)]);
    // 연결된 기록이 범위 밖이면 목록에 추가
    for (const [arr, key, store] of [[meals, 'mealId', 'meals'], [walks, 'walkId', 'walks']]) {
      if (state[key] && !arr.some((r) => r.id === state[key])) { const r = await get(store, state[key]); if (r) arr.push(r); }
    }
  };
  await loadLinks();

  const signalOptions = [...new Set([...DEFAULT_SIGNALS, ...(s.customSignals || []), ...state.signals])];

  const opt = (r, label, sel) => `<option value="${r.id}" ${sel ? 'selected' : ''}>${esc(label)}</option>`;
  const fmtLinkDate = (at) => (at.slice(0, 10) === state.at.slice(0, 10) ? hhmm(at) : `${fmtMD(at)} ${hhmm(at)}`);

  const render = () => {
    const meal = meals.find((m) => m.id === state.mealId);
    const gap = meal ? gapMin(state.at, meal.at) : null;
    const subs = [state.recordedBy ? `${state.recordedBy} 기록` : null, gap !== null ? `식사 후 ${fmtDuration(gap)}` : null].filter(Boolean);
    const done = state.status === '완료';
    const called = state.callResult && state.callResult !== '해당없음';

    view.innerHTML = `
      <div class="detail-head">
        <button type="button" class="icon-btn" data-act="back" aria-label="뒤로">${icons.back}</button>
        <div style="flex:1;min-width:0">
          <div class="h1">${fmtMD(state.at)} ${hhmm(state.at)} 응가</div>
          <div class="h2">${esc(subs.join(' · ') || '나머지 항목을 채워 주세요')}</div>
        </div>
        <span class="status-badge ${done ? 'done' : 'temp'}">${done ? '완료' : '미완성'}</span>
      </div>

      <div class="detail-body">
        <section class="sec">
          <h2 class="section-title">시각·연결</h2>
          <div class="label">배변 시각</div>
          <input class="field" type="datetime-local" step="1" data-k-at value="${state.at}">
          <div class="grid2">
            <div class="stack" style="gap:6px">
              <div class="label">직전 식사</div>
              <select class="field" data-link="mealId">
                <option value="">없음</option>
                ${meals.sort((a, b) => (a.at < b.at ? 1 : -1)).map((m) => opt(m, `${fmtLinkDate(m.at)}${m.grams ? ` · ${m.grams}g` : ''}`, m.id === state.mealId)).join('')}
              </select>
            </div>
            <div class="stack" style="gap:6px">
              <div class="label">직전 산책·활동</div>
              <select class="field" data-link="walkId">
                <option value="">없음</option>
                ${walks.sort((a, b) => (a.at < b.at ? 1 : -1)).map((w) => opt(w, `${fmtLinkDate(w.at)} ${w.kind || '산책'}${w.minutes ? ` ${w.minutes}분` : ''}`, w.id === state.walkId)).join('')}
              </select>
            </div>
          </div>
        </section>

        <section class="sec">
          <h2 class="section-title">배변 전</h2>
          <div class="label">직전 상태</div>
          ${chips('preState', PRE_STATES, state.preState, { size: 'sm' })}
          <div class="label">배변 전 신호</div>
          <div class="chips">
            ${chips('signals', signalOptions, state.signals, { size: 'sm', multi: true, bare: true })}
            ${adding
              ? '<input class="chip-input" data-new-signal placeholder="예: 꼬리 내리기" enterkeyhint="done">'
              : '<button type="button" class="chip sm add" data-act="add-signal">+ 추가</button>'}
          </div>
        </section>

        <section class="sec">
          <h2 class="section-title">배변</h2>
          <div class="label">상태</div>
          ${seg('stoolKind', STOOL_KINDS, state.stoolKind, STOOL_KIND_SHORT)}
          ${state.stoolKind === STOOL_SOFT ? `
            <div class="label">얼마나 물렀나요?</div>
            ${seg('stool', STOOL_SOFT_LEVELS, state.stool, STOOL_LEVEL_SHORT)}` : ''}
          <div class="label">양</div>
          ${seg('amount', AMOUNTS, state.amount)}
        </section>

        <section class="sec">
          <h2 class="section-title">사진</h2>
          ${state.photoId ? `
            <img class="poop-photo" src="${esc(photoSrc || state.photoThumb || '')}" alt="응가 사진">
            ${photoNote ? `<div class="set-note">${esc(photoNote)}</div>` : ''}
            <div class="row">
              <label class="btn-small file-btn">사진 바꾸기<input type="file" accept="image/*" data-photo></label>
              <button type="button" class="btn-small" data-act="photo-del">사진 지우기</button>
            </div>` : `
            <label class="btn-secondary file-btn" style="height:48px">${photoBusy ? '사진 줄이는 중…' : '+ 사진 추가'}<input type="file" accept="image/*" data-photo ${photoBusy ? 'disabled' : ''}></label>
            <div class="set-note">변 상태를 나중에 비교할 수 있게 찍어 두세요. 작게 줄여서 저장돼요.</div>`}
        </section>

        <section class="sec" style="gap:4px">
          <h2 class="section-title" style="margin-bottom:6px">배변 후</h2>
          <div class="label">사람 존재</div>
          <div style="margin:6px 0 4px">${chips('guardian', GUARDIANS, state.guardian, { size: 'sm' })}</div>
          ${state.guardian && state.guardian !== '없음' ? `
            <div class="list-row"><span>배변 당시 아이컨택</span>${sw('eyeContact', state.eyeContact)}</div>
            <div class="label" style="margin-top:10px">보호자와의 거리</div>
            <div style="margin:6px 0 4px">${chips('distance', DISTANCES, state.distance, { size: 'sm' })}</div>
            <div class="set-note" style="margin-bottom:6px">${state.distance
              ? esc(DISTANCE_HINT[state.distance] || '')
              : '1m 이내: 바로 개입 가능 · 1~3m: 즉각 개입이 어려울 수 있음 · 3m 초과: 즉각 개입 어려움 · 다른 공간: 같은 공간에 보호자 없음'}</div>` : ''}
          <div class="label" style="margin-top:10px">배변 후 첫 행동</div>
          <div style="margin:6px 0 4px">${chips('firstActionPick', [...FIRST_ACTIONS, FIRST_ACTION_ETC], state.firstActionPick, { size: 'sm' })}</div>
          ${state.firstActionPick === FIRST_ACTION_ETC ? `
            <input class="field" data-text="etcText" value="${esc(etcText)}" placeholder="어떤 행동을 했는지 적어 주세요" style="margin:2px 0 6px">` : ''}
          <div class="label" style="margin-top:10px">변을 먹었나요?</div>
          <div class="eaten-q" style="margin:6px 0">
            <button type="button" class="big-choice sm no ${state.eaten === false ? 'on' : ''}" data-k="eaten" data-v="false">안 먹었어요</button>
            <button type="button" class="big-choice sm yes ${state.eaten === true ? 'on' : ''}" data-k="eaten" data-v="true">먹었어요</button>
          </div>
          ${state.eaten ? `<div class="label">먹은 양</div><div style="margin:6px 0">${chips('eatenAmount', EATEN_AMOUNTS, state.eatenAmount, { size: 'sm' })}</div>` : ''}
          <div class="list-row"><span>변 접근까지</span>${stepper('approachSec', state.approachSec, '초')}</div>
          <div class="label" style="margin-top:10px">호출 반응</div>
          <div style="margin:6px 0 4px">${chips('callResult', CALL_RESULTS, state.callResult, { size: 'sm', labels: CALL_LABEL })}</div>
          ${called ? `<div class="list-row"><span>호출 시점</span>${stepper('callSec', state.callSec, '초')}</div>` : ''}
          <div class="list-row"><span>트릿파티 보상</span>${sw('rewarded', state.rewarded)}</div>
          <div class="list-row"><span>변 회수 성공</span>${sw('recovered', state.recovered)}</div>
        </section>

        <label class="sec">
          <span class="section-title">메모</span>
          <textarea class="field" data-text="note" rows="6" placeholder="홈캠에서 본 행동을 적어 주세요">${esc(state.note)}</textarea>
        </label>

        <button type="button" class="btn-secondary btn-danger" data-act="delete" style="height:48px">이 기록 삭제</button>
      </div>

      <div class="detail-foot">
        <button type="button" class="btn-secondary" data-act="temp">임시 저장</button>
        <button type="button" class="btn-primary" data-act="done">완료로 저장</button>
      </div>`;

    if (adding) view.querySelector('[data-new-signal]')?.focus();
  };

  render();
  let prevGuardian = state.guardian;

  const loadPhoto = async () => {
    if (!state.photoId) return;
    const id = state.photoId;
    const data = await getPhoto(id);
    if (id !== state.photoId) return;
    photoSrc = data;
    photoNote = data ? '' : '원본 사진을 아직 받지 못했어요. 인터넷에 연결되면 다시 열어 주세요.';
    const img = view.querySelector('.poop-photo');
    if (img && data) img.src = data;
    else render();
  };
  loadPhoto();

  bindControls(view, state, (k, { rerender }) => {
    dirty = true;
    if (k === 'eaten' && !state.eaten) state.eatenAmount = null;
    if (k === 'firstActionPick') {
      const pick = state.firstActionPick;
      state.firstAction = pick === FIRST_ACTION_ETC ? (etcText.trim() || FIRST_ACTION_ETC) : (pick || '');
    }
    if (k === 'stoolKind') state.stool = state.stoolKind;
    // 정도를 다시 눌러 풀면 '무름'만 남긴다
    if (k === 'stool' && !state.stool && state.stoolKind === STOOL_SOFT) state.stool = STOOL_SOFT;
    if (k === 'etcText') {
      etcText = state.etcText;
      delete state.etcText;
      state.firstAction = etcText.trim() || FIRST_ACTION_ETC;
    }
    if (k === 'guardian' && (!state.guardian || state.guardian === '없음')) state.eyeContact = state.guardian === '없음' ? false : state.eyeContact;
    if (k === 'guardian') {
      // 보호자가 없으면 거리는 '다른 공간', 다시 사람을 고르면 거리를 새로 고르게 한다
      if (state.guardian === '없음') state.distance = '다른 공간';
      else if (prevGuardian === '없음' && state.distance === '다른 공간') state.distance = null;
      prevGuardian = state.guardian;
    }
    if (rerender) render();
  });

  const setPhoto = async (file) => {
    const u = usageOf(await getSettings());
    if (u && u.ratio >= 1) return toast('저장 공간이 가득 찼어요. 설정에서 오래된 사진을 지워 주세요', 3200);
    photoBusy = true; render();
    try {
      const { data, thumb } = await compressPhoto(file);
      if (state.photoId) await removePhoto(state.photoId);
      state.photoId = await addPhoto(state.id, state.at, data);
      state.photoThumb = thumb;
      photoSrc = data; photoNote = '';
      await save(state.status);
      toast(u && u.ratio >= 0.9 ? `사진을 저장했어요. 저장 공간이 ${Math.round(u.ratio * 100)}% 찼어요` : '사진을 저장했어요', 2600);
    } catch { toast('사진을 읽을 수 없어요'); }
    photoBusy = false; render();
  };

  const onChange = async (e) => {
    const t = e.target;
    if (t.matches('[data-photo]') && t.files[0]) {
      const f = t.files[0];
      t.value = '';
      await setPhoto(f);
    } else if (t.matches('[data-k-at]') && t.value) {
      state.at = t.value.length === 16 ? `${t.value}:00` : t.value;
      dirty = true;
      await loadLinks();
      render();
    } else if (t.dataset.link) {
      state[t.dataset.link] = t.value || null;
      dirty = true;
      render();
    }
  };

  const addSignal = async (input) => {
    const v = input.value.trim();
    adding = false;
    if (v) {
      if (!signalOptions.includes(v)) {
        signalOptions.push(v);
        await setSetting('customSignals', [...new Set([...(s.customSignals || []), v])]);
      }
      if (!state.signals.includes(v)) state.signals.push(v);
      dirty = true;
    }
    render();
  };
  const onKey = (e) => {
    if (e.target.matches('[data-new-signal]') && e.key === 'Enter') { e.preventDefault(); addSignal(e.target); }
  };
  const onBlur = (e) => { if (e.target.matches('[data-new-signal]') && adding) addSignal(e.target); };

  const save = async (status) => {
    const { firstActionPick: _pick, stoolKind: _kind, ...rest } = state;
    const out = { ...rest, status };
    out.called = out.callResult ? out.callResult !== '해당없음' : null;
    if (!out.called) out.callSec = null;
    if (status === '완료') {
      // 완료 시 스위치를 켜지 않은 항목은 X로 본다 (엑셀 O/X와 같게)
      for (const k of ['rewarded', 'recovered']) if (out[k] === null) out[k] = false;
      if (out.guardian && out.guardian !== '없음' && out.eyeContact === null) out.eyeContact = false;
    }
    await savePoop(out);
    dirty = false;
    return out;
  };

  const onClick = async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'add-signal') { adding = true; render(); }
    else if (act === 'photo-del') {
      if (!(await confirmSheet('이 기록의 사진을 지울까요?<br><span class="muted" style="font-size:13px">두 폰 모두에서 지워져요.</span>'))) return;
      await removePhoto(state.photoId);
      state.photoId = null; state.photoThumb = null; photoSrc = null; photoNote = '';
      await save(state.status);
      render();
      toast('사진을 지웠어요');
    }
    else if (act === 'back') { if (dirty) { await save(state.status); toast('저장했어요'); } goBack(); }
    else if (act === 'temp') { await save('임시'); toast('임시 저장했어요'); goBack(); }
    else if (act === 'done') {
      if (state.eaten === null) return toast('변을 먹었는지 골라 주세요');
      if (!state.guardian) return toast('사람 존재를 골라 주세요');
      const wasEaten = orig.eaten;
      await save('완료');
      ui.bounceNext = true;
      if (state.eaten === false && wasEaten !== false) pawConfetti();
      toast('완료로 저장했어요');
      goBack();
    } else if (act === 'delete') {
      if (await confirmSheet(`${fmtMD(state.at)} ${hhmm(state.at)} 응가 기록을 지울까요?`)) {
        await softDelete('poops', state.id);
        dirty = false;
        toast('지웠어요');
        goBack();
      }
    }
  };

  view.addEventListener('change', onChange);
  view.addEventListener('click', onClick);
  view.addEventListener('keydown', onKey);
  view.addEventListener('focusout', onBlur);

  return {
    // 다른 곳에서 데이터가 바뀌어도 편집 중인 화면은 다시 그리지 않는다
    onData: () => {},
    cleanup: () => {
      view.removeEventListener('change', onChange);
      view.removeEventListener('click', onClick);
      view.removeEventListener('keydown', onKey);
      view.removeEventListener('focusout', onBlur);
      if (dirty) save(state.status);
    },
  };
}
