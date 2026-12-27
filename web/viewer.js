/* Full-screen viewer. The picture grows out of its tile and shrinks back into it. */
import * as api from './api.js';
import { $, calm, clock, copy, done, esc, GLIDE, icon, move, OUT, size, SPRING } from './ui.js';

export function createViewer(root, { grid, links, onEdit, onDelete, onMenu, onCopy }) {
  let item = null;
  let stage = null; // the element holding the picture
  let zoom = null;
  let closing = false;

  root.innerHTML = `<div class="back"></div>
    <div class="bar top"><div class="name"><input id="rename" aria-label="Name" maxlength="200" autocomplete="off" spellcheck="false"><p></p></div>
      <button data-do="link" class="btn">${icon('link')}<b>Copy link</b></button>
      <button data-do="fav" class="round" aria-label="Favorite">${icon('heart')}</button>
      <a class="round" data-do="save" aria-label="Download">${icon('down')}</a>
      <button data-do="delete" class="round" aria-label="Delete">${icon('trash')}</button>
      <button data-do="more" class="round" aria-label="More options">${icon('more')}</button>
      <button data-do="close" class="round" aria-label="Close">${icon('x')}</button></div>
    <button data-do="prev" class="round side prev" aria-label="Previous">${icon('left')}</button>
    <button data-do="next" class="round side next" aria-label="Next">${icon('right')}</button>`;
  const back = $('.back', root);
  const chrome = [...root.querySelectorAll('.bar, .side')];
  const nameBox = $('#rename', root);

  function fit(m) {
    const small = innerWidth < 700;
    const pad = small ? 10 : 76;
    const top = small ? 78 : 88;
    const bottom = small ? 92 : 28;
    const maxW = innerWidth - pad * 2;
    const maxH = innerHeight - top - bottom;
    const k = Math.min(maxW / m.w, maxH / m.h, Math.max(1, Math.min(2, 360 / Math.max(m.w, m.h))));
    const w = m.w * k;
    const h = m.h * k;
    return { x: (innerWidth - w) / 2, y: top + (maxH - h) / 2, w, h };
  }

  function build(m) {
    const el = document.createElement('div');
    el.className = 'stage';
    const f = fit(m);
    el.style.cssText = `left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${f.h}px`;
    el.style.background = m.kind === 'image' ? 'transparent' : m.color;
    const low = Object.assign(new Image(), { src: api.thumb(m), alt: '', draggable: false, className: 'low' });
    el.append(low);
    let full;
    if (m.kind === 'video') {
      full = Object.assign(document.createElement('video'), { controls: true, autoplay: true, loop: m.duration < 30, playsInline: true });
      full.onplaying = () => full.classList.add('in');
      full.onloadeddata = () => full.classList.add('in');
      full.onerror = () => { if (stage === el) el.classList.add('broken'); };
    } else {
      full = Object.assign(new Image(), { alt: m.name, draggable: false });
      full.onload = () => { full.classList.add('in'); low.style.opacity = 0; };
    }
    full.classList.add('full');
    full.src = api.watch(m);
    el.append(full);
    root.insertBefore(el, chrome[0]);
    return el;
  }

  function fill() {
    nameBox.value = item.name;
    nameBox.readOnly = Boolean(item.photo); // photos keep the name they had on the phone
    $('.name p', root).textContent = [
      `${item.w} × ${item.h}`, size(item.size), item.duration && clock(item.duration),
      new Date(item.created).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
      (item.photo || item.source === 'phone') && 'from iPhone',
      item.locked && 'locked', item.preparing !== null && item.preparing !== undefined && `getting ready for Discord${item.preparing ? `: ${item.preparing}%` : ''}`,
      item.photo ? [item.live && 'Live Photo', item.shared ? 'has a link' : 'only you can see it'].filter(Boolean).join('  ·  ') : item.opens === 1 ? 'opened once' : item.opens ? `opened ${item.opens} times` : 'not opened yet',
    ].filter(Boolean).join('  ·  ');
    const fav = $('[data-do=fav]', root);
    fav.classList.toggle('on', item.fav);
    fav.setAttribute('aria-pressed', item.fav);
    const save = $('[data-do=save]', root);
    save.href = api.file(item);
    save.download = `${item.name}.${item.ext}`;
    const i = index();
    $('.prev', root).disabled = i <= 0;
    $('.next', root).disabled = i < 0 || i >= grid().items.length - 1;
  }
  const index = () => grid().items.findIndex((m) => m.id === item?.id);

  /* The transform that puts the full-size stage exactly over a tile. */
  function over(tile, f) {
    const k = Math.max(tile.w / f.w, tile.h / f.h);
    const cx = (f.w - tile.w / k) / 2;
    const cy = (f.h - tile.h / k) / 2;
    return {
      transform: `translate(${tile.x - f.x - cx * k}px,${tile.y - f.y - cy * k}px) scale(${k})`,
      clipPath: `inset(${cy}px ${cx}px round ${10 / k}px)`,
    };
  }
  const flat = { transform: 'translate(0px,0px) scale(1)', clipPath: 'inset(0px 0px round 12px)' };

  function open(id) {
    if (item || closing) return;
    item = grid().items.find((m) => m.id === id);
    if (!item) return;
    try { history.pushState({ viewer: true }, ''); } catch { /* embedded pages may forbid it */ }
    document.documentElement.classList.add('locked');
    root.hidden = false;
    const tile = grid().rect(id);
    stage = build(item);
    grid().hide(id);
    fill();
    back.style.opacity = 1;
    move(back, [{ opacity: 0 }, { opacity: 1 }], 260, OUT);
    move(stage, [over(tile, fit(item)), flat], 520, GLIDE);
    chrome.forEach((el) => move(el, [{ opacity: 0 }, { opacity: 1 }], 260, OUT, { delay: calm() ? 0 : 120, fill: 'backwards' }));
    $('[data-do=link]', root).focus({ preventScroll: true });
  }

  async function shut() {
    if (!item || closing) return;
    closing = true;
    rename();
    const { id } = item;
    const el = stage;
    const f = fit(item);
    const now = getComputedStyle(el);
    const from = { transform: now.transform === 'none' ? flat.transform : now.transform, clipPath: flat.clipPath };
    $('video', el)?.pause();
    grid().reveal(id);
    grid().hide(id);
    const tile = grid().rect(id);
    const all = [
      move(back, [{ opacity: getComputedStyle(back).opacity }, { opacity: 0 }], 260, OUT, { fill: 'forwards' }),
      ...chrome.map((c) => move(c, [{}, { opacity: 0 }], 140, OUT, { fill: 'forwards' })),
      tile ? move(el, [from, over(tile, f)], 420, GLIDE, { fill: 'forwards' })
        : move(el, [{ ...from, opacity: 1 }, { transform: 'scale(.9)', opacity: 0 }], 220, OUT, { fill: 'forwards' }),
    ];
    await Promise.all(all.map(done));
    grid().hide(null);
    root.hidden = true;
    all.forEach((a) => a.cancel());
    drop(el);
    document.documentElement.classList.remove('locked');
    item = stage = zoom = null;
    closing = false;
    grid().focus(id);
  }
  function drop(el) {
    const v = $('video', el);
    if (v) { v.onerror = null; v.pause(); v.removeAttribute('src'); v.load(); }
    el.remove();
  }
  const close = () => {
    if (!item || closing) return;
    if (history.state?.viewer) history.back(); // the phone's back button closes the viewer the same way
    shut();
  };
  addEventListener('popstate', shut);

  function show(m, dir) {
    rename();
    const old = stage;
    const at = getComputedStyle(old).transform;
    item = m;
    zoom = null;
    root.classList.remove('zoomed');
    stage = build(m);
    grid().hide(m.id);
    fill();
    $('video', old)?.pause();
    done(move(old, [{ transform: at, opacity: 1 }, { transform: `translateX(${-dir * 28}vw) scale(.92)`, opacity: 0 }], 260, OUT, { fill: 'forwards' })).then(() => drop(old));
    move(stage, [{ transform: `translateX(${dir * 28}vw) scale(.92)`, opacity: 0 }, { transform: 'none', opacity: 1 }], 460, GLIDE);
    for (const step of [1, -1]) { // have the neighbours ready
      const n = grid().items[index() + step];
      if (n) new Image().src = n.kind === 'image' ? api.watch(n) : api.thumb(n);
    }
  }
  function go(dir) {
    const next = grid().items[index() + dir];
    if (next && !closing) show(next, dir);
    else if (stage) move(stage, [{ transform: 'none' }, { transform: `translateX(${-dir * 18}px)` }, { transform: 'none' }], 320, OUT);
  }

  function rename() {
    const name = nameBox.value.trim();
    if (item && !item.photo && name && name !== item.name) onEdit(item.id, { name });
    else if (item) nameBox.value = item.name;
  }
  nameBox.addEventListener('change', rename);

  function toggleZoom(x, y) {
    if (item.kind === 'video') return;
    const f = fit(item);
    const from = getComputedStyle(stage).transform;
    if (zoom) zoom = null;
    else {
      const k = Math.max(2, item.w / f.w);
      zoom = { k, x: (f.x + f.w / 2 - x) * (k - 1), y: (f.y + f.h / 2 - y) * (k - 1) };
    }
    root.classList.toggle('zoomed', Boolean(zoom));
    stage.style.transform = zoom ? `translate(${zoom.x}px,${zoom.y}px) scale(${zoom.k})` : '';
    move(stage, [{ transform: from === 'none' ? 'scale(1)' : from }, { transform: stage.style.transform || 'scale(1)' }], 420, GLIDE);
  }

  /* Drag: sideways for next/previous, up or down to close, anywhere while zoomed to look around. */
  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    if (closing || e.button || !item || e.target.closest('.bar, .side, video')) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, t: e.timeStamp, onStage: Boolean(e.target.closest('.stage')) };
    root.setPointerCapture(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drag?.id) return;
    drag.dx = e.clientX - drag.x;
    drag.dy = e.clientY - drag.y;
    if (!drag.axis && Math.hypot(drag.dx, drag.dy) > 6) {
      drag.axis = Math.abs(drag.dx) > Math.abs(drag.dy) ? 'x' : 'y';
      stage.getAnimations().forEach((a) => a.finish());
    }
    if (!drag.axis) return;
    if (zoom) stage.style.transform = `translate(${zoom.x + drag.dx}px,${zoom.y + drag.dy}px) scale(${zoom.k})`;
    else if (drag.axis === 'x') stage.style.transform = `translateX(${drag.dx}px)`;
    else {
      const far = Math.min(1, Math.abs(drag.dy) / innerHeight);
      stage.style.transform = `translate(${drag.dx}px,${drag.dy}px) scale(${1 - far * 0.45})`;
      back.style.opacity = 1 - far * 1.4;
    }
  });
  const release = (e) => {
    if (e.pointerId !== drag?.id) return;
    const d = drag;
    drag = null;
    if (!item || closing) return;
    if (!d.axis) {
      if (e.type === 'pointercancel') return;
      return d.onStage ? toggleZoom(e.clientX, e.clientY) : close();
    }
    if (zoom) { zoom.x += d.dx; zoom.y += d.dy; return; }
    const speed = (v) => Math.abs(v) / Math.max(1, e.timeStamp - d.t);
    if (e.type === 'pointerup') {
      const dir = d.dx < 0 ? 1 : -1;
      if (d.axis === 'x' && (Math.abs(d.dx) > innerWidth * 0.22 || speed(d.dx) > 0.5) && grid().items[index() + dir]) return go(dir);
      if (d.axis === 'y' && (Math.abs(d.dy) > innerHeight * 0.16 || speed(d.dy) > 0.6)) return close();
    }
    const from = stage.style.transform;
    stage.style.transform = '';
    back.style.opacity = 1;
    move(stage, [{ transform: from }, { transform: 'translate(0px,0px)' }], 480, SPRING);
  };
  root.addEventListener('pointerup', release);
  root.addEventListener('pointercancel', release);

  const act = {
    close, prev: () => go(-1), next: () => go(1),
    link: () => onCopy([item.id]),
    fav: () => {
      onEdit(item.id, { fav: !item.fav });
      move($('[data-do=fav] svg', root), [{ transform: 'scale(.5)' }, { transform: 'scale(1)' }], 520, SPRING);
    },
    more: (b) => { const r = b.getBoundingClientRect(); onMenu(item, r.right, r.bottom + 6); },
    delete: () => { const { id } = item; close(); setTimeout(() => onDelete([id]), calm() ? 60 : 440); },
  };
  root.addEventListener('click', (e) => { const b = e.target.closest('[data-do]'); act[b?.dataset.do]?.(b); });
  root.addEventListener('contextmenu', (e) => {
    if (!item || closing || e.target === nameBox) return;
    e.preventDefault();
    onMenu(item, e.clientX, e.clientY);
  });
  addEventListener('keydown', (e) => {
    if (!item || document.querySelector('dialog[open], .menu')) return;
    if (e.target === nameBox) {
      if (e.key === 'Enter') nameBox.blur();
      if (e.key === 'Escape') { nameBox.value = item.name; nameBox.blur(); }
      return;
    }
    if (e.key === 'Tab') { // keep focus inside
      const stops = [...root.querySelectorAll('button:not(:disabled), a, input, video')];
      const edge = e.shiftKey ? stops[0] : stops.at(-1);
      if (document.activeElement === edge || !root.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? stops.at(-1) : stops[0]).focus(); }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.tagName === 'VIDEO' && e.key.startsWith('Arrow')) return;
    const key = { Escape: 'close', ArrowLeft: 'prev', ArrowRight: 'next', f: 'fav', Delete: 'delete', c: 'link' }[e.key];
    if (key) { e.preventDefault(); act[key](); }
  });
  addEventListener('resize', () => {
    if (!item || closing) return;
    const f = fit(item);
    Object.assign(stage.style, { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px` });
  });

  return {
    open, close,
    remove(id) { if (item?.id === id) act.delete(); },
    get isOpen() { return Boolean(item); },
    changed(m) { if (item?.id === m.id && !closing) { item = m; if (document.activeElement !== nameBox) fill(); } },
    gone(ids) { if (item && ids.includes(item.id)) close(); },
  };
}
