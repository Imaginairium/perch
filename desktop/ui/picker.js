import { ask, attempt, dress, keycaps, slide, toast } from './common.js';
import { arrange, choose, step } from './list.js';
import { $, $$, calm, clock, fillIcons, icon, OUT, SPRING } from './shared/ui.js';

const SMALL = 3e6; // GIFs up to this size play by themselves
let s = await ask('state');
let tab = null, chosen = 0, list = [], places = [], open = true;
const tiles = new Map(); // id -> its element, for the ones near what you see

/* ---------- The picker ---------- */
const scroll = $('#scroll'), grid = $('#grid');
function draw() {
  if (s.items && !tab) tab = s.items.some((m) => m.fav) ? 'fav' : 'gif';
  for (const b of $$('#tabs button')) b.setAttribute('aria-pressed', b.dataset.tab === (tab || 'fav'));
  slide($('#tabs'));
  const keep = list[chosen]?.id;
  list = choose(s.items || [], s.used, { tab, search: $('#search').value });
  chosen = Math.max(0, open === 'fresh' ? 0 : list.findIndex((m) => m.id === keep));
  open = true;
  const { places: at, height } = arrange(list, scroll.clientWidth - 24);
  places = at;
  grid.style.height = `${height}px`;
  for (const [id, el] of tiles) if (!list.some((m) => m.id === id)) { el.remove(); tiles.delete(id); }
  near();
  empty();
  hint();
}
/* Only the files near what you see are on the page, so thousands are as quick as ten. */
function near() {
  const top = scroll.scrollTop - 400, bottom = scroll.scrollTop + scroll.clientHeight + 400;
  list.forEach((m, i) => {
    const p = places[i];
    let el = tiles.get(m.id);
    if (p.y + p.h < top || p.y > bottom) { if (el) { el.remove(); tiles.delete(m.id); } return; }
    if (!el) {
      el = document.createElement('div');
      el.className = 'tile';
      el.role = 'option';
      el.dataset.id = m.id;
      el.innerHTML = `<img alt="" draggable="false"><button class="fav" tabindex="-1">${icon('heart')}</button><span class="tag"></span>`;
      const img = $('img', el);
      img.onload = () => el.classList.add('in');
      img.onerror = () => { if (img.dataset.moving) still(el); };
      img.src = `${s.base}/-/thumb/${m.id}.webp`;
      tiles.set(m.id, el);
      grid.append(el);
    }
    Object.assign(el.style, { width: `${p.w}px`, height: `${p.h}px`, translate: `${p.x}px ${p.y}px` });
    el.style.setProperty('--tint', m.color || '#888');
    el.ariaLabel = m.name;
    el.title = m.name;
    el.ariaSelected = i === chosen;
    el.classList.toggle('faved', m.fav);
    $('.fav', el).title = m.fav ? 'Take out of favorites' : 'Add to favorites';
    $('.fav', el).ariaLabel = $('.fav', el).title;
    const tag = m.locked ? icon('lock') : m.kind === 'video' ? clock(m.duration || 0) : '';
    if ($('.tag', el).innerHTML !== tag) $('.tag', el).innerHTML = tag;
  });
  move();
}
/* Which GIFs move right now: the one you're on, and the small ones in view. */
let hovered = null;
function move() {
  const top = scroll.scrollTop, bottom = top + scroll.clientHeight;
  list.forEach((m, i) => {
    const el = tiles.get(m.id);
    if (!el || m.kind !== 'gif') return;
    const seen = places[i].y < bottom && places[i].y + places[i].h > top;
    const { play } = s.settings;
    const on = !document.hidden && (hovered === m.id || i === chosen || (seen && !calm() && (play === 'all' || (play === 'auto' && m.size <= SMALL))));
    const img = $('img', el);
    if (on && !img.dataset.moving) { img.dataset.moving = 1; img.src = `${s.base}/${m.id}.${m.ext}`; }
    else if (!on && img.dataset.moving) still(el);
  });
}
function still(el) {
  const img = $('img', el);
  delete img.dataset.moving;
  img.src = `${s.base}/-/thumb/${el.dataset.id}.webp`;
}
function select(i, show = true) {
  if (i < 0 || i === chosen) return;
  const old = tiles.get(list[chosen]?.id);
  if (old) old.ariaSelected = false;
  chosen = i;
  const p = places[i];
  if (show) {
    const top = scroll.scrollTop, room = scroll.clientHeight - 24;
    if (p.y < top) scroll.scrollTop = p.y - 4;
    else if (p.y + p.h > top + room) scroll.scrollTop = p.y + p.h - room + 4;
  }
  near();
}
function empty() {
  const el = $('#empty');
  el.hidden = list.length > 0;
  if (list.length) return;
  const gifs = (s.items || []).filter((m) => m.kind === 'gif').length;
  const [title, text, button] = !s.items ? (s.online === false ? ['Can’t reach your Perch', 'Trying again by itself.'] : ['Getting your files…', ''])
    : $('#search').value ? ['Nothing with that name', 'Right-click a file to give it a name you’ll remember.']
    : tab === 'fav' ? ['No favorites yet', s.settings.autoFav ? 'GIFs you upload from now on show up here by themselves.' : 'Press the heart on a GIF to keep it here.', gifs ? `Add all ${gifs} GIF${gifs > 1 ? 's' : ''} you have` : '']
    : ['Nothing here yet', 'Upload a GIF with ShareX and it shows up here.'];
  el.innerHTML = `<h2>${title}</h2><p>${text}</p>${button ? `<button class="btn quiet" id="fav-all">${button}</button>` : ''}`;
}
function hint() {
  $('#hint').innerHTML = s.online === false && s.items ? '<span class="off">Offline. Trying again by itself.</span>'
    : `<span><kbd>Enter</kbd> paste</span><span><kbd>Shift</kbd><kbd>Enter</kbd> copy</span><span class="end">${s.shortcutWorks ? keycaps(s.settings.shortcut) : 'Shortcut taken. Pick one in Features.'}</span>`;
}
async function pick(m, paste = true) {
  if (!m) return;
  const el = tiles.get(m.id);
  if (!calm()) el?.animate([{ scale: 1 }, { scale: 0.95 }, { scale: 1 }], { duration: 220, easing: OUT });
  if (await attempt('pick', { id: m.id, paste }) === 'copied') toast('Link copied');
}
async function favorite(m) {
  const on = !m.fav;
  if (!calm()) $('.fav svg', tiles.get(m.id))?.animate([{ scale: 0.6 }, { scale: 1 }], { duration: 500, easing: SPRING });
  await attempt('edit', { id: m.id, fav: on });
}

const byEl = (e) => { const id = e.target.closest?.('.tile')?.dataset.id; return id && list.find((m) => m.id === id); };
grid.addEventListener('click', (e) => {
  const m = byEl(e);
  if (!m) return;
  if (e.target.closest('.fav')) favorite(m); else pick(m, !e.shiftKey);
});
grid.addEventListener('pointerover', (e) => { hovered = byEl(e)?.id || null; move(); });
grid.addEventListener('pointerleave', () => { hovered = null; move(); });
let queued;
scroll.addEventListener('scroll', () => { closeMenu(); queued ??= requestAnimationFrame(() => { queued = null; near(); }); }, { passive: true });
new ResizeObserver(() => draw()).observe(scroll);
$('#search').addEventListener('input', () => { scroll.scrollTop = 0; open = 'fresh'; draw(); });
$('#tabs').addEventListener('click', (e) => {
  const to = e.target.closest('button')?.dataset.tab;
  if (!to || to === tab) return;
  tab = to;
  scroll.scrollTop = 0;
  open = 'fresh';
  draw();
  $('#search').focus();
  if (!calm()) grid.animate([{ opacity: 0, translate: '0 10px' }, { opacity: 1, translate: '0 0' }], { duration: 260, easing: OUT });
});
$('#empty').addEventListener('click', async (e) => {
  const b = e.target.closest('#fav-all');
  if (!b) return;
  b.disabled = true;
  b.textContent = 'Adding…';
  await attempt('favAll');
});
$('#to-settings').addEventListener('click', () => attempt('home', 'features'));

/* ---------- Right-click ---------- */
const menu = $('#menu');
function closeMenu() { menu.hidden = true; }
grid.addEventListener('contextmenu', (e) => {
  const m = byEl(e);
  if (!m) return;
  e.preventDefault();
  select(list.indexOf(m), false);
  const row = (what, picture, text) => `<button role="menuitem" data-do="${what}">${icon(picture)}${text}</button>`;
  menu.innerHTML = row('paste', 'check', 'Paste') + row('copy', 'copy', 'Copy link') + row('fav', 'heart', m.fav ? 'Take out of favorites' : 'Add to favorites') + row('name', 'pencil', 'Rename') + (s.settings.discord ? row('channel', 'chat', 'Send to your Discord channel') : '') + row('show', 'open', 'Open in the browser');
  menu.dataset.id = m.id;
  menu.hidden = false;
  menu.style.left = `${Math.min(e.clientX, innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.min(e.clientY, innerHeight - menu.offsetHeight - 8)}px`;
  $('button', menu).focus();
  if (!calm()) menu.animate([{ opacity: 0, scale: 0.94 }, { opacity: 1, scale: 1 }], { duration: 160, easing: OUT });
});
menu.addEventListener('click', (e) => {
  const what = e.target.closest('button')?.dataset.do;
  const m = list.find((x) => x.id === menu.dataset.id);
  closeMenu();
  $('#search').focus();
  if (!m || !what) return;
  ({ paste: () => pick(m), copy: () => pick(m, false), fav: () => favorite(m), name: () => rename(m), show: () => attempt('show', m.id), channel: () => ask('toChannel', m.id).then(() => toast('Sent to Discord'), (err) => toast(err.message)) })[what]();
});
addEventListener('pointerdown', (e) => { if (!menu.contains(e.target)) closeMenu(); });
function rename(m) {
  const el = tiles.get(m.id);
  if (!el) return;
  const input = document.createElement('input');
  input.className = 'rename';
  input.value = m.name;
  input.maxLength = 200;
  input.ariaLabel = 'New name';
  el.append(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    input.remove();
    if (save && name && name !== m.name) attempt('edit', { id: m.id, name });
    $('#search').focus();
  };
  input.onclick = (e) => e.stopPropagation();
  input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
  input.onblur = () => finish(true);
}

/* ---------- Keys ---------- */
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!menu.hidden) { closeMenu(); $('#search').focus(); }
    else if ($('#search').value) { $('#search').value = ''; draw(); }
    else ask('hide');
    e.preventDefault();
    return;
  }
  if (!menu.hidden) {
    const all = $$('button', menu), at = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { all.at((at + (e.key === 'ArrowDown' ? 1 : -1)) % all.length).focus(); e.preventDefault(); }
    return;
  }
  const typing = document.activeElement === $('#search');
  if (/^Arrow/.test(e.key) && !(typing && $('#search').value && /Left|Right/.test(e.key))) { select(step(places, chosen, e.key)); e.preventDefault(); }
  else if (e.key === 'Enter' && (typing || document.activeElement === document.body)) { pick(list[chosen], !e.shiftKey); e.preventDefault(); }
  else if (!typing && e.key.length === 1 && !e.ctrlKey && !e.altKey) $('#search').focus();
});

/* ---------- Staying in step with the app ---------- */
window.perch.on('state', (next) => { s = next; dress(s.look); draw(); });
window.perch.on('open', () => {
  $('#search').value = '';
  open = 'fresh';
  scroll.scrollTop = 0;
  draw();
  $('#search').focus();
  if (!calm()) $('#pick').animate([{ opacity: 0.4, translate: '0 14px' }, { opacity: 1, translate: '0 0' }], { duration: 240, easing: OUT });
});
window.perch.on('hidden', () => { closeMenu(); move(); });
document.addEventListener('visibilitychange', move);
fillIcons();
dress(s.look);
draw();
$('#search').focus();
