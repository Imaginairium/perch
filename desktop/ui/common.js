/* What both windows share. */
import { $, esc } from './shared/ui.js';
import { look } from './shared/themes.js';

export const ask = async (what, value) => {
  const { ok, error } = await window.perch.ask(what, value);
  if (error) throw new Error(error);
  return ok;
};
export const attempt = (what, value) => ask(what, value).catch((err) => toast(err.message));
let toasting;
export function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.className = 'on';
  clearTimeout(toasting);
  toasting = setTimeout(() => { el.className = ''; }, 2400);
}
export function slide(group) { // the pill behind the chosen button
  const on = $('[aria-pressed=true]', group), pill = $('.pill', group);
  if (on) Object.assign(pill.style, { transform: `translate(${on.offsetLeft}px,${on.offsetTop}px)`, width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px` });
}
export const keycaps = (shortcut) => shortcut.split('+').map((k) => `<kbd>${esc(k === 'Super' ? 'Win' : k)}</kbd>`).join('');
/* Wears the theme you chose for your Perch. */
export function dress(mine) {
  if (!mine) return;
  const html = document.documentElement;
  const { mode, vars } = look(mine);
  Object.assign(html.dataset, { theme: mode, corners: mine.corners, motion: mine.motion });
  for (const v of ['--bg', '--panel', '--ink', '--fill', '--soft']) html.style.removeProperty(v);
  for (const [k, v] of Object.entries(vars)) html.style.setProperty(k, v);
}
