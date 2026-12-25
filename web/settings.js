/* The settings panel. Every change saves and shows straight away. */
import * as api from './api.js';
import { $, $$, copy, esc, icon, move, SPRING, toast } from './ui.js';

const COLORS = ['#ff5c6c', '#ff8a3d', '#f2c230', '#3ecf8e', '#2fb8d8', '#4b7bff', '#e06be0', '#8d8d93'];

export function createSettings(root, shade, { get, apply, stats, sample }) {
  let isOpen = false;
  let returnTo = null;
  let base = location.origin;

  const choice = (key, label, options) => `<fieldset><legend>${label}</legend><div class="seg" data-key="${key}">
    <i class="pill"></i>${options.map(([v, t]) => `<button type="button" data-value="${v}">${t}</button>`).join('')}</div></fieldset>`;
  const field = (key, label, hint = '', attrs = '') => `<label class="field"><span>${label}</span>
    <input id="set-${key}" data-text="${key}" ${attrs}>${hint && `<small>${hint}</small>`}</label>`;
  const swatches = (key, label) => `<fieldset><legend>${label}</legend><div class="colors" data-color="${key}">
    ${COLORS.map((c) => `<button type="button" data-value="${c}" style="--c:${c}" aria-label="${c}"></button>`).join('')}
    <label class="any" title="Any color"><input type="color" id="any-${key}" aria-label="Any color"></label></div></fieldset>`;

  root.innerHTML = `<div class="sheet-head"><h1>Settings</h1><button class="round" data-act="close" aria-label="Close settings">${icon('x')}</button></div>
  <section><h2>ShareX</h2>
    <p>Download the setup file and double-click it on your PC. ShareX adds this site as an upload destination, and your link is copied after each upload.</p>
    <button class="btn" data-act="sharex">${icon('down')}<b>Download ShareX file</b></button>
    <p class="note">The file holds your private upload key, so don't share it. <button class="text" data-act="new-key">Make a new key</button></p></section>
  <section><h2>Discord preview</h2>
    <div class="discord"><div class="card"><small></small><strong></strong><p></p><img alt=""></div></div>
    ${swatches('embedColor', 'Stripe color')}
    ${field('embedSite', 'Small heading')}${field('embedTitle', 'Title')}${field('embedText', 'Description', 'You can use {name} {size} {dimensions} {type} {date} {site}. Leave a box empty to hide that line.')}</section>
  <section><h2>Links</h2>
    ${choice('linkTo', 'Copied links open', [['page', 'A page with preview'], ['file', 'Just the file']])}
    ${choice('linkStyle', 'New links look like', [['short', 'x7Kp2Qa'], ['words', 'quiet-fox-482'], ['long', 'Hard to guess']])}
    ${field('publicUrl', 'Public address', 'The address friends use, such as https://i.example.com. Empty means whatever address you upload through.', 'type="url" placeholder="https://"')}
    ${field('maxMb', 'Biggest upload, in MB', '', 'type="number" min="1" max="102400"')}</section>
  <section><h2>Look</h2>
    ${field('siteName', 'Name', '', 'maxlength="40"')}
    ${swatches('accent', 'Accent color')}
    ${choice('theme', 'Theme', [['auto', 'Match device'], ['light', 'Light'], ['dark', 'Dark']])}
    ${choice('density', 'Preview size', [['small', 'Small'], ['cozy', 'Medium'], ['large', 'Large']])}
    ${choice('corners', 'Corners', [['sharp', 'Sharp'], ['soft', 'Soft'], ['round', 'Round']])}
    ${choice('motion', 'Animations', [['full', 'Full'], ['calm', 'Off']])}</section>
  <section><h2>Account</h2><p id="stats"></p>
    <form id="pass"><label class="field"><span>Current password</span><input type="password" id="pass-now" autocomplete="current-password" required></label>
    <label class="field"><span>New password</span><input type="password" id="pass-next" autocomplete="new-password" minlength="8" required></label>
    <button class="btn quiet">Change password</button></form>
    <button class="btn quiet" data-act="logout">Sign out</button></section>`;

  function pill(seg) {
    const on = $('[aria-pressed=true]', seg);
    const p = $('.pill', seg);
    if (!on) return;
    p.style.transform = `translate(${on.offsetLeft}px,${on.offsetTop}px)`;
    p.style.width = `${on.offsetWidth}px`;
    p.style.height = `${on.offsetHeight}px`;
  }
  function fill() {
    const s = get();
    for (const seg of $$('.seg', root)) {
      $$('button', seg).forEach((b) => b.setAttribute('aria-pressed', b.dataset.value === s[seg.dataset.key]));
      pill(seg);
    }
    for (const row of $$('.colors', root)) {
      const v = s[row.dataset.color];
      $$('button', row).forEach((b) => b.setAttribute('aria-pressed', b.dataset.value === v));
      $('input', row).value = v;
      $('.any', row).classList.toggle('on', !COLORS.includes(v));
    }
    for (const i of $$('[data-text]', root)) if (i !== document.activeElement) i.value = s[i.dataset.text];
    $('#set-publicUrl', root).placeholder = base;
    const st = stats();
    $('#stats', root).textContent = `${st.count} ${st.count === 1 ? 'upload' : 'uploads'}, ${st.size} in total.`;
    discord(s);
  }
  function discord(s) {
    const m = sample();
    const words = { name: m?.name || 'My clip', site: s.siteName, size: m?.sizeText || '2.4 MB', dimensions: m ? `${m.w} × ${m.h}` : '800 × 450', type: (m?.ext || 'gif').toUpperCase(), date: new Date(m?.created || Date.now()).toISOString().slice(0, 10) };
    const text = (t) => t.replace(/\{(\w+)\}/g, (all, k) => words[k] ?? all).trim();
    const card = $('.discord .card', root);
    card.style.setProperty('--c', s.embedColor);
    $('small', card).textContent = text(s.embedSite);
    $('strong', card).textContent = text(s.embedTitle);
    $('p', card).textContent = text(s.embedText);
    const img = $('img', card);
    img.hidden = !m;
    const src = m && (m.kind === 'gif' ? api.file(m) : api.thumb(m));
    if (m && img.getAttribute('src') !== src) img.src = src;
  }

  async function save(key, value) {
    const was = get()[key];
    if (was === value) return;
    apply({ [key]: value });
    fill();
    try {
      await api.saveSettings({ [key]: value });
    } catch (err) {
      apply({ [key]: was });
      fill();
      toast(err.message, { bad: true });
    }
  }

  const acts = {
    close: () => close(),
    sharex: () => api.downloadSharex(),
    'new-key': async (b) => {
      if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Old ShareX files will stop working. Sure?'; return; }
      await api.newKey();
      delete b.dataset.sure;
      b.textContent = 'Make a new key';
      toast('New key made. Download the ShareX file again.');
    },
    logout: async () => { await api.logout(); location.reload(); },
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.act) return void (async () => acts[b.dataset.act](b))().catch((err) => toast(err.message, { bad: true }));
    const seg = b.closest('.seg');
    if (seg) return void save(seg.dataset.key, b.dataset.value);
    const row = b.closest('.colors');
    if (row) { move(b, [{ transform: 'scale(.7)' }, { transform: 'scale(1)' }], 500, SPRING); save(row.dataset.color, b.dataset.value); }
  });
  root.addEventListener('input', (e) => {
    const row = e.target.closest('.colors');
    if (row) return apply({ [row.dataset.color]: e.target.value }, true), discord({ ...get(), [row.dataset.color]: e.target.value });
    const key = e.target.dataset.text;
    if (key?.startsWith('embed')) discord({ ...get(), [key]: e.target.value });
  });
  root.addEventListener('change', (e) => {
    const row = e.target.closest('.colors');
    if (row) return void save(row.dataset.color, e.target.value);
    const key = e.target.dataset.text;
    if (!key) return;
    let v = e.target.value.trim();
    if (key === 'maxMb') v = Math.round(Number(v));
    if (key === 'publicUrl') v = v.replace(/\/+$/, '');
    save(key, v);
  });
  $('#pass', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.password($('#pass-now', root).value, $('#pass-next', root).value);
      e.target.reset();
      toast('Password changed');
    } catch (err) { toast(err.message, { bad: true }); }
  });

  function open() {
    if (isOpen) return;
    isOpen = true;
    returnTo = document.activeElement;
    root.inert = false;
    shade.hidden = false;
    move(shade, [{ opacity: 0 }, { opacity: 1 }], 240);
    root.classList.add('show');
    document.documentElement.classList.add('locked');
    fill();
    $('[data-act=close]', root).focus({ preventScroll: true });
  }
  async function close() {
    if (!isOpen) return;
    document.activeElement?.blur(); // saves a half-typed box
    isOpen = false;
    root.classList.remove('show');
    root.inert = true;
    document.documentElement.classList.remove('locked');
    move(shade, [{ opacity: 1 }, { opacity: 0 }], 200).onfinish = () => { if (!isOpen) shade.hidden = true; };
    returnTo?.focus({ preventScroll: true });
  }
  shade.addEventListener('click', close);
  addEventListener('keydown', (e) => { if (isOpen && e.key === 'Escape') close(); });
  addEventListener('resize', () => $$('.seg', root).forEach(pill));
  return { open, close, setBase(b) { base = b; }, get isOpen() { return isOpen; } };
}
