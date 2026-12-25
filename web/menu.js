/* The right-click menu. Items are { icon, label, run, danger, on } and null for a divider. */
import { calm, done, esc, icon, move, OUT, SPRING } from './ui.js';

let current = null;
export function closeMenu(refocus = true) {
  if (!current) return;
  const { el, back } = current;
  current = null;
  el.classList.remove('menu');
  el.classList.add('menu-out');
  if (refocus) back?.focus({ preventScroll: true });
  done(move(el, [{ opacity: 1 }, { opacity: 0, transform: 'scale(.96)' }], 120, OUT, { fill: 'forwards' })).then(() => el.remove());
}

export function openMenu(x, y, items) {
  closeMenu(false);
  const el = document.createElement('div');
  el.className = 'menu';
  el.setAttribute('role', 'menu');
  const list = items.filter((item, i, all) => item || (i && all[i - 1])).filter((item, i, all) => item || i < all.length - 1);
  el.innerHTML = list.map((item, i) => (item
    ? `<button role="${item.on === undefined ? 'menuitem' : 'menuitemcheckbox'}" ${item.on === undefined ? '' : `aria-checked="${item.on}"`} data-i="${i}" class="${item.danger ? 'danger' : ''}">${icon(item.icon)}<span>${esc(item.label)}</span>${item.on ? icon('check') : ''}</button>`
    : '<hr>')).join('');
  document.body.append(el);
  const { offsetWidth: w, offsetHeight: h } = el;
  const left = x + w > innerWidth - 8 ? Math.max(8, x - w) : x;
  const top = Math.max(8, Math.min(y, innerHeight - h - 8));
  Object.assign(el.style, { left: `${left}px`, top: `${top}px`, transformOrigin: `${x - left}px ${y - top}px` });
  const back = document.activeElement;
  current = { el, back };
  move(el, [{ opacity: 0, transform: 'scale(.8)' }, { opacity: 1, transform: 'none' }], 380, SPRING);
  const buttons = [...el.querySelectorAll('button')];
  if (!calm()) buttons.forEach((b, i) => move(b, [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], 260, OUT, { delay: i * 14, fill: 'backwards' }));
  buttons[0].focus({ preventScroll: true });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    closeMenu();
    list[b.dataset.i].run();
  });
  el.addEventListener('pointermove', (e) => e.target.closest('button')?.focus({ preventScroll: true }));
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

addEventListener('keydown', (e) => {
  if (!current) return;
  const buttons = [...current.el.querySelectorAll('button')];
  const at = buttons.indexOf(document.activeElement);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[e.key];
  if (to !== undefined) buttons[(to + buttons.length) % buttons.length].focus();
  else if (e.key === 'Escape' || e.key === 'Tab') closeMenu();
  else if (e.key === 'Enter' || e.key === ' ') return; // the focused button handles these itself
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
addEventListener('pointerdown', (e) => {
  if (!current || current.el.contains(e.target)) return;
  closeMenu(false);
  if (!e.button) { // the click that closes the menu shouldn't also open what's under it
    const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
    addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', eat, true), 400);
  }
}, true);
addEventListener('scroll', () => closeMenu(false), { passive: true });
addEventListener('blur', () => closeMenu(false));
addEventListener('resize', () => closeMenu(false));
