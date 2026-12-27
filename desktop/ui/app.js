import { arrange, choose, shortcutFrom, step } from './list.js';
import { $, $$, calm, clock, esc, fillIcons, icon, OUT, SPRING } from './shared/ui.js';
import { GITHUB } from './shared/credits.js';
import { look } from './shared/themes.js';

const SMALL = 3e6; // GIFs up to this size play by themselves
const html = document.documentElement;
const ask = async (what, value) => {
  const { ok, error } = await window.perch.ask(what, value);
  if (error) throw new Error(error);
  return ok;
};
const attempt = (what, value) => ask(what, value).catch((err) => toast(err.message));

let s = await ask('state');
let page = null, tab = null, chosen = 0, list = [], places = [], open = true;
const tiles = new Map(); // id -> its element, for the ones near what you see

/* ---------- Small things ---------- */
let toasting;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.className = 'on';
  clearTimeout(toasting);
  toasting = setTimeout(() => { el.className = ''; }, 2400);
}
function slide(group) { // the pill behind the chosen button
  const on = $('[aria-pressed=true]', group), pill = $('.pill', group);
  if (on) Object.assign(pill.style, { transform: `translate(${on.offsetLeft}px,${on.offsetTop}px)`, width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px` });
}
const keycaps = (shortcut) => shortcut.split('+').map((k) => `<kbd>${esc(k === 'Super' ? 'Win' : k)}</kbd>`).join('');

function dress() {
  const mine = s.look;
  if (!mine) return;
  const { mode, vars } = look(mine);
  html.dataset.theme = mode;
  html.dataset.corners = mine.corners;
  html.dataset.motion = mine.motion;
  for (const v of ['--bg', '--panel', '--ink', '--fill', '--soft']) html.style.removeProperty(v);
  for (const [k, v] of Object.entries(vars)) html.style.setProperty(k, v);
}

/* ---------- Pages ---------- */
function go(to) {
  if (page === to) return;
  if (page === 'settings') stopRecording();
  page = to;
  closeMenu();
  for (const el of $$('section')) el.hidden = el.id !== to;
  ask('pin', to !== 'pick'); // so you can fetch your password from another window
  if (to === 'settings') fillSettings();
  if (to === 'gate') { $('#sign-in').address.value ||= s.base || ''; $('#sign-in').address.focus(); }
  if (to === 'pick') { slide($('#tabs')); draw(); $('#search').focus(); }
}

/* ---------- The picker ---------- */
const scroll = $('#scroll'), grid = $('#grid');
function draw() {
  if (page !== 'pick') return;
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
    : `<span><kbd>Enter</kbd> paste</span><span><kbd>Shift</kbd><kbd>Enter</kbd> copy</span><span class="end">${s.shortcutWorks ? keycaps(s.settings.shortcut) : 'Shortcut taken. Pick one in Settings.'}</span>`;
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
$('#to-settings').addEventListener('click', () => go('settings'));

/* ---------- Right-click ---------- */
const menu = $('#menu');
function closeMenu() { menu.hidden = true; }
grid.addEventListener('contextmenu', (e) => {
  const m = byEl(e);
  if (!m) return;
  e.preventDefault();
  select(list.indexOf(m), false);
  const row = (what, picture, text) => `<button role="menuitem" data-do="${what}">${icon(picture)}${text}</button>`;
  menu.innerHTML = row('paste', 'chat', 'Paste') + row('copy', 'copy', 'Copy link') + row('fav', 'heart', m.fav ? 'Take out of favorites' : 'Add to favorites') + row('name', 'pencil', 'Rename') + row('show', 'open', 'Open in the browser');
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
  ({ paste: () => pick(m), copy: () => pick(m, false), fav: () => favorite(m), name: () => rename(m), show: () => attempt('show', m.id) })[what]();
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
  if (recording) return;
  if (e.key === 'Escape') {
    if (!menu.hidden) { closeMenu(); $('#search').focus(); }
    else if (page === 'settings') go('pick');
    else if ($('#search').value && page === 'pick') { $('#search').value = ''; draw(); }
    else ask('hide');
    e.preventDefault();
    return;
  }
  if (page !== 'pick') return;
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

/* ---------- Settings: nothing changes until you press Save ---------- */
let draft = {}, recording = false;
const form = $('#form');
const seg = (name, options) => `<div class="chips" data-name="${name}" role="group"><i class="pill"></i>${options.map(([v, t]) => `<button type="button" data-value="${v}">${t}</button>`).join('')}</div>`;
const row = (title, text, control) => `<div class="row"><div><b>${title}</b><p>${text}</p></div>${control}</div>`;
const toggle = (name) => `<button type="button" class="switch" role="switch" data-name="${name}"><i></i></button>`;
function fillSettings() {
  draft = { ...s.settings };
  $('#wrong').textContent = '';
  form.innerHTML = row('Shortcut', 'Opens your GIFs from any program. Click, then press the keys.', '<button type="button" id="keys"></button>')
    + row('Favorite new GIFs', 'GIFs you upload with ShareX become favorites by themselves.', toggle('autoFav'))
    + row('What to paste', 'Just the GIF, or the link with the embed you designed.', seg('paste', [['file', 'GIF'], ['page', 'Embed']]))
    + row('Moving GIFs', 'Automatic plays the small ones. Any GIF plays when you point at it.', seg('play', [['auto', 'Automatic'], ['hover', 'Pointed at'], ['all', 'All']]))
    + row('Start with Windows', 'So the shortcut always works.', toggle('startup'))
    + `<div class="row"><div><b>Your Perch</b><p>${esc(s.base || '')}</p></div><button type="button" class="btn quiet" id="sign-out">Sign out</button></div>`
    + `<div class="row"><div><b>Version ${esc(s.version)}</b><p id="update"></p></div><button type="button" class="btn quiet" id="updater"></button></div>`
    + `<button type="button" id="github">${GITHUB}Perch on GitHub</button>`;
  paintSettings();
}
function paintSettings() {
  for (const el of $$('.chips', form)) {
    for (const b of $$('button', el)) b.setAttribute('aria-pressed', b.dataset.value === draft[el.dataset.name]);
    slide(el);
  }
  for (const el of $$('.switch', form)) { el.ariaChecked = draft[el.dataset.name]; el.ariaLabel = $('b', el.parentElement).textContent; }
  $('#keys').innerHTML = recording ? 'Press the keys…' : keycaps(draft.shortcut);
  $('#keys').classList.toggle('on', recording);
  $('#save').disabled = Object.keys(draft).every((k) => draft[k] === s.settings[k]);
  const { state, version } = s.update;
  $('#update').textContent = { checking: 'Looking for updates…', loading: `Downloading ${version}…`, ready: `${version} is ready. It installs by itself while you’re away.`, newest: 'You have the newest version.', failed: 'Couldn’t look for updates. Trying again later.', off: 'Running from source.', idle: 'Updates install by themselves.' }[state];
  $('#updater').hidden = !['ready', 'newest', 'failed', 'idle'].includes(state);
  $('#updater').textContent = state === 'ready' ? 'Restart now' : 'Check';
}
function stopRecording() {
  if (!recording) return;
  recording = false;
  ask('recording', false);
  paintSettings();
}
form.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id !== 'keys') stopRecording();
  if (b.id === 'keys') { if (recording) return stopRecording(); recording = true; ask('recording', true); $('#wrong').textContent = ''; }
  else if (b.id === 'sign-out') { await attempt('signOut'); return; }
  else if (b.id === 'updater') { ask(s.update.state === 'ready' ? 'install' : 'check'); return; }
  else if (b.id === 'github') { ask('github'); return; }
  else if (b.classList.contains('switch')) draft[b.dataset.name] = !draft[b.dataset.name];
  else draft[b.parentElement.dataset.name] = b.dataset.value;
  paintSettings();
});
addEventListener('keydown', (e) => {
  if (!recording) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.key === 'Escape') return stopRecording();
  const keys = shortcutFrom(e);
  if (keys) { draft.shortcut = keys; stopRecording(); }
}, true);
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await ask('save', draft); s.settings = { ...draft }; toast('Saved'); $('#wrong').textContent = ''; }
  catch (err) { $('#wrong').textContent = err.message; }
  paintSettings();
});
$('#back').addEventListener('click', () => go('pick'));

/* ---------- Signing in ---------- */
$('#close').addEventListener('click', () => ask('hide'));
$('#sign-in').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { address, password } = e.target;
  const b = $('button', e.target);
  b.disabled = true;
  b.textContent = 'Signing in…';
  $('#denied').textContent = '';
  try {
    await ask('signIn', { address: address.value, password: password.value });
    password.value = '';
  } catch (err) {
    $('#denied').textContent = err.message;
    password.select();
  }
  b.disabled = false;
  b.textContent = 'Sign in';
});

/* ---------- Staying in step with the app ---------- */
const NOTE = $('#note').textContent;
function update(next) {
  s = next;
  dress();
  $('#note').textContent = s.note || NOTE;
  if (!s.signedIn) { tab = null; list = []; tiles.forEach((el) => el.remove()); tiles.clear(); go('gate'); }
  else if (!page || page === 'gate') go('pick');
  else if (page === 'pick') draw();
  else paintSettings();
}
window.perch.on('state', update);
window.perch.on('open', (to) => {
  if (s.signedIn) go(to);
  if (page !== 'pick') return;
  $('#search').value = '';
  open = 'fresh';
  scroll.scrollTop = 0;
  draw();
  $('#search').focus();
  if (!calm()) $('#pick').animate([{ opacity: 0.4, translate: '0 14px' }, { opacity: 1, translate: '0 0' }], { duration: 240, easing: OUT });
});
window.perch.on('hidden', () => { closeMenu(); stopRecording(); if (page === 'settings') go('pick'); move(); });
document.addEventListener('visibilitychange', move);
fillIcons();
update(s);
