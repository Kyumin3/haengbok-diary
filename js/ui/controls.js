// 칩·세그먼트·스위치·스테퍼를 HTML 문자열로 그리고, 하나의 상태 객체에 연결한다.
import { esc } from '../model.js';

const enc = (v) => esc(JSON.stringify(v));

/** 단일 선택 칩. 선택된 칩을 다시 누르면 해제된다. */
export function chips(key, options, value, { size = '', labels = {}, multi = false, bare = false } = {}) {
  const inner = options.map((o) => {
    const on = multi ? (value || []).includes(o) : value === o;
    return `<button type="button" class="chip ${size} ${on ? 'on' : ''}" data-k="${key}" data-v="${enc(o)}" ${multi ? 'data-multi' : ''} aria-pressed="${on}">${esc(labels[o] ?? o)}</button>`;
  }).join('');
  return bare ? inner : `<div class="chips">${inner}</div>`;
}

export function seg(key, options, value, labels = {}) {
  return `<div class="seg" role="group">${options.map((o) =>
    `<button type="button" class="${value === o ? 'on' : ''}" data-k="${key}" data-v="${enc(o)}" aria-pressed="${value === o}">${esc(labels[o] ?? o)}</button>`
  ).join('')}</div>`;
}

export function sw(key, value) {
  return `<button type="button" class="switch ${value ? 'on' : ''}" role="switch" aria-checked="${!!value}" data-k="${key}" data-toggle></button>`;
}

export function stepper(key, value, unit, step = 1) {
  return `<div class="stepper">
    <button type="button" aria-label="빼기" data-step="${key}" data-d="${-step}">−</button>
    <input type="number" inputmode="numeric" min="0" data-num="${key}" value="${value ?? ''}" placeholder="–" aria-label="${unit}">
    <span class="unit">${unit}</span>
    <button type="button" aria-label="더하기" data-step="${key}" data-d="${step}">+</button>
  </div>`;
}

/**
 * root 안의 컨트롤 클릭·입력을 state에 반영한다.
 * onChange(key, {rerender}) : 칩·스위치처럼 모양이 바뀌는 경우 rerender=true
 */
export function bindControls(root, state, onChange) {
  root.addEventListener('click', (e) => {
    const step = e.target.closest('[data-step]');
    if (step) {
      const k = step.dataset.step;
      const v = Math.max(0, (Number(state[k]) || 0) + Number(step.dataset.d));
      state[k] = v;
      const input = root.querySelector(`[data-num="${k}"]`);
      if (input) input.value = v;
      onChange(k, { rerender: false });
      return;
    }
    const el = e.target.closest('[data-k]');
    if (!el || !root.contains(el)) return;
    const k = el.dataset.k;
    if (el.hasAttribute('data-toggle')) {
      state[k] = !state[k];
    } else {
      const v = JSON.parse(el.dataset.v);
      if (el.hasAttribute('data-multi')) {
        const arr = new Set(state[k] || []);
        arr.has(v) ? arr.delete(v) : arr.add(v);
        state[k] = [...arr];
      } else {
        state[k] = state[k] === v ? null : v;
      }
    }
    onChange(k, { rerender: true });
  });
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.num) {
      state[t.dataset.num] = t.value === '' ? null : Math.max(0, Math.round(Number(t.value)));
      onChange(t.dataset.num, { rerender: false });
    } else if (t.dataset.text) {
      state[t.dataset.text] = t.value;
      if (t.tagName === 'TEXTAREA') autoGrow(t);
      onChange(t.dataset.text, { rerender: false });
    }
  });
}

/** 메모 칸을 글 길이에 맞춰 늘린다. CSS field-sizing을 지원하는 브라우저는 그대로 둔다. */
export function autoGrow(ta) {
  if (CSS.supports?.('field-sizing', 'content')) return;
  ta.style.height = 'auto';
  ta.style.height = `${ta.scrollHeight + 2}px`;
}

/** 다시 그릴 때 스크롤·포커스를 지키기 위한 도우미 */
export function rerenderKeepScroll(scroller, fn) {
  const y = scroller.scrollTop;
  fn();
  scroller.scrollTop = y;
}
