/* The gallery: packs items into even rows, keeps only what's near the screen on the page,
   and slides everything to its new place when something changes. */
import * as api from './api.js';
import { calm, clock, done, esc, GLIDE, icon, move, OUT, SPRING } from './ui.js';

const ROW = { small: 130, cozy: 210, large: 310 };
const GAP = 8;
const HEAD = 52;

export function createGrid(root, { onOpen, onSelect }) {
  let items = [];
  let density = 'cozy';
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
    const target = Math.min(ROW[density], width * 0.42);
    boxes = new Map();
    let y = 0;
    let row = [];
    let sum = 0;
    const flush = (full) => {
      if (!row.length) return;
      const h = full ? (width - GAP * (row.length - 1)) / sum : Math.min(target, (width - GAP * (row.length - 1)) / sum);
      let x = 0;
      for (const [item, ratio] of row) {
        boxes.set(item.id, { x, y, w: ratio * h, h, item });
        x += ratio * h + GAP;
      }
      y += h + GAP;
      row = [];
      sum = 0;
    };
    let label = null;
    for (const item of items) {
      const next = dayLabel(item.created);
      if (next !== label) {
        flush(false);
        label = next;
        boxes.set(`#${label}`, { x: 0, y: y + (y ? 14 : 0), w: width, h: HEAD, label });
        y += HEAD + (y ? 14 : 0);
      }
      const ratio = Math.min(2.6, Math.max(0.56, item.w / item.h));
      row.push([item, ratio]);
      sum += ratio;
      if (sum * target + GAP * (row.length - 1) >= width) flush(true);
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
    el.className = 'tile';
    el.dataset.id = key;
    el.style.background = m.color;
    el.innerHTML = `<button class="open"><img alt="" decoding="async" draggable="false"></button>
      ${m.kind === 'image' ? '' : `<span class="tag">${m.kind === 'gif' ? 'GIF' : icon('play') + (m.duration ? clock(m.duration) : 'Video')}</span>`}
      <span class="fav">${icon('heart')}</span>
      <button class="tick">${icon('check')}</button>`;
    const img = el.querySelector('img');
    img.onload = () => img.classList.add('in');
    img.src = api.thumb(m);
    if (img.complete) img.classList.add('in');
    refresh(el, m);
    return el;
  }
  function refresh(el, m) {
    el.classList.toggle('is-fav', m.fav);
    el.classList.toggle('picked', selected.has(m.id));
    el.querySelector('.open').setAttribute('aria-label', `Open ${m.name}`);
    const tick = el.querySelector('.tick');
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
    if (!m || m.kind === 'image' || e.pointerType === 'touch') return;
    const mine = { tile };
    preview = mine;
    mine.timer = setTimeout(() => {
      const el = document.createElement(m.kind === 'gif' ? 'img' : 'video');
      if (m.kind === 'video') Object.assign(el, { muted: true, loop: true, playsInline: true });
      el.className = 'peek';
      el.onload = el.onplaying = () => el.classList.add('in');
      el.src = api.file(m);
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
    onSelect([...selected]);
  }
  root.addEventListener('click', (e) => {
    const id = e.target.closest('.tile')?.dataset.id;
    if (!id) return;
    if (e.target.closest('.tick') || selected.size || e.shiftKey || e.ctrlKey || e.metaKey) return toggle(id, e.shiftKey);
    stopPreview();
    onOpen(id);
  });

  return {
    set(next, animate = true) {
      items = next;
      const ids = new Set(items.map((m) => m.id));
      const had = selected.size;
      for (const id of selected) if (!ids.has(id)) selected.delete(id);
      relayout(animate);
      if (had) syncSelection();
    },
    setDensity(d) { if (d !== density) { density = d; if (items.length) relayout(); } },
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
