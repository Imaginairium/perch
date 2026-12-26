/* The Photos page: what your iPhone backed up. Nothing here has a public link until you make one. */
import * as api from './api.js';
import { createGrid } from './grid.js';
import { openMenu } from './menu.js';
import { slidePill } from './settings.js';
import { $, $$, ask, copy, icon, move, size, SPRING, toast } from './ui.js';

const SHOW = [['all', 'All'], ['fav', 'Favorites'], ['video', 'Videos'], ['shared', 'Shared'], ['trash', 'Deleted']];
const many = (n) => (n === 1 ? '1 photo' : `${n.toLocaleString()} photos`);

export function createPhotos(root, { onOpen, onChanged }) {
  const all = new Map();
  let cursor = 0;
  let show = 'all';
  let picked = [];
  root.innerHTML = `<div class="tools"><h1>Photos</h1><div class="chips" role="group" aria-label="Show"><i class="pill"></i>
    ${SHOW.map(([v, t]) => `<button data-show="${v}" aria-pressed="${v === show}">${t}</button>`).join('')}</div><p class="count"></p></div>
    <div class="grid" aria-label="Photos from your phone"></div><div class="blank" hidden></div>`;
  const chips = $('.chips', root);
  const grid = createGrid($('.grid', root), { onOpen: (id) => (show === 'trash' ? menuAt([id]) : onOpen(grid, id)), onSelect: (ids) => { picked = ids; count(); }, onMenu: (ids, x, y) => openMenu(x, y, menu(ids)) });

  /* The grid and the viewer read the same names for photos as for files. */
  const shape = (p) => ({ ...p, photo: true, created: p.taken, locked: false, preparing: null, opens: 0, live: p.parts.some((x) => x.role === 'live') });
  let asking = null;
  function refresh() {
    asking ||= (async () => {
      for (;;) {
        const news = await api.photos(cursor);
        if (news.reset) all.clear();
        for (const p of news.photos) if (p.purged) all.delete(p.id); else all.set(p.id, shape(p));
        cursor = news.cursor;
        if (!news.more) break;
      }
    })().finally(() => { asking = null; });
    return asking.then(() => { update(); onChanged([...all.values()]); }, (err) => toast(err.message, { bad: true }));
  }
  const FILTER = { all: () => true, fav: (p) => p.fav, video: (p) => p.kind === 'video', shared: (p) => p.shared };
  function update(animate = true) {
    if (root.hidden) return;
    const list = [...all.values()].filter((p) => (show === 'trash' ? p.deleted : !p.deleted && FILTER[show](p)));
    list.sort(show === 'trash' ? (a, b) => b.deleted - a.deleted : (a, b) => b.created - a.created);
    grid.options({ groupDays: show !== 'trash' });
    grid.set(list, animate);
    count();
    const blank = $('.blank', root);
    blank.hidden = list.length > 0;
    blank.innerHTML = all.size ? '<h2>Nothing here</h2>' : '<h2>No photos yet</h2><p>Sign in to this site in the Perch app on your iPhone and turn on backup. Only you can see what arrives here.</p>';
  }
  function count() {
    const list = grid.items;
    $('.count', root).textContent = picked.length ? `${picked.length} selected` : list.length ? `${many(list.length)}, ${size(list.reduce((n, p) => n + p.size, 0))}` : '';
  }
  const safely = async (job) => { try { await job(); } catch (err) { toast(err.message, { bad: true }); } };
  function set(ids, patch) {
    ids.forEach((id) => { if (all.has(id)) all.set(id, { ...all.get(id), ...patch }); });
    update();
    onChanged([...all.values()]);
  }
  const fav = (ids, on) => safely(async () => { set(ids, { fav: on }); await Promise.all(ids.map((id) => api.favPhoto(id, on))); });
  const remove = (ids) => safely(async () => {
    set(ids, { deleted: Date.now() });
    grid.clearSelection();
    try { await api.removePhotos(ids); } catch (err) { set(ids, { deleted: null }); throw err; }
    toast(`Moved ${many(ids.length)} to the trash. Your phone keeps its own copy.`, { ms: 8000, action: 'Undo', onAction: () => restore(ids) });
  });
  const restore = (ids) => safely(async () => { await api.restorePhotos(ids); set(ids, { deleted: null }); grid.clearSelection(); });
  const erase = (ids) => safely(async () => {
    if (!(await ask({ title: `Erase ${many(ids.length)}?`, text: "This can't be undone.", ok: 'Erase', bad: true }))) return;
    await api.erasePhotos(ids);
    grid.clearSelection();
    await refresh();
  });
  /* Links to files can go along, for when both are selected. */
  const share = (ids, more = []) => safely(async () => {
    const fresh = ids.some((id) => !all.get(id).shared);
    if (fresh) toast(ids.length === 1 ? 'Making a link' : 'Making links');
    const made = [...more];
    for (const id of ids) made.push((await api.sharePhoto(id)).url);
    copy(made.join('\n'), fresh ? 'Link copied. The shared copy is in Files, without its location.' : 'Link copied', 5000);
    refresh();
  });
  async function save(ids) {
    for (const id of ids) {
      const p = all.get(id);
      const a = Object.assign(document.createElement('a'), { href: api.file(p), download: `${p.name}.${p.ext}` });
      document.body.append(a); a.click(); a.remove();
      await new Promise((r) => { setTimeout(r, 350); });
    }
  }
  function menu(ids, inViewer, from = grid) {
    const list = ids.map((id) => all.get(id));
    if (show === 'trash' && !root.hidden) {
      return [{ icon: 'open', label: 'Restore', run: () => restore(ids) }, { icon: 'trash', label: 'Erase for good…', danger: true, run: () => erase(ids) }];
    }
    const faved = list.every((p) => p.fav);
    return [
      { icon: 'link', label: list.every((p) => p.shared) ? 'Copy link' : ids.length === 1 ? 'Make a link and copy it' : 'Make links and copy them', run: () => share(ids) },
      { icon: 'down', label: ids.length === 1 ? 'Download original' : `Download ${ids.length} originals`, run: () => save(ids) },
      { icon: 'heart', label: faved ? 'Remove from favorites' : 'Add to favorites', run: () => fav(ids, !faved) },
      !inViewer && ids.length === 1 && { icon: 'check', label: 'Select', run: () => from.select(ids[0]) },
      null,
      { icon: 'trash', label: 'Delete from Perch', danger: true, run: () => remove(ids) },
    ].filter((x) => x !== false);
  }
  const menuAt = ([id]) => { const r = grid.rect(id); openMenu(r.x + 12, r.y + 12, menu([id])); };

  chips.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.dataset.show === show) return;
    show = b.dataset.show;
    $$('button', chips).forEach((x) => x.setAttribute('aria-pressed', x === b));
    slidePill(chips);
    grid.clearSelection();
    scrollTo({ top: 0 });
    update();
  });
  addEventListener('resize', () => { if (!root.hidden) slidePill(chips); });

  return {
    grid, menu, refresh, share, remove, fav, save,
    list: () => [...all.values()].filter((p) => !p.deleted),
    has: (id) => all.has(id), get: (id) => all.get(id), get size() { return all.size; },
    open() { slidePill(chips); update(false); if (!all.size) move($('.blank', root), [{ opacity: 0 }, { opacity: 1 }], 400, SPRING); refresh(); },
    stale: () => refresh(),
  };
}
