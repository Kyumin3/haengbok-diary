// S06 설정: 이름·사진, 내 역할, 동기화(로그인), 급여 알림, 산책 알림, 사진 저장 공간, JSON 백업·엑셀 내보내기
import { ROLES, WALK_ALARM_EVERY, WALK_ALARM_CAP_MIN, esc, todayKey, addDays, fmtDayLong, toLocalISO, dayKey, hhmm } from '../model.js';
import { pushConfigured, pushEnv, pushStatus, testPush, setWalkSkipOthers, pushKinds, setPushKind } from '../push.js';
import { getSettings, setSetting, listAll, notifyChange, usageOf, poopsWithPhotoBefore, deletePhotosBefore, QUOTA_BYTES, WARN_RATIO } from '../db.js';
import { exportBackup, exportExcel, importFile } from '../backup.js';
import { status as sync, login, logout, flush, refreshUsage } from '../sync.js';
import { fmtBytes } from '../photo.js';
import { chips } from '../ui/controls.js';
import { toast, confirmSheet } from '../ui/feedback.js';
import { FACE } from './home.js';

function fmtWhen(iso) {
  if (!iso) return '아직 없음';
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d) / 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} (${days ? `${days}일 전` : '오늘'})`;
}

/** 사진을 360px 정사각형 JPEG data URL로 줄인다 */
async function shrinkPhoto(file) {
  const bmp = await createImageBitmap(file);
  const size = 360;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const s = Math.min(bmp.width, bmp.height);
  c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.85);
}

function syncLine() {
  if (!sync.user) return '';
  const parts = [sync.pending ? `보낼 변경 ${sync.pending}건` : '모두 보냄'];
  if (sync.lastSyncAt) parts.push(`마지막 동기화 ${fmtWhen(sync.lastSyncAt)}`);
  return `${parts.join(' · ')}${sync.error ? `<br><span class="warn-text">${esc(sync.error)}</span>` : ''}`;
}

function syncSection() {
  if (!sync.configured) {
    return `<p class="set-note">아직 동기화가 설정되지 않아 기록은 이 폰에만 저장돼요. <code>js/firebase-config.js</code>에 Firebase 설정을 넣으면 두 폰이 자동으로 맞춰져요.</p>`;
  }
  if (!sync.ready) {
    return `<p class="set-note">${esc(sync.error || '동기화 준비 중…')}</p>`;
  }
  if (!sync.user) {
    return `
      <p class="set-note">엄마·아빠 계정으로 로그인하면 두 폰의 기록과 사진이 자동으로 맞춰져요.</p>
      <form class="stack" data-login style="gap:8px">
        <input class="field" type="email" name="email" autocomplete="username" placeholder="이메일" required>
        <input class="field" type="password" name="password" autocomplete="current-password" placeholder="비밀번호" required>
        <button type="submit" class="btn-primary">로그인</button>
      </form>
      ${sync.error ? `<p class="set-note warn-text">${esc(sync.error)}</p>` : ''}`;
  }
  return `
    <div class="list-row"><span>로그인</span><span class="muted" style="font-size:13px">${esc(sync.user)}</span></div>
    <p class="set-note" data-sync-line>${syncLine()}</p>
    <div class="grid2">
      <button type="button" class="btn-secondary" style="height:44px" data-act="sync-now">지금 동기화</button>
      <button type="button" class="btn-secondary" style="height:44px" data-act="logout">로그아웃</button>
    </div>`;
}

const FEED_HOW = '그날 처음 기록한 밥을 아침으로 보고, 아침은 알리지 않아요. 직전 밥을 기록한 시각에서 5시간 뒤에 2차·3차·4차 급여를 알려요. 알림이 오면 10분·30분 뒤 다시 알림을 고를 수 있어요.';

/** 이 폰에서 알림을 켤 수 없는 이유. 켤 수 있으면 null */
function pushBlocked() {
  const env = pushEnv();
  if (!pushConfigured()) return '알림 서버가 아직 설정되지 않았어요. README의 \'급여 알림\' 순서대로 설정하면 켤 수 있어요.';
  if (!sync.user) return '위의 두 폰 동기화에 로그인하면 켤 수 있어요.';
  if (env.ios && !env.standalone) return '아이폰은 사파리에서 공유 → 홈 화면에 추가한 앱으로 열어야 알림을 켤 수 있어요 (iOS 16.4 이상).';
  if (!env.supported) return '이 브라우저는 알림을 지원하지 않아요.';
  return null;
}

/** 급여·산책 알림 받기 스위치 (폰마다 따로) */
function kindSwitch(kind, on) {
  const label = kind === 'feed' ? '이 폰에서 급여 알림 받기' : '이 폰에서 산책 알림 받기';
  return `
      <div class="list-row"><span>${label}</span>
        <button type="button" class="switch ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${label}" data-act="push-kind" data-kind="${kind}"></button>
      </div>
      ${pushEnv().permission === 'denied' ? '<p class="set-note warn-text">알림이 차단돼 있어요. 폰 설정에서 이 앱의 알림을 허용해 주세요.</p>' : ''}`;
}

function feedSection(s) {
  const blocked = pushBlocked();
  let body;
  if (blocked) body = `<p class="set-note">${blocked}</p>`;
  else {
    const on = pushKinds(s).feed;
    body = `${kindSwitch('feed', on)}
      <p class="set-note" data-feed-next>${on ? '다음 알림 확인 중…' : ''}</p>
      ${on ? '<button type="button" class="btn-secondary" style="height:44px" data-act="push-test">테스트 알림 보내기</button>' : ''}`;
  }
  return `${body}<p class="set-note">${FEED_HOW}</p>`;
}

function walkSection(s) {
  const every = Number(s.walkAlarmEvery) || 0;
  const blocked = pushBlocked();
  const on = !blocked && pushKinds(s).walk;
  return `
      ${blocked ? `<p class="set-note">${blocked}</p>` : kindSwitch('walk', on)}
      ${on ? `
      <div class="list-row"><span>상대방이 시작한 산책 알림 받지 않기</span>
        <button type="button" class="switch ${s.walkPushSkipOthers ? 'on' : ''}" role="switch" aria-checked="${!!s.walkPushSkipOthers}" aria-label="상대방이 시작한 산책 알림 받지 않기" data-act="walk-skip"></button>
      </div>` : ''}
      <div class="label">알림 주기 <span class="muted" style="font-weight:400">(두 폰 같이 써요)</span></div>
      <div class="chips">
        ${WALK_ALARM_EVERY.map((m) => `<button type="button" class="chip ${every === m ? 'on' : ''}" data-act="walk-every" data-v="${m}" aria-pressed="${every === m}">${m ? `${m}분` : '끄기'}</button>`).join('')}
      </div>
      <p class="set-note">홈에서 산책 → '지금 산책 시작'을 누르면 ${every ? `${every}분마다 '산책 시작한 지 N분 지났어요' 알림이 와요` : '주기 알림 없이 시간만 재요'}. '산책 끝'을 깜빡해도 ${WALK_ALARM_CAP_MIN / 60}시간이 지나면 한 번 더 알리고 멈춰요.</p>`;
}

/** 서버에 잡힌 다음 알림을 한 줄로 채운다 */
async function fillFeedNext(view) {
  const el = view.querySelector('[data-feed-next]');
  if (!el || !el.textContent) return;
  try {
    const st = await pushStatus();
    if (!el.isConnected) return;
    if (!st.subscribed) { el.innerHTML = '<span class="warn-text">서버에 이 폰이 등록돼 있지 않아요. 스위치를 껐다 켜 주세요.</span>'; return; }
    if (!st.sched) { el.textContent = `지금 잡힌 알림은 없어요 · 알림 받는 폰 ${st.devices}대`; return; }
    const at = toLocalISO(new Date(st.sched.dueAt));
    const day = dayKey(at) === todayKey() ? '오늘' : fmtDayLong(dayKey(at));
    el.textContent = `다음 알림: ${day} ${hhmm(at)} · ${st.sched.label || '급여'} · 알림 받는 폰 ${st.devices}대`;
  } catch (err) {
    if (el.isConnected) el.innerHTML = `<span class="warn-text">${esc(err.message)}</span>`;
  }
}

function usageSection(s, localPhotos) {
  const u = usageOf(s);
  let head;
  if (u && sync.user) {
    const pct = Math.min(100, Math.round(u.ratio * 100));
    const warn = u.ratio >= WARN_RATIO;
    head = `
      <div class="usage">
        <div class="usage-bar ${warn ? 'warn' : ''}"><i style="width:${Math.max(1, pct)}%"></i></div>
        <div class="row" style="justify-content:space-between">
          <span class="num ${warn ? 'warn-text' : ''}" style="font-weight:700">약 ${fmtBytes(u.used)} / ${fmtBytes(QUOTA_BYTES)} (${pct}%)</span>
          <button type="button" class="btn-small" data-act="usage-refresh">다시 확인</button>
        </div>
        <div class="set-note">서버 사진 ${u.photoCount}장 · 확인 ${fmtWhen(u.checkedAt)}</div>
        ${warn ? '<div class="set-note warn-text">90% 이상 찼어요. 아래에서 오래된 사진을 지워 공간을 늘려 주세요.</div>' : ''}
      </div>`;
  } else {
    head = `<div class="set-note">이 폰에 있는 사진 ${localPhotos}장. ${sync.user ? '서버 용량은 곧 확인돼요.' : '동기화에 로그인하면 서버 저장 공간(무료 1GB)이 보여요.'}</div>`;
  }
  return head;
}

export async function render(view, { query } = {}) {
  let cutDay = addDays(todayKey(), -180);
  let cutCount = 0;

  let kinds = { sub: false, feed: false, walk: false }; // 화면에 그린 알림 상태 (스위치를 누를 때 await 없이 쓰려고)
  const draw = async () => {
    const s = await getSettings();
    kinds = pushKinds(s);
    const [poops, meals, walks] = await Promise.all([listAll('poops'), listAll('meals'), listAll('walks')]);
    const localPhotos = poops.filter((p) => p.photoId).length;
    cutCount = (await poopsWithPhotoBefore(cutDay)).length;
    view.innerHTML = `
      <div class="page-head"><h1 class="page-title">설정</h1></div>
      <div class="set-body">
        <section class="sec">
          <h2 class="section-title">반려견</h2>
          <div class="profile">
            <div class="avatar"><img src="${s.photo || FACE}" alt="" class="${s.photo ? 'photo' : ''}"></div>
            <div class="stack" style="flex:1;gap:8px">
              <input class="field" data-name value="${esc(s.dogName)}" maxlength="12" aria-label="이름">
              <div class="row">
                <label class="btn-small file-btn">사진 바꾸기<input type="file" accept="image/*" data-photo></label>
                ${s.photo ? '<button type="button" class="btn-small" data-act="photo-reset">기본 얼굴로</button>' : ''}
              </div>
            </div>
          </div>
        </section>

        <section class="sec">
          <h2 class="section-title">내 역할</h2>
          <div class="set-note">이 폰에서 남기는 기록의 '기록한 보호자'로 저장돼요.</div>
          ${chips('role', ROLES, s.role)}
        </section>

        <section class="sec">
          <h2 class="section-title">두 폰 동기화</h2>
          ${syncSection()}
        </section>

        <section class="sec">
          <h2 class="section-title">급여 알림</h2>
          ${feedSection(s)}
        </section>

        <section class="sec">
          <h2 class="section-title">산책 알림</h2>
          ${walkSection(s)}
        </section>

        <section class="sec" id="photo-space">
          <h2 class="section-title">사진 저장 공간</h2>
          ${usageSection(s, localPhotos)}
          <div class="label" style="margin-top:4px">이 날짜 전에 기록한 사진 지우기</div>
          <div class="row">
            <input class="field" type="date" data-cut value="${cutDay}" max="${todayKey()}" style="flex:1">
          </div>
          <button type="button" class="btn-secondary btn-danger" style="height:48px" data-act="cut" ${cutCount ? '' : 'disabled'}>
            ${cutCount ? `${fmtDayLong(cutDay)} 전 사진 ${cutCount}장 지우기` : '이 날짜 전에는 사진이 없어요'}
          </button>
          <p class="set-note">기록은 그대로 남고 사진(썸네일 포함)만 지워져요. 두 폰 모두에서 지워지고 되돌릴 수 없어요.</p>
        </section>

        <section class="sec">
          <h2 class="section-title">백업·내보내기</h2>
          <div class="list-row"><span>저장된 기록</span><span class="muted num" style="font-size:13px">응가 ${poops.length} · 식사 ${meals.length} · 산책 ${walks.length}</span></div>
          <div class="list-row"><span>마지막 백업</span><span class="muted num" style="font-size:13px">${fmtWhen(s.lastBackupAt)}</span></div>
          <button type="button" class="btn-primary" data-act="export">백업 파일 내보내기 (JSON)</button>
          <button type="button" class="btn-secondary" data-act="export-excel">엑셀로 내보내기</button>
          ${'' /* 두 폰이 동기화되므로 가져오기 버튼은 숨겨 둔다. 다시 쓰려면 아래 줄을 살린다 (처리 코드는 그대로 있음)
          <label class="btn-secondary file-btn">백업 파일 가져오기·합치기<input type="file" accept="application/json,.json" data-import></label> */}
          <p class="set-note">두 폰은 동기화로 기록이 맞춰져서 따로 주고받을 필요는 없어요. 만일을 위해 가끔 백업 파일을 내보내 두세요. 백업 파일에는 사진 원본은 들어가지 않고 썸네일만 들어가요.</p>
          <p class="set-note">엑셀 파일은 응가·식사·산책 기록을 시트 3개로 나눠 담아요. 보기·정리용이라 앱으로 다시 가져올 수는 없어요.</p>
        </section>

        <p class="vet-note">행복이 응가일기 · 기록은 행동 패턴 파악용이에요. 구토·설사·체중 감소 같은 증상이 있으면 수의사 진료가 우선이에요.</p>
      </div>`;
    fillFeedNext(view);
  };

  await draw();
  if (query?.get('photos')) view.querySelector('#photo-space')?.scrollIntoView({ block: 'start' });

  const onClick = async (e) => {
    const role = e.target.closest('[data-k="role"]');
    if (role) {
      const s = await getSettings();
      const v = JSON.parse(role.dataset.v);
      await setSetting('role', s.role === v ? null : v);
      return draw();
    }
    const actEl = e.target.closest('[data-act]');
    const act = actEl?.dataset.act;
    if (act === 'push-kind') {
      // 아이폰은 버튼을 누른 직후에만 권한을 물을 수 있어서, 구독이 없으면 setPushKind가 첫 동작으로 권한을 요청한다
      const kind = actEl.dataset.kind;
      const turnOn = !actEl.classList.contains('on');
      const name = kind === 'feed' ? '급여' : '산책';
      actEl.disabled = true;
      try {
        await setPushKind(kind, turnOn, kinds);
        toast(turnOn ? `이 폰에서 ${name} 알림을 받아요` : `이 폰의 ${name} 알림을 껐어요`);
      } catch (err) { toast(err.message, 3200); }
      return draw();
    }
    if (act === 'walk-every') {
      await setSetting('walkAlarmEvery', Number(actEl.dataset.v));
      notifyChange(); // 진행 중인 산책이 있으면 새 주기를 서버에 보낸다
      return draw();
    }
    if (act === 'walk-skip') {
      const on = !actEl.classList.contains('on');
      actEl.disabled = true;
      try {
        await setWalkSkipOthers(on);
        toast(on ? '상대방이 시작한 산책 알림은 이 폰에 안 와요' : '상대방이 시작한 산책 알림도 이 폰에 와요');
      } catch (err) { toast(err.message, 3200); }
      return draw();
    }
    if (act === 'push-test') {
      try { await testPush(); toast('테스트 알림을 보냈어요. 잠시 뒤 도착해요'); } catch (err) { toast(err.message, 3200); }
      return;
    }
    if (act === 'export') {
      try {
        const r = await exportBackup();
        if (!r.cancelled) toast(`${r.name} 내보냈어요`);
      } catch (err) { toast(`내보내기 실패: ${err.message}`); }
    } else if (act === 'export-excel') {
      try {
        const r = await exportExcel();
        if (!r.cancelled) toast(`${r.name} 내보냈어요`);
      } catch (err) { toast(`엑셀 내보내기 실패: ${err.message}`); }
    } else if (act === 'photo-reset') {
      await setSetting('photo', null); notifyChange();
    } else if (act === 'sync-now') {
      await flush(); await refreshUsage(true);
      toast(sync.error ? sync.error : '동기화했어요', 2600);
    } else if (act === 'logout') {
      if (await confirmSheet('로그아웃할까요?<br><span class="muted" style="font-size:13px">이 폰의 기록은 그대로 남고, 다시 로그인하면 이어서 맞춰져요.</span>', { ok: '로그아웃', danger: false })) await logout();
    } else if (act === 'usage-refresh') {
      await refreshUsage(true);
    } else if (act === 'cut') {
      if (!cutCount) return;
      const msg = `<b>${fmtDayLong(cutDay)}</b> 전에 기록한 사진 <b>${cutCount}장</b>을 지울까요?<br><span class="muted" style="font-size:13px">기록은 남고 사진만 지워져요. 두 폰 모두에서 지워지고 되돌릴 수 없어요.</span>`;
      if (!(await confirmSheet(msg, { ok: `${cutCount}장 지우기` }))) return;
      const n = await deletePhotosBefore(cutDay);
      toast(`사진 ${n}장을 지웠어요${sync.user ? '' : '. 로그인하면 서버에서도 지워져요'}`, 2800);
    }
  };

  const onChange = async (e) => {
    const t = e.target;
    if (t.matches('[data-import]') && t.files[0]) {
      const f = t.files[0];
      t.value = '';
      if (!(await confirmSheet(`<b>${esc(f.name)}</b><br>이 파일의 기록을 이 폰의 기록과 합칠까요?`, { ok: '합치기', danger: false }))) return;
      try {
        const r = await importFile(f);
        toast(`새로 ${r.added}건, 갱신 ${r.updated}건, 그대로 ${r.skipped}건`, 3200);
      } catch (err) { toast(err.message, 3200); }
    } else if (t.matches('[data-photo]') && t.files[0]) {
      try { await setSetting('photo', await shrinkPhoto(t.files[0])); notifyChange(); }
      catch { toast('사진을 읽을 수 없어요'); }
    } else if (t.matches('[data-name]')) {
      await setSetting('dogName', t.value.trim() || '행복이');
      toast('이름을 바꿨어요');
    } else if (t.matches('[data-cut]') && t.value) {
      cutDay = t.value;
      await draw();
    }
  };

  const onSubmit = async (e) => {
    if (!e.target.matches('[data-login]')) return;
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true; btn.textContent = '로그인 중…';
    try {
      await login(e.target.email.value.trim(), e.target.password.value);
      document.activeElement?.blur();
      await draw();
      toast('로그인했어요. 기록을 맞추는 중이에요');
    } catch (err) {
      toast(err.message, 3200);
      btn.disabled = false; btn.textContent = '로그인';
    }
  };

  // 동기화 상태 줄만 갱신 (입력 중인 값이 지워지지 않게)
  const onSync = () => { const el = view.querySelector('[data-sync-line]'); if (el) el.innerHTML = syncLine(); };

  view.addEventListener('click', onClick);
  view.addEventListener('change', onChange);
  view.addEventListener('submit', onSubmit);
  window.addEventListener('sync-status', onSync);
  return {
    onData: () => {
      // 로그인 입력 중에는 다시 그리지 않는다
      if (view.querySelector('[data-login]')?.contains(document.activeElement)) return;
      return draw();
    },
    cleanup: () => {
      view.removeEventListener('click', onClick);
      view.removeEventListener('change', onChange);
      view.removeEventListener('submit', onSubmit);
      window.removeEventListener('sync-status', onSync);
    },
  };
}
