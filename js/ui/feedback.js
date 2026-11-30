// 바텀시트, 확인창, 토스트, 발바닥 컨페티

/** 화면 사이에 넘기는 작은 UI 상태 (예: 저장 직후 홈에서 얼굴 튀기기) */
export const ui = { bounceNext: false, usageWarned: false };

let toastTimer;
export function toast(msg, ms = 2200) {
  let el = document.querySelector('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/**
 * 바텀시트를 연다. build(sheetEl, close)가 내용을 채운다.
 * 반환값: close 함수
 */
export function openSheet(build, { label = '시트', onClose } = {}) {
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  backdrop.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${label}"></div>`;
  const sheet = backdrop.firstElementChild;
  document.body.appendChild(backdrop);
  document.body.style.overflow = 'hidden';
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.classList.remove('open');
    document.body.style.overflow = '';
    window.removeEventListener('hashchange', close);
    document.removeEventListener('keydown', onKey);
    setTimeout(() => backdrop.remove(), 250);
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
  window.addEventListener('hashchange', close);
  document.addEventListener('keydown', onKey);
  build(sheet, close);
  requestAnimationFrame(() => requestAnimationFrame(() => backdrop.classList.add('open')));
  return close;
}

/** 브라우저 confirm 대신 쓰는 확인 시트. Promise<boolean> */
export function confirmSheet(text, { ok = '삭제', danger = true } = {}) {
  return new Promise((resolve) => {
    let answer = false;
    openSheet((el, close) => {
      el.innerHTML = `<div class="grip"></div>
        <div class="confirm-text">${text}</div>
        <div class="foot" style="grid-template-columns:1fr 1fr">
          <button class="btn-secondary" data-a="no">취소</button>
          <button class="${danger ? 'btn-secondary btn-danger' : 'btn-primary'}" data-a="yes">${ok}</button>
        </div>`;
      el.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (!a) return;
        answer = a === 'yes';
        close();
      });
    }, { label: '확인', onClose: () => resolve(answer) });
  });
}

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 식분 X 저장 시 발바닥 컨페티 */
export function pawConfetti() {
  if (reduced()) return;
  const n = 18;
  const w = window.innerWidth;
  for (let i = 0; i < n; i++) {
    const p = document.createElement('div');
    p.className = 'paw';
    p.textContent = '🐾';
    const x = w / 2 + (Math.random() - 0.5) * Math.min(w, 430) * 0.9;
    p.style.left = `${x}px`;
    p.style.top = `-30px`;
    document.body.appendChild(p);
    const fall = window.innerHeight * (0.55 + Math.random() * 0.4);
    const rot = (Math.random() - 0.5) * 120;
    p.animate(
      [
        { transform: 'translateY(0) rotate(0deg)', opacity: 1 },
        { transform: `translateY(${fall}px) rotate(${rot}deg)`, opacity: 0 },
      ],
      { duration: 1100 + Math.random() * 700, delay: Math.random() * 250, easing: 'cubic-bezier(.25,.6,.4,1)', fill: 'forwards' }
    ).onfinish = () => p.remove();
  }
}

/** 행복이 얼굴 0.3초 튀기 */
export function bounce(el) {
  if (!el || reduced()) return;
  el.classList.remove('bounce');
  void el.offsetWidth;
  el.classList.add('bounce');
}
