import * as api from './api.js';
import { createGrid } from './grid.js';
import { createSettings } from './settings.js';
import { $, $$, copy, done, esc, fillIcons, icon, move, OUT, size, SPRING, toast } from './ui.js';
import { createViewer } from './viewer.js';

const html = document.documentElement;
let settings = {};
let base = location.origin;
let all = new Map();
let filter = 'all';
let query = '';

/* ---------- Look ---------- */
function onAccent(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#141414' : '#ffffff';
}
function paintLook(s) {
  html.dataset.theme = s.theme;
  html.dataset.motion = s.motion;
  html.dataset.corners = s.corners || 'soft';
  html.style.setProperty('--accent', s.accent);
  html.style.setProperty('--on-accent', onAccent(s.accent));
  document.title = s.siteName;
  $('#home').textContent = s.siteName;
}

/* ---------- Gallery ---------- */
const grid = createGrid($('#grid'), { onOpen: (id) => viewer.open(id), onSelect: showSelection });
const links = (m) => {
  const root = settings.publicUrl || base;
  const page = `${root}/${m.id}`;
  return { page, file: `${page}.${m.ext}`, share: settings.linkTo === 'file' ? `${page}.${m.ext}` : page };
};
const viewer = createViewer($('#viewer'), { grid, links, onEdit: edit, onDelete: remove });

const FILTERS = [['all', 'All'], ['image', 'Images'], ['gif', 'GIFs'], ['video', 'Videos'], ['fav', 'Favorites']];
$('#filters').insertAdjacentHTML('beforeend', FILTERS.map(([v, t]) => `<button data-filter="${v}" aria-pressed="${v === filter}">${t}</button>`).join(''));
function movePill() {
  const on = $('#filters [aria-pressed=true]');
  Object.assign($('#filters .pill').style, { transform: `translateX(${on.offsetLeft}px)`, width: `${on.offsetWidth}px` });
}
$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.dataset.filter === filter) return;
  filter = b.dataset.filter;
  $$('#filters button').forEach((x) => x.setAttribute('aria-pressed', x === b));
  movePill();
  b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  scrollTo({ top: 0 });
  update();
});
addEventListener('resize', movePill);

function update(animate = true) {
  const q = query.toLowerCase();
  const list = [...all.values()]
    .filter((m) => (filter === 'all' || (filter === 'fav' ? m.fav : m.kind === filter)) && (!q || m.name.toLowerCase().includes(q) || m.id.toLowerCase() === q))
    .sort((a, b) => b.created - a.created);
  grid.set(list, animate);
  const empty = $('#empty');
  const was = empty.hidden;
  empty.hidden = list.length > 0;
  if (empty.hidden) return;
  empty.innerHTML = !all.size
    ? `<h1>Nothing here yet</h1><p>Drop files anywhere on this page, paste a screenshot, or connect ShareX.</p><button class="btn" id="connect">${icon('down')}<b>Set up ShareX</b></button>`
    : query ? `<h1>No match for “${esc(query)}”</h1><p>Search looks at names. Try fewer letters.</p>`
      : filter === 'fav' ? '<h1>No favorites yet</h1><p>Open something and press the heart.</p>'
        : `<h1>No ${{ image: 'images', gif: 'GIFs', video: 'videos' }[filter]} yet</h1><p>They'll show up here as you upload them.</p>`;
  $('#connect')?.addEventListener('click', () => panel.open());
  if (was) move(empty, [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], 500, SPRING);
}
$('#search').addEventListener('input', (e) => { query = e.target.value.trim(); update(); });
$('#home').addEventListener('click', () => scrollTo({ top: 0, behavior: 'smooth' }));

function add(m) {
  if (all.has(m.id)) return;
  all.set(m.id, m);
  update();
}
function changed(m) {
  if (!all.has(m.id)) return;
  all.set(m.id, m);
  if (!viewer.isOpen || filter !== 'fav') update(); // don't pull an item out from under the viewer
  viewer.changed(m);
}
function gone(ids) {
  const mine = ids.filter((id) => all.has(id));
  if (!mine.length) return;
  viewer.gone(mine);
  mine.forEach((id) => all.delete(id));
  update();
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
  toast(kept.length === 1 ? 'Deleted' : `Deleted ${kept.length} items`, {
    action: 'Undo', ms: 8000,
    onAction: () => api.restore(ids).then(() => kept.forEach(add), (err) => toast(err.message, { bad: true })),
  });
}

/* ---------- Selecting several ---------- */
const bar = $('#selection');
bar.innerHTML = `<b></b><button data-act="copy">${icon('link')}Copy links</button><button data-act="delete">${icon('trash')}Delete</button><button data-act="clear" aria-label="Clear selection">${icon('x')}</button>`;
let picked = [];
function showSelection(ids) {
  picked = ids;
  if (ids.length) $('b', bar).textContent = `${ids.length} selected`;
  bar.classList.toggle('show', ids.length > 0);
  bar.inert = !ids.length;
}
bar.addEventListener('click', (e) => {
  const act = e.target.closest('button')?.dataset.act;
  if (act === 'copy') copy(picked.map((id) => links(all.get(id)).share).join('\n'), picked.length === 1 ? 'Link copied' : `${picked.length} links copied`);
  if (act === 'delete') remove([...picked]);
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
async function next() {
  const job = queue.shift();
  if (!job) return;
  running++;
  const [f, row] = job;
  try {
    const m = await api.upload(f, f.name || 'Pasted image.png', (p) => {
      $('i', row).style.transform = `scaleX(${p})`;
      $('em', row).textContent = p < 1 ? `${Math.round(p * 100)}%` : 'Finishing';
    });
    add(m);
    done(move(row, [{ opacity: 1 }, { opacity: 0, transform: 'scale(.95)' }], 220, OUT, { fill: 'forwards' })).then(() => row.remove());
  } catch (err) {
    row.remove();
    toast(`${f.name || 'Pasted image'}: ${err.message}`, { bad: true, ms: 7000 });
  }
  running--;
  next();
}
$('#pick').addEventListener('click', () => $('#files').click());
$('#files').addEventListener('change', (e) => { send([...e.target.files]); e.target.value = ''; });
addEventListener('paste', (e) => { if (e.clipboardData?.files.length) send([...e.clipboardData.files]); });
let depth = 0;
const dragging = (on) => { if (!on) depth = 0; html.classList.toggle('dropping', on && !$('#app').hidden); };
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; dragging(true); } });
addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) dragging(false); });
addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragging(false); send([...e.dataTransfer.files]); });
addEventListener('beforeunload', (e) => { if (running) e.preventDefault(); });

/* ---------- Settings ---------- */
const panel = createSettings($('#settings'), $('#shade'), {
  get: () => settings,
  apply: (patch, preview) => {
    const s = { ...settings, ...patch };
    if (!preview) settings = s;
    paintLook(s);
    grid.setDensity(s.density);
  },
  stats: () => ({ count: all.size, size: size([...all.values()].reduce((n, m) => n + m.size, 0)) }),
  sample: () => {
    const list = [...all.values()].sort((a, b) => b.created - a.created);
    const m = list.find((x) => x.kind === 'gif') || list[0];
    return m && { ...m, sizeText: size(m.size) };
  },
});
$('#open-settings').addEventListener('click', () => panel.open());

addEventListener('keydown', (e) => {
  if (viewer.isOpen || panel.isOpen || e.target.matches('input')) return;
  if (e.key === '/') { e.preventDefault(); $('#search').focus(); }
  if (e.key === 'Escape') grid.clearSelection();
  if (e.key === 'a' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); grid.selectAll(); }
  if (e.key === 'Delete' && picked.length) remove([...picked]);
});

/* ---------- Sign in and first start ---------- */
function gate(state) {
  const first = state === 'setup';
  const el = $('#gate');
  el.innerHTML = `<form><img src="-/icon.svg" width="72" height="72" alt="">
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
async function load(animate) {
  all = new Map((await api.items()).map((m) => [m.id, m]));
  update(animate);
}
async function start() {
  const me = await api.me();
  settings = me.settings;
  base = me.base;
  paintLook(settings);
  if (me.state !== 'in') return gate(me.state);
  $('#app').hidden = false;
  panel.setBase(base);
  grid.setDensity(settings.density);
  movePill();
  document.fonts?.ready.then(movePill);
  await load(true);
  move($('#grid'), [{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], 520);
  api.listen({ add, update: changed, remove: ({ ids }) => gone(ids), resync: () => load(true).catch(() => {}) });
}
fillIcons();
start().catch((err) => toast(err.message, { bad: true, ms: 10000 }));
