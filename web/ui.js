/* Small helpers shared by every part of the page. */
const PATHS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  sliders: '<path d="M4 8h10M18 8h2M4 16h2M10 16h10"/><circle cx="16" cy="8" r="2"/><circle cx="8" cy="16" r="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  heart: '<path d="M12 20S4 15 4 9.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 8 2.500C20 15 12 20 12 20Z"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  down: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  home: '<path d="M4 11.500 12 5l8 6.500V20h-5.500v-5h-5v5H4Z"/>',
  files: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m4 16 4.500-4.500 4 4L15 13l5 4.500"/><circle cx="15" cy="9" r="1"/>',
  rows: '<rect x="4" y="5" width="9" height="6" rx="1.500"/><rect x="16" y="5" width="4" height="6" rx="1.500"/><rect x="4" y="14" width="4" height="6" rx="1.500"/><rect x="11" y="14" width="9" height="6" rx="1.500"/>',
  squares: '<rect x="4" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="4" y="13.500" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="13.500" width="6.500" height="6.500" rx="1.500"/>',
  table: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2.500"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  jump: '<path d="M4 17v-3a4 4 0 0 1 4-4h11M15 6l4 4-4 4"/>',
  open: '<path d="M14 5h5v5M19 5l-8 8M10 6H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-3"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2.500"/><path d="M5 15a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2h8a1 1 0 0 1 1 1"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4"/>',
  pencil: '<path d="m5 19 1-4L16 5l3 3L9 18Z"/>',
  chat: '<path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/>',
  wall: '<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M9 20h6M12 16v4"/>',
  share: '<path d="M12 15V4M8 7.500 12 4l4 3.500M6 12v7h12v-7"/>',
  camera: '<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M9 7l1.500-2.500h3L15 7"/><circle cx="12" cy="13" r="3"/>',
  play: '<path d="M8 5.500v13l11-6.500Z" fill="currentColor"/>',
};
export const icon = (name) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
export const $ = (sel, from = document) => from.querySelector(sel);
export const $$ = (sel, from = document) => [...from.querySelectorAll(sel)];
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const fillIcons = (from = document) => $$('[data-icon]', from).forEach((el) => { el.innerHTML = icon(el.dataset.icon) + el.innerHTML; el.removeAttribute('data-icon'); });

export const size = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);
export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/* Motion. Only transform and opacity ever move, so the browser can animate off the main thread. */
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
export const calm = () => reduced.matches || document.documentElement.dataset.motion === 'calm';
const pace = () => (calm() ? 0 : document.documentElement.dataset.motion === 'quick' ? 0.55 : 1);
/* A real spring, sampled once into a CSS easing curve. */
function spring(damping) {
  const w = 9, wd = w * Math.sqrt(1 - damping ** 2), pts = [];
  for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    pts.push((1 - Math.exp(-damping * w * t) * (Math.cos(wd * t) + ((damping * w) / wd) * Math.sin(wd * t))).toFixed(4));
  }
  pts[32] = 1;
  return `linear(${pts.join(',')})`;
}
export const SPRING = spring(0.72);
export const GLIDE = spring(0.92);
export const OUT = 'cubic-bezier(.2,.8,.2,1)';
document.documentElement.style.setProperty('--spring', SPRING);
document.documentElement.style.setProperty('--glide', GLIDE);
export function move(el, frames, duration = 450, easing = GLIDE, options = {}) {
  return el.animate(frames, { duration: Math.max(1, duration * pace()), easing, ...options });
}
/* A change of look spreads out in a circle from where you clicked. The browser blends two still pictures, so it stays smooth. */
export function reveal(x, y, change) {
  if (calm() || !document.startViewTransition || document.hidden) return change();
  const html = document.documentElement;
  html.classList.add('revealing');
  const t = document.startViewTransition(change);
  t.ready.then(() => {
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    html.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: 620 * pace(), easing: 'cubic-bezier(.4,0,.2,1)', pseudoElement: '::view-transition-new(root)' });
  }).catch(() => {});
  t.finished.catch(() => {}).finally(() => html.classList.remove('revealing'));
}
/* Numbers count up to their value. */
export function countUp(el, to, show) {
  const from = Number(el.dataset.n) || 0;
  el.dataset.n = to;
  if (calm() || from === to) { el.textContent = show(to); return; }
  const start = performance.now();
  const ms = 900 * pace();
  const step = (now) => {
    if (el.dataset.n !== String(to)) return; // a newer value took over
    const t = Math.min(1, (now - start) / ms);
    el.textContent = show(t === 1 ? to : Math.round(from + (to - from) * (1 - (1 - t) ** 4)));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
export const done = (animation) => animation.finished.catch(() => {});

export function toast(text, { action, onAction, bad, ms = 3200 } = {}) {
  const el = document.createElement('div');
  el.className = bad ? 'toast bad' : 'toast';
  el.append(Object.assign(document.createElement('span'), { textContent: text }));
  const close = async () => {
    if (el.closing) return;
    el.closing = true;
    await done(move(el, [{}, { opacity: 0, transform: 'translateY(12px) scale(.95)' }], 180, OUT, { fill: 'forwards' }));
    el.remove();
  };
  if (action) {
    const b = Object.assign(document.createElement('button'), { textContent: action });
    b.onclick = () => { onAction(); close(); };
    el.append(b);
  }
  $('#toasts').append(el);
  while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
  move(el, [{ opacity: 0, transform: 'translateY(24px) scale(.9)' }, {}], 500, SPRING);
  setTimeout(close, ms);
}

export async function copy(text, label = 'Link copied', ms) {
  try {
    await navigator.clipboard.writeText(text);
  } catch { // browsers only allow the modern way on https, so plain http addresses need this one
    const box = Object.assign(document.createElement('textarea'), { value: text });
    box.style.cssText = 'position:fixed;opacity:0';
    const host = document.activeElement?.closest('dialog, [role=dialog]') || document.body;
    const back = document.activeElement;
    host.append(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    back?.focus();
    if (!ok) return toast(text, { ms: 9000 });
  }
  toast(label, { ms });
}

/* A small question box. Resolves to the typed text, true for a plain question, 'other' for the
   extra button, or null if closed. `body` is ready-made HTML. */
export function ask({ title, text = '', label, value = '', type = 'text', ok = 'Save', no = 'Cancel', other, body = '', bad, max = 200 }) {
  return new Promise((resolve) => {
    const box = document.createElement('dialog');
    box.className = 'ask';
    box.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${text && `<p>${esc(text)}</p>`}${body}
      ${label ? `<input id="ask-value" type="${type}" aria-label="${esc(label)}" placeholder="${esc(label)}" maxlength="${max}" autocomplete="${type === 'password' ? 'new-password' : 'off'}" required>` : ''}
      <div><button class="btn quiet" value="no" formnovalidate>${esc(no)}</button>${other ? `<button class="btn quiet" value="other" formnovalidate>${esc(other)}</button>` : ''}<button class="btn ${bad ? 'danger' : ''}" value="yes">${esc(ok)}</button></div></form>`;
    document.body.append(box);
    const input = $('input', box);
    if (input) input.value = value;
    // Enter should press the main button, not Cancel, which comes first
    input?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('[value=yes]', box).click(); } });
    box.addEventListener('click', (e) => { if (e.target === box) box.close('no'); });
    box.addEventListener('close', () => {
      resolve(box.returnValue === 'yes' ? (input ? input.value.trim() : true) : box.returnValue === 'other' ? 'other' : null);
      box.remove();
    });
    box.showModal();
    input?.select();
    move(box, [{ opacity: 0, transform: 'translateY(16px) scale(.94)' }, { opacity: 1, transform: 'none' }], 420, SPRING);
  });
}
