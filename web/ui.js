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
  return el.animate(frames, { duration: calm() ? 1 : duration, easing, ...options });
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

export async function copy(text, label = 'Link copied') {
  try {
    await navigator.clipboard.writeText(text);
  } catch { // browsers only allow the modern way on https, so plain http addresses need this one
    const box = Object.assign(document.createElement('textarea'), { value: text });
    box.style.cssText = 'position:fixed;opacity:0';
    const host = document.activeElement?.closest('[role=dialog]') || document.body;
    const back = document.activeElement;
    host.append(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    back?.focus();
    if (!ok) return toast(text, { ms: 9000 });
  }
  toast(label);
}
