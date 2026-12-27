import * as api from './api.js';
import { createGrid } from './grid.js';
import { closeMenu, openMenu } from './menu.js';
import { embeds, forPasting } from './rules.js';
import { createLinks } from './links.js';
import { createPhotos } from './photos.js';
import { createSettings, slidePill } from './settings.js';
import { look } from './themes.js';
import { GITHUB, REPO } from './credits.js';
import { $, $$, ask, calm, copy, countUp, done, esc, fillIcons, GLIDE, icon, move, OUT, size, SPRING, toast } from './ui.js';
import { createViewer } from './viewer.js';

const html = document.documentElement;
const safe = new URLSearchParams(location.search).has('safe'); // skips custom CSS, in case it breaks the page
let settings = {};
let defaults = {};
let base = location.origin;
let all = new Map();
let page = '';
let filter = 'all';
let query = '';

/* ---------- Look ---------- */
const customCss = document.head.appendChild(document.createElement('style'));
function paintLook(s) {
  const { mode, vars } = look(s);
  html.dataset.theme = mode;
  html.dataset.motion = s.motion;
  html.dataset.corners = s.corners;
  for (const name of ['--bg', '--panel', '--ink', '--fill', '--soft', '--accent', '--on-accent', '--font']) {
    if (vars[name]) html.style.setProperty(name, vars[name]); else html.style.removeProperty(name);
  }
  document.title = s.siteName;
  $('#brand').textContent = s.siteName;
}
function paintLayout(s) {
  html.dataset.nav = s.nav;
  html.dataset.view = s.view;
  if (!safe && customCss.textContent !== s.customCss) customCss.textContent = s.customCss;
  const wall = all.get(s.backdrop);
  const back = $('#backdrop');
  back.hidden = !wall;
  html.classList.toggle('has-wall', Boolean(wall));
  if (wall) {
    const url = `url("${new URL(api.file(wall), location.href)}")`;
    if (back.style.backgroundImage !== url) back.style.backgroundImage = url;
    back.style.setProperty('--dim', `${s.backdropDim}%`);
  }
  const byDay = s.groupDays && (s.sort === 'new' || s.sort === 'old');
  const shared = { density: s.density, gap: s.gap, names: s.names, hoverPlay: s.hoverPlay };
  grid.options({ ...shared, view: s.view, groupDays: byDay });
  const pictures = s.view === 'table' ? 'rows' : s.view;
  recent.options({ ...shared, view: pictures, groupDays: false });
  photos.grid.options({ ...shared, view: pictures });
  $$('#views button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === s.view));
  $('#sort').value = s.sort;
  slidePill($('#views'));
  requestAnimationFrame(() => slidePill($('#links')));
}

/* ---------- Files ---------- */
let active; // the grid the open file came from
const open = (from) => (id) => {
  if (settings.onClick === 'copy') return copyPicked([id]);
  active = from();
  viewer.open(id);
};
const grid = createGrid($('#grid'), { onOpen: open(() => grid), onSelect: showSelection, onMenu: fileMenu(() => grid), onCopy: (id) => copyMany([id]) });
const recent = createGrid($('#recent'), { onOpen: open(() => recent), onMenu: fileMenu(() => recent), onCopy: (id) => copyMany([id]) });
const top = createGrid($('#top'), { onOpen: open(() => top), onMenu: fileMenu(() => top) });
top.options({ view: 'table', groupDays: false });
active = grid;

const links = (m) => {
  const link = `${settings.publicUrl || base}/${m.id}`;
  const file = `${link}.${m.ext}`;
  // a file set to show its embed needs the page link, whatever the general setting says
  const share = settings.linkTo === 'file' && m.embed !== true && !m.locked ? file : link;
  return { page: link, file, share, paste: forPasting(m, share, settings) };
};
const viewer = createViewer($('#viewer'), {
  grid: () => active, links,
  onEdit: (id, patch) => (photos.has(id) ? photos.fav([id], patch.fav) : edit(id, patch)),
  onDelete: (ids) => (photos.has(ids[0]) ? photos.remove(ids) : remove(ids)),
  onCopy: (ids) => (photos.has(ids[0]) ? photos.share(ids) : copyMany(ids)),
  onMenu: (m, x, y) => openMenu(x, y, m.photo ? photos.menu([m.id], true) : itemsFor(all.get(m.id), true)),
});
const photos = createPhotos($('#page-photos'), {
  onOpen: (from, id) => { active = from; viewer.open(id); },
  onChanged: (list) => {
    if (!list.length) return;
    showPhotos();
    if (page !== 'photos') update();
    for (const p of list) if (!p.deleted) viewer.changed(p);
    viewer.gone(list.filter((p) => p.deleted).map((p) => p.id));
  },
});
/* The page only takes up room in the menu once a phone uses it. */
function showPhotos() {
  const a = $('#links [data-page=photos]');
  if (!a.hidden) return;
  a.hidden = false;
  slidePill($('#links'));
}

/* ---------- Right-click menu ---------- */
function fileMenu(from) {
  return (ids, x, y) => openMenu(x, y, ids.length > 1 ? itemsForMany(ids) : photos.has(ids[0]) ? photos.menu(ids, from() !== grid, from()) : itemsFor(all.get(ids[0]), false, from));
}
function itemsFor(m, inViewer, from = () => active) {
  const full = embeds(m, settings);
  const link = links(m);
  const canCopyImage = m.kind === 'image' && window.isSecureContext && navigator.clipboard?.write && window.ClipboardItem;
  return [
    !inViewer && { icon: 'files', label: 'Open', run: () => { active = from(); viewer.open(m.id); } },
    !api.demo && { icon: 'open', label: 'Open its page in a new tab', run: () => window.open(`/${m.id}`, '_blank', 'noopener') },
    null,
    { icon: 'link', label: 'Copy link', run: () => copyMany([m.id]) },
    { icon: 'copy', label: 'Copy link to the file itself', run: () => copy(link.file) },
    { icon: 'code', label: 'Copy as Markdown', run: () => copy(`${m.kind === 'video' ? '' : '!'}[${m.name.replace(/[[\]]/g, '')}](${link.file})`, 'Markdown copied') },
    canCopyImage && { icon: 'files', label: 'Copy image', run: () => copyImage(m) },
    navigator.share && { icon: 'share', label: 'Share…', run: () => navigator.share({ title: m.name, url: link.share }).catch(() => {}) },
    null,
    { icon: 'down', label: 'Download', run: () => download([m]) },
    { icon: 'pencil', label: 'Rename…', run: () => rename(m) },
    { icon: 'heart', label: m.fav ? 'Remove from favorites' : 'Add to favorites', run: () => edit(m.id, { fav: !m.fav }) },
    null,
    { icon: 'chat', label: 'Show embed in Discord', on: full, run: () => setEmbed([m], !full) },
    { icon: 'lock', label: m.locked ? 'Change password…' : 'Lock with a password…', run: () => lock([m]) },
    m.locked && { icon: 'lock', label: 'Remove lock', run: () => unlock([m]) },
    m.kind === 'image' && (settings.backdrop === m.id
      ? { icon: 'wall', label: 'Remove as background', run: () => change({ backdrop: '' }) }
      : { icon: 'wall', label: 'Use as background', run: () => change({ backdrop: m.id }) }),
    split && { icon: 'files', label: m.source === 'phone' ? 'Move to PC uploads' : 'Move to iPhone uploads', run: () => edit(m.id, { source: m.source === 'phone' ? 'pc' : 'phone' }) },
    !inViewer && from() === grid && { icon: 'check', label: 'Select', run: () => grid.select(m.id) },
    null,
    { icon: 'trash', label: 'Delete', danger: true, run: () => (inViewer ? viewer.remove(m.id) : remove([m.id])) },
  ].filter((item) => item !== false && item !== undefined);
}
function itemsForMany(ids) {
  const [files, backedUp] = sorted(ids);
  if (backedUp.length) {
    const loved = files.every((id) => all.get(id).fav) && backedUp.every((id) => photos.get(id).fav);
    return [
      { icon: 'link', label: `Copy ${ids.length} links`, run: () => copyPicked(ids) },
      { icon: 'down', label: `Download ${ids.length} files`, run: async () => { await download(files.map((id) => all.get(id))); photos.save(backedUp); } },
      { icon: 'heart', label: loved ? 'Remove from favorites' : 'Add to favorites', run: () => { files.forEach((id) => edit(id, { fav: !loved })); photos.fav(backedUp, !loved); } },
      null,
      { icon: 'x', label: 'Clear selection', run: () => grid.clearSelection() },
      { icon: 'trash', label: `Delete ${ids.length} files`, danger: true, run: () => removePicked(ids) },
    ];
  }
  const list = ids.map((id) => all.get(id));
  const faved = list.every((m) => m.fav);
  const full = list.every((m) => embeds(m, settings));
  return [
    { icon: 'link', label: `Copy ${ids.length} links`, run: () => copyMany(ids) },
    { icon: 'down', label: `Download ${ids.length} files`, run: () => download(list) },
    null,
    { icon: 'heart', label: faved ? 'Remove from favorites' : 'Add to favorites', run: () => list.forEach((m) => edit(m.id, { fav: !faved })) },
    { icon: 'chat', label: 'Show embeds in Discord', on: full, run: () => setEmbed(list, !full) },
    { icon: 'lock', label: 'Lock with a password…', run: () => lock(list) },
    list.some((m) => m.locked) && { icon: 'lock', label: 'Remove locks', run: () => unlock(list.filter((m) => m.locked)) },
    null,
    { icon: 'x', label: 'Clear selection', run: () => grid.clearSelection() },
    { icon: 'trash', label: `Delete ${ids.length} files`, danger: true, run: () => remove(ids) },
  ].filter((item) => item !== false);
}
$('#page-files').addEventListener('contextmenu', (e) => {
  if (e.target.closest('input, select, button')) return;
  e.preventDefault();
  openMenu(e.clientX, e.clientY, [
    { icon: 'plus', label: 'Upload files', run: () => $('#files-input').click() },
    { icon: 'check', label: 'Select all', run: () => grid.selectAll() },
    null,
    ...VIEWS.map(([v, label]) => ({ icon: v, label: `Show as ${label.toLowerCase()}`, on: settings.view === v, run: () => change({ view: v }) })),
    null,
    { icon: 'trash', label: 'Open the trash', run: () => { panel.show('storage'); location.hash = 'setup'; } },
    { icon: 'sliders', label: 'Layout settings', run: () => { panel.show('layout'); location.hash = 'setup'; } },
  ]);
});

/* A selection can hold both files and photos from the phone's library. */
const sorted = (ids) => [ids.filter((id) => !photos.has(id)), ids.filter(photos.has)];
function copyPicked(ids) {
  const [files, backedUp] = sorted(ids);
  return backedUp.length ? photos.share(backedUp, files.map((id) => links(all.get(id)).paste)) : copyMany(files);
}
function removePicked(ids) {
  const [files, backedUp] = sorted(ids);
  if (files.length) remove(files);
  if (backedUp.length) photos.remove(backedUp);
}
function copyMany(ids) {
  const list = ids.map((id) => all.get(id)).filter(Boolean);
  const text = list.length === 1 ? 'Link copied' : `${list.length} links copied`;
  const busy = list.filter((m) => typeof m.preparing === 'number' && !m.locked); // Discord remembers what it sees first
  const wait = busy.length && `${text}. ${busy.length === 1 ? 'The' : 'Some'} Discord ${busy.length === 1 ? 'copy is' : 'copies are'} still being made${busy.length === 1 && busy[0].preparing ? ` (${busy[0].preparing}%)` : ''}, so wait a little before you send ${list.length === 1 ? 'it' : 'them'}.`;
  return copy(list.map((m) => links(m).paste).join('\n'), wait || text, wait ? 6500 : undefined);
}
async function copyImage(m) {
  const png = async () => {
    const bitmap = await createImageBitmap(await (await fetch(api.file(m))).blob());
    const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    return new Promise((ok) => { canvas.toBlob(ok, 'image/png'); });
  };
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]);
    toast('Image copied');
  } catch { toast("This browser wouldn't copy the image", { bad: true }); }
}
async function download(list) {
  if (api.demo) return toast('The real site downloads the file here');
  for (const m of list) {
    const a = Object.assign(document.createElement('a'), { href: api.file(m), download: `${m.name}.${m.ext}` });
    document.body.append(a);
    a.click();
    a.remove();
    if (list.length > 1) await new Promise((r) => { setTimeout(r, 350); }); // browsers drop downloads that start together
  }
}
async function rename(m) {
  const name = await ask({ title: 'Rename', label: 'Name', value: m.name });
  if (name && name !== m.name) edit(m.id, { name });
}
async function setEmbed(list, on) {
  await Promise.all(list.map((m) => edit(m.id, { embed: on === embeds({ ...m, embed: null }, settings) ? null : on })));
  toast(on ? 'Discord will show the embed' : 'Discord will show just the file');
}
async function lock(list) {
  const password = await ask({
    title: list.length === 1 ? `Lock “${list[0].name}”` : `Lock ${list.length} files`, type: 'password', label: 'Password', ok: 'Lock',
    text: "People with the link need this password to see it, and Discord won't show a preview. You stay signed in, so you always see it.",
  });
  if (password) await setLock(list, password, list.length === 1 ? 'Locked' : `${list.length} files locked`);
}
const unlock = (list) => setLock(list, null, 'Lock removed');
async function setLock(list, password, message) {
  try {
    for (const m of list) changed(await api.lock(m.id, password));
    toast(message);
  } catch (err) { toast(err.message, { bad: true }); }
}

const shortLinks = createLinks($('#page-links'), { base: () => settings.publicUrl || base });

/* ---------- iPhone and PC ---------- */
/* They stay apart until you ask for everything. The choice is kept in this browser. */
const DEVICES = [['pc', 'PC'], ['phone', 'iPhone'], ['all', 'Everything']];
let device = 'pc';
try { if (DEVICES.some(([v]) => v === localStorage.device)) device = localStorage.device; } catch { /* no storage: start with the PC */ }
let split = false; // there is nothing to keep apart until a phone has sent something
function pool() {
  const files = [...all.values()];
  if (!split) return files;
  const from = page === 'favorites' ? 'all' : device; // favorites come from everywhere
  if (from === 'pc') return files.filter((m) => m.source !== 'phone');
  const mine = from === 'all' ? files : files.filter((m) => m.source === 'phone');
  const shown = new Set(mine.map((m) => m.id));
  return mine.concat(photos.list().filter((p) => !shown.has(p.shared))); // a shared photo is there once, as the copy with the link
}
const switches = $$('.devices');
for (const el of switches) {
  el.insertAdjacentHTML('beforeend', DEVICES.map(([v, t]) => `<button data-device="${v}">${t}</button>`).join(''));
  el.addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.device;
    if (!v || v === device) return;
    device = v;
    try { localStorage.device = v; } catch { /* it lasts until the page closes */ }
    grid.clearSelection();
    paintDevices();
    if (page !== 'home') scrollTo({ top: 0 });
    update();
  });
}
function paintDevices() {
  split ||= photos.size > 0 || [...all.values()].some((m) => m.source === 'phone');
  for (const el of switches) {
    el.hidden = !split || (page === 'favorites' && el.closest('.tools') !== null);
    $$('button', el).forEach((b) => b.setAttribute('aria-pressed', b.dataset.device === device));
    slidePill(el);
  }
  $('#filters [data-filter=link]').hidden = !split || (device === 'pc' && page !== 'favorites'); // there, every file has a link
}

/* ---------- Pages ---------- */
const PAGES = { home: ['page-home'], files: ['page-files', 'Files'], photos: ['page-photos'], favorites: ['page-files', 'Favorites'], links: ['page-links'], setup: ['page-setup'] };
const scrolls = {};
function go() {
  const next = PAGES[location.hash.slice(1)] ? location.hash.slice(1) : settings.startPage;
  if (next === page || $('#app').hidden) return;
  if (page === 'setup' && panel.dirty()) { // stay until they decide about unsaved changes
    history.replaceState(null, '', '#setup');
    panel.leave().then((ok) => { if (ok) location.hash = next; });
    return;
  }
  closeMenu(false);
  if (page) scrolls[page] = scrollY;
  const before = PAGES[page]?.[0];
  page = next;
  const [id, title] = PAGES[page];
  for (const section of $$('#main > section')) section.hidden = section.id !== id;
  $$('#links a').forEach((a) => (a.dataset.page === page ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  slidePill($('#links'));
  if (title) $('#title').textContent = title;
  grid.clearSelection();
  update(before === id);
  if (page === 'setup') panel.show();
  if (page === 'links') shortLinks.refresh();
  if (page === 'photos') { showPhotos(); photos.open(); }
  paintDevices();
  if (id === 'page-files') { slidePill($('#filters')); slidePill($('#views')); }
  scrollTo({ top: scrolls[page] || 0, behavior: 'instant' });
  if (before !== id) move($(`#${id}`), [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], 460);
}
addEventListener('hashchange', go);

const FILTERS = [['all', 'All'], ['image', 'Images'], ['gif', 'GIFs'], ['video', 'Videos'], ['link', 'With a link'], ['locked', 'Locked']];
const takes = (m) => filter === 'all' || (filter === 'locked' ? m.locked : filter === 'link' ? !m.photo : m.kind === filter);
const VIEWS = [['rows', 'Photo rows'], ['squares', 'Cards'], ['table', 'Table']];
const byName = new Intl.Collator(undefined, { numeric: true }).compare; // far quicker than localeCompare
const SORTS = { new: ['Newest', (a, b) => b.created - a.created], old: ['Oldest', (a, b) => a.created - b.created], big: ['Largest', (a, b) => b.size - a.size],
  name: ['Name', (a, b) => byName(a.name, b.name)], opens: ['Most opened', (a, b) => b.opens - a.opens || b.created - a.created] };
$('#filters').insertAdjacentHTML('beforeend', FILTERS.map(([v, t]) => `<button data-filter="${v}" aria-pressed="${v === filter}">${t}</button>`).join(''));
$('#views').insertAdjacentHTML('beforeend', VIEWS.map(([v, t]) => `<button data-view="${v}" aria-label="${t}" title="${t}">${icon(v)}</button>`).join(''));
$('#sort').innerHTML = Object.entries(SORTS).map(([v, [t]]) => `<option value="${v}">${t}</option>`).join('');
$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.dataset.filter === filter) return;
  filter = b.dataset.filter;
  $$('#filters button').forEach((x) => x.setAttribute('aria-pressed', x === b));
  slidePill($('#filters'));
  b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  scrollTo({ top: 0 });
  update();
});
$('#views').addEventListener('click', (e) => { const v = e.target.closest('button')?.dataset.view; if (v) change({ view: v }); });
$('#sort').addEventListener('change', (e) => { scrollTo({ top: 0 }); change({ sort: e.target.value }); });
$('#search').addEventListener('input', (e) => { query = e.target.value.trim(); update(); });
addEventListener('resize', () => { for (const id of ['#links', '#filters', '#views']) slidePill($(id)); switches.forEach(slidePill); });

function update(animate = true) {
  if (!split) paintDevices();
  const every = [...all.values()];
  const bytes = every.reduce((n, m) => n + m.size, 0);
  $('#used').textContent = `${every.length} ${every.length === 1 ? 'file' : 'files'}, ${size(bytes)}`;
  if (page === 'home') return home(every, bytes, animate);
  if (page === 'setup' || page === 'links' || page === 'photos') return;
  const q = query.toLowerCase();
  const list = pool()
    .filter((m) => (page !== 'favorites' || m.fav) && takes(m) && (!q || m.name.toLowerCase().includes(q) || m.id.toLowerCase() === q))
    .sort(SORTS[settings.sort][1]);
  grid.set(list, animate);
  const empty = $('#empty');
  const was = empty.hidden;
  empty.hidden = list.length > 0;
  if (empty.hidden) return;
  const where = !split || device === 'all' || page === 'favorites' ? '' : device === 'phone' ? ' from your iPhone' : ' from your PC';
  empty.innerHTML = !all.size && !photos.size ? firstTime
    : query ? `<h2>No match for “${esc(query)}”</h2><p>Search looks at names. Try fewer letters.</p>`
      : filter === 'locked' ? '<h2>Nothing is locked</h2><p>Right-click a file and choose “Lock with a password”.</p>'
        : page === 'favorites' ? `<h2>No favorites${where} yet</h2><p>Right-click a file and add it to your favorites.</p>`
          : `<h2>No ${{ all: 'uploads', link: 'links', image: 'images', gif: 'GIFs', video: 'videos' }[filter]}${where} yet</h2><p>They'll show up here as you upload them.</p>`;
  if (was) move(empty, [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], 500, SPRING);
}
const firstTime = `<h2>Nothing here yet</h2><p>Drop files anywhere on this page, paste a screenshot, or connect ShareX.</p><button class="btn" data-go="sharex">${icon('down')}<b>Set up ShareX</b></button>`;
$('#main').addEventListener('click', (e) => { if (e.target.closest('[data-go]')) { panel.show('sharex'); location.hash = 'setup'; } });

function home(every, bytes, animate) {
  const opens = every.reduce((n, m) => n + m.opens, 0);
  const week = every.filter((m) => m.created > Date.now() - 7 * 864e5).length;
  const whole = (n) => n.toLocaleString();
  const figures = [[every.length, whole, every.length === 1 ? 'file' : 'files'], [bytes, size, 'stored'], [opens, whole, opens === 1 ? 'open' : 'opens'], [week, whole, 'new this week']];
  const spots = $('#figures');
  const first = !spots.children.length;
  if (first) spots.innerHTML = figures.map(() => '<div><b></b><span></span></div>').join('');
  figures.forEach(([n, show, t], k) => {
    const el = spots.children[k];
    el.lastChild.textContent = t;
    countUp(el.firstChild, n, show);
    if (first) move(el, [{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], 620, SPRING, { delay: calm() ? 0 : k * 60, fill: 'backwards' });
  });
  const kinds = [['image', 'Images'], ['gif', 'GIFs'], ['video', 'Videos']].map(([k, t]) => {
    const mine = every.filter((m) => m.kind === k);
    return [t, mine.length, mine.reduce((n, m) => n + m.size, 0)];
  }).filter(([, n]) => n);
  const grow = !$('#mix').children.length;
  $('#mix').innerHTML = kinds.map(([t, n, b]) => `<div style="flex-grow:${Math.max(b / (bytes || 1), 0.12)}"><i></i><b>${t}</b><span>${n} ${n === 1 ? 'file' : 'files'}, ${size(b)}</span></div>`).join('');
  if (grow) $$('#mix i').forEach((el, k) => move(el, [{ transform: 'scaleX(0)' }, { transform: 'none' }], 900, GLIDE, { delay: calm() ? 0 : 160 + k * 90, fill: 'backwards' }));
  const shown = pool();
  recent.set([...shown].sort(SORTS.new[1]).slice(0, 12), animate);
  const best = shown.filter((m) => m.opens).sort(SORTS.opens[1]).slice(0, 5);
  $('#top-head').hidden = !best.length;
  top.set(best, animate);
  const head = $('#recent').previousElementSibling;
  head.hidden = !every.length;
  let hello = $('#hello');
  if (!every.length && !hello) {
    hello = Object.assign(document.createElement('div'), { id: 'hello', className: 'blank', innerHTML: firstTime });
    head.before(hello);
  } else if (every.length) hello?.remove();
}

/* ---------- Changes ---------- */
function add(m) {
  if (all.has(m.id)) return;
  all.set(m.id, m);
  update();
}
function changed(m) {
  if (!all.has(m.id)) return;
  all.set(m.id, m);
  if (!viewer.isOpen || page !== 'favorites') update(); // don't pull an item out from under the viewer
  viewer.changed(m);
}
function gone(ids) {
  const mine = ids.filter((id) => all.has(id));
  if (!mine.length) return;
  viewer.gone(mine);
  mine.forEach((id) => all.delete(id));
  update();
  if (mine.includes(settings.backdrop)) paintLayout(settings);
}
async function edit(id, patch) {
  const was = all.get(id);
  changed({ ...was, ...patch });
  try { await api.edit(id, patch); } catch (err) { changed(was); toast(err.message, { bad: true }); }
}
async function remove(ids) {
  const kept = ids.map((id) => all.get(id)).filter(Boolean);
  gone(ids);
  try {
    await api.remove(ids);
  } catch (err) {
    kept.forEach(add);
    return toast(err.message, { bad: true });
  }
  toast(kept.length === 1 ? 'Moved to the trash' : `Moved ${kept.length} files to the trash`, {
    action: 'Undo', ms: 8000,
    onAction: () => api.restore(ids).then(() => { kept.forEach(add); paintLayout(settings); }, (err) => toast(err.message, { bad: true })),
  });
}
function progress({ id, percent }) { // often, so only touch the one tile
  const m = all.get(id);
  if (!m) return;
  m.preparing = percent;
  for (const g of [grid, recent]) g.waiting(id, percent);
  viewer.changed(m);
}
/* Save settings from outside the Settings page. */
async function change(patch) {
  const was = settings;
  apply(patch);
  try { await api.saveSettings(patch); } catch (err) { apply(Object.fromEntries(Object.keys(patch).map((k) => [k, was[k]]))); toast(err.message, { bad: true }); }
}
function apply(patch, preview) {
  const s = { ...settings, ...patch };
  const sorted = s.sort !== settings.sort;
  if (!preview) settings = s;
  paintLook(s);
  paintLayout(s);
  if (sorted && !preview) update();
}

/* ---------- Selecting several ---------- */
const bar = $('#selection');
bar.innerHTML = `<b></b><button data-act="copy">${icon('link')}<span>Copy links</span></button><button data-act="delete">${icon('trash')}<span>Delete</span></button><button data-act="more" aria-label="More options">${icon('more')}</button><button data-act="clear" aria-label="Clear selection">${icon('x')}</button>`;
let picked = [];
function showSelection(ids) {
  picked = ids;
  if (ids.length) $('b', bar).textContent = `${ids.length} selected`;
  bar.classList.toggle('show', ids.length > 0);
  bar.inert = !ids.length;
}
bar.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  const act = b?.dataset.act;
  if (act === 'more') { const r = b.getBoundingClientRect(); return openMenu(r.left, r.top - 330, itemsForMany(picked)); }
  if (act === 'copy') copyPicked([...picked]);
  if (act === 'delete') removePicked([...picked]);
  if (act) grid.clearSelection();
});

/* ---------- Uploading ---------- */
const queue = [];
let running = 0;
function send(files) {
  if ($('#app').hidden) return;
  for (const f of files) {
    const row = document.createElement('div');
    row.className = 'toast up';
    row.innerHTML = '<span></span><em>Waiting</em><i></i>';
    $('span', row).textContent = f.name || 'Pasted image';
    $('#toasts').prepend(row);
    move(row, [{ opacity: 0, transform: 'translateY(24px) scale(.9)' }, { opacity: 1, transform: 'none' }], 500, SPRING);
    queue.push([f, row]);
  }
  while (running < 3 && queue.length) next();
}
let sent = []; // finished since the queue was last empty
async function next() {
  const job = queue.shift();
  if (!job) return;
  running++;
  const [f, row] = job;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => n.toString(16).padStart(2, '0')).join('');
  const name = f.name || 'Pasted image.png';
  for (let tries = 0; ; tries++) {
    try {
      const m = await api.upload(f, name, (p) => {
        $('i', row).style.transform = `scaleX(${p})`;
        $('em', row).textContent = p < 1 ? `${Math.round(p * 100)}%` : 'Finishing';
      }, id);
      add(m);
      sent.push(m.id);
      done(move(row, [{ opacity: 1 }, { opacity: 0, transform: 'scale(.95)' }], 220, OUT, { fill: 'forwards' })).then(() => row.remove());
      break;
    } catch (err) {
      if (err.dropped && tries < 3) { // a short hiccup: wait a little longer each time
        $('em', row).textContent = 'Connection lost, trying again';
        await new Promise((r) => { setTimeout(r, 2000 * 2 ** tries); });
        continue;
      }
      row.remove();
      toast(`${name}: ${err.message}`, { bad: true, ms: 15000, ...(err.dropped && { action: 'Try again', onAction: () => send([f]) }) });
      break;
    }
  }
  running--;
  if (!running && !queue.length && sent.length) {
    const ids = sent;
    sent = [];
    toast(ids.length === 1 ? 'Uploaded' : `Uploaded ${ids.length} files`, { action: ids.length === 1 ? 'Copy link' : 'Copy links', ms: 8000, onAction: () => copyMany(ids) });
  }
  next();
}
$('#pick').addEventListener('click', () => $('#files-input').click());
$('#files-input').addEventListener('change', (e) => { send([...e.target.files]); e.target.value = ''; });
addEventListener('paste', (e) => { if (e.clipboardData?.files.length) send([...e.clipboardData.files]); });
let depth = 0;
const dragging = (on) => { if (!on) depth = 0; html.classList.toggle('dropping', on && !$('#app').hidden); };
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; dragging(true); } });
addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) dragging(false); });
addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragging(false); send([...e.dataTransfer.files]); });
addEventListener('beforeunload', (e) => { if (running || panel.dirty()) e.preventDefault(); });

/* ---------- Settings ---------- */
const panel = createSettings($('#page-setup'), {
  get: () => settings,
  defaults: () => defaults,
  apply,
  onRestore: () => load(false).catch(() => {}),
  wallName: (id) => all.get(id)?.name,
  stats: () => ({ count: all.size, size: size([...all.values()].reduce((n, m) => n + m.size, 0)) }),
  sample: (kind) => {
    const list = [...all.values()].filter((m) => !m.locked).sort((a, b) => b.created - a.created);
    const m = list.find((x) => x.kind === kind) || list[0];
    return m && { ...m, sizeText: size(m.size) };
  },
});

addEventListener('keydown', (e) => {
  if (viewer.isOpen || document.querySelector('dialog[open]') || e.target.matches('input, textarea, select')) return;
  const files = page === 'files' || page === 'favorites';
  if (e.key === '/' && files) { e.preventDefault(); $('#search').focus(); }
  if (e.key === 'Escape') grid.clearSelection();
  if (e.key === 'a' && (e.ctrlKey || e.metaKey) && files) { e.preventDefault(); grid.selectAll(); }
  if (e.key === 'Delete' && picked.length) removePicked([...picked]);
});

/* ---------- Sign in and first start ---------- */
function gate(state) {
  const first = state === 'setup';
  const el = $('#gate');
  el.innerHTML = `<div class="sky" aria-hidden="true"><i></i><i></i><i></i></div><form><img src="-/icon.svg" width="72" height="72" alt="">
    <h1>${first ? 'Choose a password' : esc(settings.siteName)}</h1>
    ${first ? '<p>You use it to sign in here. Use at least 8 characters.</p>' : ''}
    <input id="password" type="password" aria-label="Password" placeholder="Password" autocomplete="${first ? 'new' : 'current'}-password" ${first ? 'minlength="8"' : ''} required autofocus>
    <button class="btn">${first ? 'Get started' : 'Sign in'}</button><p class="wrong" role="alert"></p></form>`;
  el.hidden = false;
  const form = $('form', el);
  move(form, [{ opacity: 0, transform: 'translateY(20px)' }, { opacity: 1, transform: 'none' }], 600, SPRING);
  $('#password').focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = $('button', form);
    b.disabled = true;
    try {
      await api[first ? 'setup' : 'login']($('#password').value);
      await done(move(form, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-16px)' }], 200, OUT, { fill: 'forwards' }));
      el.hidden = true;
      start();
    } catch (err) {
      $('.wrong', form).textContent = err.message;
      move(form, [0, -9, 8, -5, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })), 380, 'ease-out');
      $('#password').select();
      b.disabled = false;
    }
  });
}
async function load(animate, list) {
  all = new Map((list || await api.items()).map((m) => [m.id, m]));
  update(animate);
}
async function start() {
  const early = api.items().catch(() => null); // asked for at the same time, to save a round trip
  const me = await api.me();
  settings = me.settings;
  base = me.base;
  defaults = me.defaults || {};
  paintLook(settings);
  if (me.state !== 'in') return gate(me.state);
  $('#app').hidden = false;
  Object.assign($('#credit'), { href: REPO, innerHTML: `${GITHUB}<span>Perch ${me.version}</span>`, title: 'Perch on GitHub' });
  panel.setInfo(base, me.version);
  if (me.photos) { split = true; showPhotos(); }
  await load(false, await early);
  paintLayout(settings);
  go();
  if (me.photos && page !== 'photos') photos.refresh();
  document.fonts?.ready.then(() => dispatchEvent(new Event('resize')));
  api.listen({ progress, add, update: changed, remove: ({ ids }) => gone(ids), photos: () => photos.stale(), resync: () => { load(true).catch(() => {}); photos.stale(); } });
}
fillIcons();
start().catch((err) => toast(err.message, { bad: true, ms: 10000 }));
