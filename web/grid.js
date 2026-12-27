/* The gallery: packs items into even rows, keeps only what's near the screen on the page,
   and slides everything to its new place when something changes. */
import * as api from './api.js';
import { calm, clock, done, esc, GLIDE, icon, move, OUT, size, SPRING } from './ui.js';

const ROW = { small: 130, cozy: 210, large: 310, huge: 440 };
const LINE = 60; // height of one line in the table view
const HEAD = 52;

export function createGrid(root, { onOpen, onSelect, onMenu, onCopy }) {
  let items = [];
  let opts = { view: 'rows', density: 'cozy', gap: 8, names: 'hover', groupDays: true, hoverPlay: true };
  const selectable = Boolean(onSelect);
  let boxes = new Map(); // key -> {x, y, w, h, item | label}
  let order = [];
  const shown = new Map(); // key -> element
  const selected = new Set();
  let hiddenId = null;
  let width = 0;
  let lastPick = null;

  const dayLabel = (() => {
    const day = (t) => new Date(t).setHours(0, 0, 0, 0);
    const seen = new Map(); // formatting dates is slow, so do it once per day, not per item
    return (t) => {
      const key = `${day(Date.now())}/${day(t)}`;
      if (!seen.has(key)) seen.set(key, name(t));
      return seen.get(key);
    };
    function name(t) {
      const diff = Math.round((day(Date.now()) - day(t)) / 864e5);
      if (diff <= 0) return 'Today';
      if (diff === 1) return 'Yesterday';
      if (diff < 7) return new Date(t).toLocaleDateString(undefined, { weekday: 'long' });
      const d = new Date(t);
      return d.toLocaleDateString(undefined, { month: 'long', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
    }
  })();

  function pack() {
    width = root.clientWidth;
    boxes = new Map();
    const { gap, view } = opts;
    const table = view === 'table';
    const target = Math.min(ROW[opts.density], width * 0.42);
    const cols = Math.max(2, Math.round((width + gap) / (target * 1.25 + gap)));
    const cell = (width - gap * (cols - 1)) / cols;
    let y = 0;
    let row = [];
    let sum = 0;
    const flush = (full) => {
      if (!row.length) return;
      const free = width - gap * (row.length - 1);
      const h = view === 'squares' ? cell * 0.78 : full ? free / sum : Math.min(target, free / sum);
      let x = 0;
      for (const [item, ratio] of row) {
        const w = view === 'squares' ? cell : ratio * h;
        boxes.set(item.id, { x, y, w, h, item });
        x += w + gap;
      }
      y += h + gap;
      row = [];
      sum = 0;
    };
    let label = null;
    for (const item of items) {
      const next = opts.groupDays ? dayLabel(item.created) : null;
      if (next !== label) {
        flush(false);
        label = next;
        const space = y ? 14 : 0;
        boxes.set(`#${label}`, { x: 0, y: y + space, w: width, h: HEAD, label });
        y += HEAD + space;
      }
      if (table) {
        boxes.set(item.id, { x: 0, y, w: width, h: LINE, item });
        y += LINE;
        continue;
      }
      const ratio = Math.min(2.6, Math.max(0.56, item.w / item.h));
      row.push([item, ratio]);
      sum += ratio;
      if (view === 'squares' ? row.length === cols : sum * target + gap * (row.length - 1) >= width) flush(true);
    }
    flush(false);
    order = [...boxes];
    root.style.height = `${y}px`;
  }

  function build(key, box) {
    if (box.label) {
      const h = document.createElement('h2');
      h.textContent = box.label;
      return h;
    }
    const m = box.item;
    const el = document.createElement('div');
    const table = opts.view === 'table';
    el.className = table ? 'tile line' : 'tile';
    el.dataset.id = key;
    const kind = { image: 'Image', gif: 'GIF', video: 'Video' }[m.kind];
    const badge = m.kind === 'image' ? '' : m.kind === 'gif' ? 'GIF' : icon('play') + (m.duration ? clock(m.duration) : 'Video');
    el.innerHTML = `<button class="open"><img alt="" decoding="async" draggable="false"></button>
      ${table ? `<div class="cells"><b class="cap"></b><span>${kind}</span><span>${size(m.size)}</span><span>${m.w} × ${m.h}</span><span class="opens"></span><span>${new Date(m.created).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span></div>` : '<b class="cap"></b>'}
      <span class="marks"><i class="wait" title="Getting ready for Discord"></i><i class="is-locked">${icon('lock')}</i>${table || !badge ? '' : `<i class="tag">${badge}</i>`}<i class="fav">${icon('heart')}</i></span>
      ${selectable ? `<button class="tick">${icon('check')}</button>` : ''}
      ${onCopy && !table && !m.photo ? `<button class="grab" tabindex="-1" aria-label="Copy link" title="Copy link">${icon('link')}</button>` : ''}
      <button class="dots" tabindex="-1" aria-label="More options">${icon('more')}</button>`;
    el.querySelector('.open').style.setProperty('--tint', m.color);
    const img = el.querySelector('img');
    img.onload = () => img.classList.add('in');
    img.src = api.thumb(m);
    if (img.complete) img.classList.add('in');
    refresh(el, m);
    return el;
  }
  function waiting(el, percent) {
    const ring = el.querySelector('.wait');
    ring.hidden = percent === null || percent === undefined;
    ring.classList.toggle('known', percent > 0);
    ring.style.setProperty('--p', `${percent || 0}%`);
    ring.title = `Getting ready for Discord${percent ? `: ${percent}%` : ''}`;
  }
  function refresh(el, m) {
    el.classList.toggle('is-fav', m.fav);
    el.classList.toggle('picked', selected.has(m.id));
    el.querySelector('.open').setAttribute('aria-label', `Open ${m.name}`);
    el.querySelector('.cap').textContent = m.name;
    el.querySelector('.is-locked').hidden = !m.locked;
    waiting(el, m.preparing);
    const opens = el.querySelector('.opens');
    if (opens) opens.textContent = m.opens === 1 ? '1 open' : `${m.opens} opens`;
    const tick = el.querySelector('.tick');
    if (!tick) return;
    tick.setAttribute('aria-label', `Select ${m.name}`);
    tick.setAttribute('aria-pressed', selected.has(m.id));
  }
  const place = (el, b) => {
    el.style.transform = `translate(${b.x}px,${b.y}px)`;
    el.style.width = `${b.w}px`;
    el.style.height = `${b.h}px`;
  };

  /* Which boxes are near the screen? Rows are in order, so a binary search finds the start. */
  function near(extra = 500) {
    if (!root.clientWidth) return []; // on a page that isn't showing
    const top = -root.getBoundingClientRect().top - extra;
    const bottom = top + innerHeight + extra * 2;
    let lo = 0;
    let hi = order.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (order[mid][1].y + order[mid][1].h < top) lo = mid + 1; else hi = mid;
    }
    const out = [];
    for (let i = lo; i < order.length && order[i][1].y < bottom; i++) out.push(order[i]);
    return out;
  }

  function paint() {
    const want = new Map(near());
    for (const [key, el] of shown) if (!want.has(key)) { el.remove(); shown.delete(key); }
    const fresh = [];
    for (const [key, box] of want) {
      let el = shown.get(key);
      if (!el) {
        el = build(key, box);
        shown.set(key, el);
        place(el, box);
        if (key === hiddenId) el.style.visibility = 'hidden';
        fresh.push([key, el, box]);
        root.append(el);
      }
    }
    return fresh;
  }

  /* Re-pack, then animate each visible item from where it was to where it belongs. */
  function relayout(animate = true) {
    if (!root.clientWidth) { width = 0; return; }
    animate = animate && !calm() && shown.size > 0;
    const before = new Map();
    if (animate) {
      const o = root.getBoundingClientRect();
      for (const [key, el] of shown) {
        const r = el.getBoundingClientRect();
        before.set(key, { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height });
      }
    }
    const old = boxes;
    pack();
    for (const [key, el] of shown) {
      const box = boxes.get(key);
      if (box) {
        place(el, box);
        if (box.item) refresh(el, box.item);
        continue;
      }
      shown.delete(key);
      if (!animate) { el.remove(); continue; }
      const t = el.style.transform;
      el.classList.add('leaving');
      done(move(el, [{ transform: t, opacity: 1 }, { transform: `${t} scale(.8)`, opacity: 0 }], 200, OUT, { fill: 'forwards' })).then(() => el.remove());
    }
    const fresh = paint();
    if (!animate) return;
    for (const [key, el] of shown) {
      const to = boxes.get(key);
      const from = before.get(key);
      if (from) {
        if (Math.abs(from.x - to.x) + Math.abs(from.y - to.y) + Math.abs(from.w - to.w) < 1) continue;
        el.getAnimations().forEach((a) => a.cancel());
        const scale = to.label ? '' : ` scale(${from.w / to.w},${from.h / to.h})`;
        move(el, [{ transform: `translate(${from.x}px,${from.y}px)${scale}` }, { transform: el.style.transform }], 520, GLIDE);
      }
    }
    fresh.forEach(([key, el, b], i) => {
      if (old.has(key) && b.item) { // was off screen, so just slide in from where it used to be
        const p = old.get(key);
        move(el, [{ transform: `translate(${p.x}px,${p.y}px)` }, { transform: el.style.transform }], 520, GLIDE);
        return;
      }
      const mid = `translate(${b.x + b.w * 0.1}px,${b.y + b.h * 0.1 + 12}px) scale(.8)`;
      move(el, [{ transform: b.label ? el.style.transform : mid, opacity: 0 }, { transform: el.style.transform, opacity: 1 }], 600, SPRING,
        { delay: Math.min(i * 18, 220), fill: 'backwards' });
    });
  }

  let queued = false;
  addEventListener('scroll', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; paint(); });
  }, { passive: true });
  new ResizeObserver(() => { if (root.clientWidth && root.clientWidth !== width) relayout(false); }).observe(root);

  /* GIFs and videos play while the pointer rests on them. */
  let preview = null;
  const stopPreview = () => {
    if (!preview) return;
    clearTimeout(preview.timer);
    if (preview.el) { preview.el.pause?.(); preview.el.removeAttribute('src'); preview.el.load?.(); preview.el.remove(); }
    preview = null;
  };
  root.addEventListener('pointerover', (e) => {
    const tile = e.target.closest('.tile');
    if (preview?.tile === tile) return;
    stopPreview();
    const m = tile && boxes.get(tile.dataset.id)?.item;
    if (!m || !opts.hoverPlay || m.kind === 'image' || e.pointerType === 'touch') return;
    const mine = { tile };
    preview = mine;
    mine.timer = setTimeout(() => {
      const el = document.createElement(m.kind === 'gif' ? 'img' : 'video');
      if (m.kind === 'video') Object.assign(el, { muted: true, loop: true, playsInline: true });
      el.className = 'peek';
      el.onload = el.onplaying = () => el.classList.add('in');
      el.src = api.watch(m);
      tile.querySelector('.open').append(el);
      el.play?.().catch(() => {});
      mine.el = el;
    }, 140);
  });
  root.addEventListener('pointerleave', stopPreview);

  function toggle(id, range) {
    const ids = items.map((m) => m.id);
    if (range && lastPick && ids.includes(lastPick)) {
      const [a, b] = [ids.indexOf(lastPick), ids.indexOf(id)].sort((p, q) => p - q);
      ids.slice(a, b + 1).forEach((i) => selected.add(i));
    } else if (!selected.delete(id)) selected.add(id);
    lastPick = id;
    syncSelection();
  }
  function syncSelection() {
    root.classList.toggle('picking', selected.size > 0);
    for (const [key, el] of shown) { const b = boxes.get(key); if (b?.item) refresh(el, b.item); }
    onSelect?.([...selected]);
  }
  root.addEventListener('click', (e) => {
    const id = e.target.closest('.tile')?.dataset.id;
    if (!id) return;
    const dots = e.target.closest('.dots');
    if (dots) { const r = dots.getBoundingClientRect(); return menuFor(id, r.left, r.bottom + 4); }
    const grab = e.target.closest('.grab');
    if (grab && !selected.size) return copied(grab, id);
    if (selectable && (e.target.closest('.tick') || selected.size || e.shiftKey || e.ctrlKey || e.metaKey)) return toggle(id, e.shiftKey);
    stopPreview();
    onOpen(id);
  });

  async function copied(button, id) {
    if (await onCopy(id) === false) return;
    clearTimeout(button.timer);
    button.innerHTML = icon('check');
    move(button.firstChild, [{ transform: 'scale(.4)' }, { transform: 'scale(1)' }], 460, SPRING);
    button.timer = setTimeout(() => { button.innerHTML = icon('link'); }, 1400);
  }

  /* Right-click, the menu key, or a long press on a touch screen. */
  function menuFor(id, x, y) {
    stopPreview();
    if (selected.size && !selected.has(id)) { selected.clear(); syncSelection(); }
    onMenu(selected.size > 1 ? [...selected] : [id], x, y);
  }
  root.addEventListener('contextmenu', (e) => {
    const tile = e.target.closest('.tile');
    if (!tile) return;
    e.preventDefault();
    e.stopPropagation();
    const r = tile.getBoundingClientRect();
    const byKey = !e.clientX && !e.clientY;
    if (!held) menuFor(tile.dataset.id, byKey ? r.left + 20 : e.clientX, byKey ? r.top + 20 : e.clientY);
  });
  let press = null;
  let held = false;
  const letGo = () => { clearTimeout(press); press = null; };
  root.addEventListener('pointerdown', (e) => {
    held = false;
    const tile = e.target.closest('.tile');
    if (e.pointerType !== 'touch' || !tile) return;
    letGo();
    press = setTimeout(() => { held = true; menuFor(tile.dataset.id, e.clientX, e.clientY); }, 480);
  });
  for (const type of ['pointerup', 'pointercancel']) root.addEventListener(type, letGo);
  root.addEventListener('pointermove', (e) => { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 3) letGo(); });
  root.addEventListener('click', (e) => { if (held) { held = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);

  return {
    set(next, animate = true) {
      items = next;
      const ids = new Set(items.map((m) => m.id));
      const had = selected.size;
      for (const id of selected) if (!ids.has(id)) selected.delete(id);
      relayout(animate);
      if (had) syncSelection();
    },
    options(next) {
      const was = opts;
      opts = { ...opts, ...next };
      root.dataset.names = opts.names;
      if (Object.keys(opts).every((k) => opts[k] === was[k])) return;
      if ((opts.view === 'table') !== (was.view === 'table')) { // lines and tiles are built differently
        for (const el of shown.values()) el.remove();
        shown.clear();
        relayout();
        move(root, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], 420);
      } else relayout();
    },
    waiting(id, percent) { if (shown.has(id)) waiting(shown.get(id), percent); },
    select(id) { if (!selected.has(id)) toggle(id); },
    clearSelection() { selected.clear(); syncSelection(); },
    selectAll() { items.forEach((m) => selected.add(m.id)); syncSelection(); },
    get items() { return items; },
    /* The viewer grows out of this tile, so the tile hides meanwhile. */
    hide(id) {
      if (hiddenId && shown.has(hiddenId)) shown.get(hiddenId).style.visibility = '';
      hiddenId = id;
      if (id && shown.has(id)) shown.get(id).style.visibility = 'hidden';
    },
    rect(id) {
      const b = boxes.get(id);
      if (!b) return null;
      const o = root.getBoundingClientRect();
      if (opts.view === 'table') return { x: o.left + (selectable ? 44 : 6), y: o.top + b.y + 7, w: 74, h: 46 };
      return { x: o.left + b.x, y: o.top + b.y, w: b.w, h: b.h };
    },
    reveal(id) {
      const r = this.rect(id);
      if (!r) return;
      if (r.y < 80 || r.y + r.h > innerHeight) scrollTo({ top: scrollY + r.y - (innerHeight - r.h) / 2, behavior: 'instant' });
      paint();
    },
    focus(id) { shown.get(id)?.querySelector('.open')?.focus({ preventScroll: true }); },
  };
}
