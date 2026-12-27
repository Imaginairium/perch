/* The settings page. Changes show straight away as a preview, and nothing is kept until Save. */
import * as api from './api.js';
import { embeds, forPasting } from './rules.js';
import { createStorage, storageBody } from './storage.js';
import { APP_SOURCE, BUILT_WITH, GITHUB, INSPIRED_BY, REPO } from './credits.js';
import { FONTS, THEMES } from './themes.js';
import { $, $$, ask, copy, esc, icon, move, reveal, SPRING, toast } from './ui.js';

const COLORS = ['#ff5c6c', '#ff8a3d', '#f2c230', '#3ecf8e', '#2fb8d8', '#4b7bff', '#a879ff', '#e06be0', '#8d8d93'];
const PICTURES = { auto: ['Match device', '#f4f4f2', '#1d1d1f', '#ff5c6c'], light: ['Light', '#f4f4f2', '#ffffff', '#ff5c6c'], dark: ['Dark', '#121213', '#1d1d1f', '#ff5c6c'] };

const choice = (key, label, options, hint = '') => `<fieldset><legend>${label}</legend><div class="seg" data-key="${key}">
  <i class="pill"></i>${options.map(([v, t]) => `<button type="button" data-value="${v}">${t}</button>`).join('')}</div>${hint && `<small>${hint}</small>`}</fieldset>`;
const field = (key, label, hint = '', attrs = '') => `<label class="field"><span>${label}</span>
  <input id="set-${key}" data-text="${key}" ${attrs}>${hint && `<small>${hint}</small>`}</label>`;
const area = (key, label, hint = '', attrs = '') => `<label class="field"><span>${label}</span>
  <textarea id="set-${key}" data-text="${key}" ${attrs}></textarea>${hint && `<small>${hint}</small>`}</label>`;
const swatches = (key, label, list = COLORS) => `<fieldset data-for="${key}"><legend>${label}</legend><div class="colors" data-color="${key}">
  ${list.map((c) => `<button type="button" data-value="${c}" style="--c:${c}" aria-label="${c}"></button>`).join('')}
  <label class="any" title="Any color"><input type="color" id="any-${key}" aria-label="Any color"></label></div></fieldset>`;
const toggle = (key, label, hint = '') => `<label class="toggle"><span>${label}${hint && `<small>${hint}</small>`}</span>
  <input type="checkbox" role="switch" id="set-${key}" data-toggle="${key}"><i></i></label>`;
const range = (key, label, max, unit) => `<label class="field" data-for="${key}"><span>${label} <output></output></span>
  <input type="range" id="set-${key}" data-range="${key}" data-unit="${unit}" min="0" max="${max}"></label>`;

/* Each tab: name, what it holds, and the settings its Reset button puts back. */
const TABS = {
  look: ['Look', () => `
    <fieldset><legend>Theme</legend><div id="themes">${[...Object.entries(PICTURES), ...Object.entries(THEMES).map(([k, [n, , bg, panel, , accent]]) => [k, [n, bg, panel, accent]]), ['custom', ['Your own', 'var(--c-bg)', 'var(--c-panel)', 'var(--accent)']]]
      .map(([k, [n, bg, panel, accent]]) => `<button type="button" data-theme-pick="${k}"><i style="background:${bg}"><i style="background:${panel}"></i><i style="background:${accent}"></i></i><span>${n}</span></button>`).join('')}</div></fieldset>
    <div id="own" class="pair">${swatches('bgColor', 'Background', [])}${swatches('panelColor', 'Panels', [])}${swatches('textColor', 'Text', [])}</div>
    ${swatches('accent', 'Accent color')}
    ${field('siteName', 'Site name', '', 'maxlength="40" required')}
    ${choice('font', 'Font', Object.entries(FONTS).map(([k, [n]]) => [k, n]))}
    ${choice('corners', 'Corners', [['sharp', 'Sharp'], ['soft', 'Soft'], ['round', 'Round']])}
    ${choice('motion', 'Animations', [['full', 'Full'], ['quick', 'Quick'], ['calm', 'Off']])}
    <div id="wall"><p></p>${range('backdropDim', 'Dim the background', 95, '%')}</div>
    ${area('customCss', 'Custom CSS', 'For anything the options miss. If it ever breaks the page, open this site with <b>?safe</b> at the end of the address and it is skipped.', 'rows="4" maxlength="20000" spellcheck="false" class="code"')}`,
  ['theme', 'accent', 'bgColor', 'panelColor', 'textColor', 'font', 'corners', 'motion', 'backdrop', 'backdropDim', 'customCss', 'siteName']],
  layout: ['Layout', () => `
    ${choice('nav', 'Menu', [['side', 'Sidebar'], ['icons', 'Slim sidebar'], ['top', 'Top bar']], 'Phones always get a bar at the bottom.')}
    ${choice('startPage', 'Open on', [['home', 'Home'], ['files', 'Files']])}
    ${choice('view', 'Show files as', [['rows', 'Photo rows'], ['squares', 'Cards'], ['table', 'Table']])}
    ${choice('density', 'Preview size', [['small', 'Small'], ['cozy', 'Medium'], ['large', 'Large'], ['huge', 'Huge']])}
    ${range('gap', 'Space between files', 32, ' px')}
    ${choice('names', 'File names', [['hover', 'On hover'], ['always', 'Always'], ['never', 'Never']])}
    ${choice('onClick', 'Clicking a file', [['open', 'Opens it'], ['copy', 'Copies its link']])}
    ${toggle('groupDays', 'Group by day', 'Only when sorted by date')}
    ${toggle('hoverPlay', 'Play GIFs and videos on hover')}`,
  ['nav', 'startPage', 'view', 'density', 'gap', 'names', 'onClick', 'groupDays', 'hoverPlay']],
  discord: ['Discord', () => `<div class="split"><div class="stack">
    ${toggle('embed', 'Show an embed', 'Off: your link shows just the picture, GIF or video. You can also right-click one file to change only that one.')}
    <div id="embed-options" class="stack">
      ${choice('embedFor', 'Which files get it', [['all', 'Everything'], ['video', 'Only videos']], 'Only videos: images and GIFs show as just the picture.')}
      ${field('embedAuthor', 'Author line', 'Small text above the title. Leave any box empty to hide that line.')}
      ${field('embedSite', 'Site line')}${field('embedTitle', 'Title')}
      ${area('embedText', 'Description', '', 'rows="3" maxlength="500"')}
      <fieldset><legend>Click to add to the box you were typing in</legend><div id="words">${['name', 'size', 'dimensions', 'type', 'kind', 'length', 'date', 'time', 'opens', 'site', 'id', 'link'].map((w) => `<button type="button">{${w}}</button>`).join('')}</div></fieldset>
      ${choice('embedColorFrom', 'Stripe color', [['pick', 'Pick one'], ['image', "Match each file's colors"]])}
      ${swatches('embedColor', 'Color')}
      ${choice('embedImage', 'Picture', [['large', 'Large'], ['small', 'Small, on the side']])}
      ${toggle('embedDate', 'Send the upload date')}
    </div>
    ${toggle('fastPreviews', 'Load faster in Discord', 'Sends Discord a lighter copy of big images and GIFs. Your originals stay untouched, and the page still shows them.')}
    ${choice('discordQuality', 'Quality in Discord', [['auto', 'Automatic'], ['fast', 'Fast'], ['balanced', 'Balanced'], ['best', 'Best']], 'Smaller videos appear sooner, because Discord downloads them from your home first. Automatic picks a size that fits your internet speed. Fast is up to 720p, Balanced 1080p and Best 1440p. After a change, your older files are redone in the background.')}
    ${choice('videoLink', 'Copied video links', [['plain', 'Normal'], ['name', 'Show the name'], ['hidden', 'Hide the link']], 'Discord always shows the address above a video. The last two copy it in a form that Discord shows as a name, or as a blank line. Paste those only in Discord: other apps and your browser show brackets.')}</div>
    <div class="discord" aria-label="Preview"><div class="msg-row"><i></i><div><b>You</b><a></a>
      <div class="card"><div><small class="site"></small><small class="author"></small><strong></strong><p></p></div><img alt=""></div><img class="bare" alt=""></div></div>
      <p class="note">Discord decides the final look. It also remembers a link for about 30 minutes, so test changes with a new upload.</p></div></div>`,
  ['embed', 'embedFor', 'embedAuthor', 'embedSite', 'embedTitle', 'embedText', 'embedColor', 'embedColorFrom', 'embedImage', 'embedDate', 'fastPreviews', 'discordQuality', 'videoLink']],
  links: ['Links', () => `
    ${field('publicUrl', 'Public address', 'The address friends use, such as https://i.example.com. Empty means whatever address you upload through. Discord only plays videos from https addresses.', 'type="url" placeholder="https://" pattern="https?:\\/\\/[^\\s\\/?#]+\\/*" title="Just the start of the address, such as https://i.example.com"')}
    ${choice('linkTo', 'Copied links open', [['page', 'A page'], ['file', 'Just the file']], 'Links straight to the file never show an embed in Discord.')}
    ${choice('linkStyle', 'New links look like', [['short', 'x7Kp2Qa'], ['words', 'quiet-fox-482'], ['name', 'my-clip-x7Kp'], ['date', '20261225-0835'], ['long', 'Hard to guess']], 'Links you already shared stay the same.')}
    ${field('maxMb', 'Biggest upload, in MB', '', 'type="number" min="1" max="102400" step="1" required')}
    <h2>The page people see</h2>
    ${choice('shareDownload', 'Download button', [['options', 'With format choices'], ['simple', 'Original only'], ['off', 'Hidden']], 'Format choices: PNG, JPG or WebP for images, and MP4 for GIFs.')}
    ${choice('shareVideo', 'Videos play', [['full', 'In full quality'], ['quick', 'In the quicker version']], 'People can switch while watching, if Discord needed a smaller version. Downloads are always the original.')}
    ${toggle('shareInfo', 'Show the name and size')}
    ${toggle('shareCopy', 'Show a Copy link button')}
    ${toggle('shareGlow', 'Soft glow around the picture')}
    ${toggle('shareCredit', 'Show the Perch credit', 'A small link to the project on GitHub.')}
    ${field('shareText', 'Your own line of text', 'You can use {name}, {date}, {opens} and the others from the Discord tab.', 'maxlength="300"')}`,
  ['linkTo', 'linkStyle', 'maxMb', 'shareVideo', 'shareDownload', 'shareInfo', 'shareCopy', 'shareGlow', 'shareCredit', 'shareText']],
  storage: ['Storage', () => `${storageBody}
    ${field('trashDays', 'Keep deleted files for, in days', 'Their links stop working right away. After this they are erased for good.', 'type="number" min="1" max="90" step="1" required')}`,
  ['trashDays']],
  sharex: ['ShareX', () => `<p>Download the setup file and double-click it on your PC. ShareX adds this site as an upload destination, and your link is copied after each upload.</p>
    <button class="btn" data-act="sharex">${icon('down')}<b>Download ShareX file</b></button>
    <button class="btn quiet" data-act="sharex-links">${icon('down')}<b>Download file for short links</b></button>
    <p>The second file is optional. It adds this site as a URL shortener. In ShareX, choose it under Destinations → URL shortener.</p>
    <p>Each file holds your private upload key, so don't share them. If one ever leaks, make a new key and download them again.</p>
    <button class="btn quiet" data-act="new-key">Make a new key</button>`],
  account: ['Account', () => `<p id="stats"></p>
    <form id="pass"><label class="field"><span>Current password</span><input type="password" id="pass-now" autocomplete="current-password" required></label>
    <label class="field"><span>New password</span><input type="password" id="pass-next" autocomplete="new-password" minlength="8" required></label>
    <button class="btn quiet">Change password</button></form>
    <button class="btn quiet" data-act="logout">Sign out</button>
    <h2>Your devices</h2><p>In a Perch app, sign in with this site's address and your password. Changing your password signs every device out.</p>
    <ul id="phones" class="files"></ul>
    <h2>iPhone app</h2><p>It backs up your camera roll to a private library here.</p>
    <p>To install the app and get its updates, add this source in FlareStore, or in any app that reads AltStore sources:</p>
    <button class="btn quiet" data-act="app-source">${icon('copy')}<b>Copy source address</b></button>`],
  about: ['About', () => `<div class="hero"><img src="-/icon.svg" width="92" height="92" alt=""><div><h2>Perch</h2><p id="version"></p>
      <a class="btn" href="${REPO}" target="_blank" rel="noopener">${GITHUB}<b>See it on GitHub</b></a></div></div>
    <p>A home for your images, GIFs and videos, made by <a href="https://github.com/Imaginairium" target="_blank" rel="noopener">Imaginairium</a> with Claude.</p>
    <h2>Built with</h2><ul class="tiles">${BUILT_WITH.map(([n, url, what]) => `<li><a href="${url}" target="_blank" rel="noopener"><b>${n}</b><span>${what}</span></a></li>`).join('')}</ul>
    <h2>Inspired by</h2><ul class="tiles">${INSPIRED_BY.map(([n, url]) => `<li><a href="${url}" target="_blank" rel="noopener"><b>${n}</b><span>${url.replace('https://', '')}</span></a></li>`).join('')}</ul>`],
};

export function slidePill(group) {
  const on = $('[aria-pressed=true], [aria-current=page]', group);
  const p = $('.pill', group);
  p.style.opacity = on && on.offsetWidth ? 1 : 0;
  if (!on || !on.offsetWidth) return;
  p.style.transform = `translate(${on.offsetLeft}px,${on.offsetTop}px)`;
  p.style.width = `${on.offsetWidth}px`;
  p.style.height = `${on.offsetHeight}px`;
}

export function createSettings(root, { get, defaults, apply, stats, sample, wallName, onRestore }) {
  let tab = 'look';
  let base = location.origin;
  let version = '';
  let lastBox = null;

  root.innerHTML = `<div class="tools"><h1>Settings</h1><div id="tabs" class="chips" role="group" aria-label="Settings sections"><i class="pill"></i>
    ${Object.entries(TABS).map(([k, [name]]) => `<button type="button" data-tab="${k}">${name}</button>`).join('')}</div></div>
    ${Object.entries(TABS).map(([k, [, body, keys]]) => `<div class="panel stack" data-panel="${k}" hidden>${body()}${keys ? '<button class="text reset" data-act="reset">Reset this tab</button>' : ''}</div>`).join('')}
    <div id="unsaved" role="region" aria-label="Unsaved changes" inert><button class="text" data-act="review"></button><button class="btn quiet" data-act="discard">Discard</button><button class="btn" data-act="save">Save</button></div>`;

  /* What was changed but not saved yet. */
  let draft = {};
  const now = () => ({ ...get(), ...draft });
  const dirty = () => Object.keys(draft).length > 0;
  function stage(patch) {
    for (const [k, v] of Object.entries(patch)) if (v === get()[k]) delete draft[k]; else draft[k] = v;
    apply(draft, true);
    fill();
  }
  function showBar() {
    const n = Object.keys(draft).length;
    const bar = $('#unsaved', root);
    if (n) $('[data-act=review]', bar).textContent = n === 1 ? '1 unsaved change' : `${n} unsaved changes`;
    bar.classList.toggle('show', n > 0);
    bar.inert = !n;
    document.documentElement.classList.toggle('unsaved', n > 0);
  }
  async function saveDraft() {
    if (!dirty()) return true;
    const wrong = $$('[data-text]', root).find((i) => i.dataset.text in draft && !i.checkValidity());
    if (wrong) {
      show(wrong.closest('.panel').dataset.panel);
      wrong.reportValidity();
      return false;
    }
    const patch = { ...draft };
    for (const k of Object.keys(patch)) if (typeof patch[k] === 'string') patch[k] = patch[k].trim();
    if ('publicUrl' in patch) patch.publicUrl = patch.publicUrl.replace(/\/+$/, '');
    const button = $('[data-act=save]', root);
    button.disabled = true;
    try {
      await api.saveSettings(patch);
    } catch (err) {
      toast(`Nothing was saved. ${err.message}`, { bad: true, ms: 6000 });
      return false;
    } finally { button.disabled = false; }
    for (const k of Object.keys(patch)) if (String(draft[k]).trim() === String(patch[k]) || k === 'publicUrl') delete draft[k]; // keeps anything typed meanwhile
    apply(patch);
    if (dirty()) apply(draft, true);
    fill(true);
    toast('Settings saved');
    return true;
  }
  function discard() {
    draft = {};
    apply({}, true);
    fill(true);
  }

  /* The review list: every change, from what to what. */
  const labelOf = (key) => {
    if (key === 'theme') return 'Theme';
    if (key === 'backdrop') return 'Background picture';
    const el = $(`[data-key=${key}],[data-color=${key}],[data-toggle=${key}],[data-range=${key}],[data-text=${key}]`, root);
    const text = el.closest('fieldset') && !el.dataset.text ? $('legend', el.closest('fieldset')) : $('span', el.closest('label'));
    return text.firstChild.textContent.trim();
  };
  const valueOf = (key, v) => {
    if (key === 'theme') return esc((THEMES[v] || PICTURES[v] || ['Your own'])[0]);
    if (key === 'backdrop') return v ? 'Set' : 'None';
    if (typeof v === 'boolean') return v ? 'On' : 'Off';
    if ($(`[data-color=${key}]`, root)) return `<i class="chip" style="background:${esc(v)}"></i>${esc(v)}`;
    if ($(`[data-key=${key}]`, root)) return esc($(`[data-key=${key}] [data-value="${v}"]`, root)?.textContent || v);
    const unit = $(`[data-range=${key}]`, root)?.dataset.unit;
    if (unit) return esc(v + unit);
    const t = String(v).trim();
    return t ? esc(t.length > 90 ? `${t.slice(0, 90)}…` : t) : '<em>empty</em>';
  };
  async function review() {
    const rows = Object.keys(draft).map((k) => `<li><b>${esc(labelOf(k))}</b><span>${valueOf(k, get()[k])}</span><span>${valueOf(k, draft[k])}</span></li>`).join('');
    const answer = await ask({ title: 'Unsaved changes', body: `<ul class="changes"><li><b></b><span>Now</span><span>After saving</span></li>${rows}</ul>`, ok: 'Save', other: 'Discard', no: 'Keep editing' });
    if (answer === true) return saveDraft();
    if (answer) discard();
    return Boolean(answer);
  }

  function fill(force) {
    const s = now();
    showBar();
    $$('#tabs button', root).forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === tab));
    slidePill($('#tabs', root));
    $$('.panel', root).forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    for (const seg of $$('.seg', root)) {
      $$('button', seg).forEach((b) => b.setAttribute('aria-pressed', b.dataset.value === s[seg.dataset.key]));
      slidePill(seg);
    }
    for (const row of $$('.colors', root)) {
      const v = s[row.dataset.color];
      const buttons = $$('button', row);
      buttons.forEach((b) => b.setAttribute('aria-pressed', b.dataset.value === v));
      $('input', row).value = v;
      $('.any', row).classList.toggle('on', !buttons.some((b) => b.dataset.value === v));
      if (!buttons.length) $('.any', row).style.setProperty('--c', v);
    }
    $$('[data-theme-pick]', root).forEach((b) => b.setAttribute('aria-pressed', b.dataset.themePick === s.theme));
    $('#themes', root).style.cssText = `--c-bg:${s.bgColor};--c-panel:${s.panelColor}`;
    $('#own', root).hidden = s.theme !== 'custom';
    for (const i of $$('[data-text]', root)) if (force || i !== document.activeElement) i.value = s[i.dataset.text];
    for (const i of $$('[data-toggle]', root)) i.checked = s[i.dataset.toggle];
    for (const i of $$('[data-range]', root)) { i.value = s[i.dataset.range]; showRange(i); }
    $('#set-publicUrl', root).placeholder = base;
    const wall = wallName(now().backdrop);
    $('#wall p', root).innerHTML = wall ? `<b>Background:</b> ${esc(wall)} <button class="text" data-act="no-wall">Remove</button>` : '<b>Background picture:</b> right-click any image in Files and choose “Use as background”.';
    $('[data-for=backdropDim]', root).hidden = !wall;
    const embed = $('#embed-options', root);
    embed.inert = !s.embed;
    $('[data-for=embedColor]', root).hidden = s.embedColorFrom !== 'pick';
    const st = stats();
    $('#stats', root).textContent = `${st.count} ${st.count === 1 ? 'upload' : 'uploads'}, ${st.size} in total.`;
    $('#version', root).textContent = `Version ${version}`;
    discord(s);
  }
  const showRange = (i) => { $('output', i.closest('label')).textContent = i.value + i.dataset.unit; };

  function discord(s) {
    const m = sample(s.embed && s.embedFor === 'video' ? 'video' : 'gif');
    const full = m ? embeds({ ...m, embed: null }, s) : s.embed;
    const d = new Date(m?.created || Date.now()).toISOString();
    const words = { name: m?.name || 'My clip', site: s.siteName, size: m?.sizeText || '2.4 MB', dimensions: m ? `${m.w} × ${m.h}` : '800 × 450', width: m?.w || 800, height: m?.h || 450,
      type: (m?.ext || 'gif').toUpperCase(), kind: { image: 'Image', gif: 'GIF', video: 'Video' }[m?.kind || 'gif'], id: m?.id || 'x7Kp2Qa', opens: m?.opens || 0, date: d.slice(0, 10), time: d.slice(11, 16),
      length: m?.duration ? `${Math.floor(m.duration / 60)}:${String(Math.floor(m.duration % 60)).padStart(2, '0')}` : '', link: `${s.publicUrl || base}/${m?.id || 'x7Kp2Qa'}` };
    const text = (t) => t.replace(/\{(\w+)\}/g, (all, k) => (Object.hasOwn(words, k) ? words[k] : all)).trim();
    const box = $('.discord', root);
    const card = $('.card', box);
    const pasted = m ? forPasting(m, words.link, s) : words.link;
    $('a', box).textContent = pasted === words.link ? pasted : pasted.slice(1, pasted.indexOf(']('));
    card.hidden = !full;
    card.classList.toggle('small', s.embedImage === 'small' && m?.kind !== 'video');
    card.style.setProperty('--c', s.embedColorFrom === 'image' && m ? m.color : s.embedColor);
    $('.site', card).textContent = text(s.embedSite);
    $('.author', card).textContent = text(s.embedAuthor);
    $('strong', card).textContent = text(s.embedTitle);
    $('p', card).textContent = text(s.embedText);
    const src = m && (m.kind === 'gif' ? api.file(m) : api.thumb(m));
    for (const img of $$('img', box)) {
      img.hidden = !m || (img.classList.contains('bare') === full);
      if (m && img.getAttribute('src') !== src) img.src = src;
    }
  }

  const acts = {
    save: saveDraft,
    discard,
    review,
    sharex: () => api.downloadSharex(),
    'sharex-links': () => api.downloadSharex(true),
    'new-key': async () => {
      if (!(await ask({ title: 'Make a new key?', text: 'ShareX files you already installed will stop working.', ok: 'Make a new key' }))) return;
      await api.newKey();
      toast('New key made. Download the ShareX file again.');
    },
    'app-source': () => copy(APP_SOURCE, 'Source address copied'),
    'drop-phone': async (b) => {
      if (!(await ask({ title: `Sign out ${b.dataset.name}?`, text: 'It stops backing up until you sign in on it again. Photos already here stay.', ok: 'Sign out', bad: true }))) return;
      await api.removeDevice(b.dataset.id);
      await phones();
    },
    'no-wall': () => stage({ backdrop: '' }),
    reset: () => {
      const [name, , keys] = TABS[tab];
      document.activeElement?.blur();
      stage(Object.fromEntries(keys.map((k) => [k, defaults()[k]])));
      toast(keys.some((k) => k in draft) ? `${name} is back to how it came. Press Save to keep that.` : `${name} already has its original settings`);
    },
    logout: async () => {
      if (dirty() && !(await review())) return;
      await api.logout(); location.reload();
    },
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.act) return void (async () => acts[b.dataset.act](b))().catch((err) => toast(err.message, { bad: true }));
    if (b.dataset.tab) return show(b.dataset.tab);
    if (b.dataset.themePick) {
      const t = THEMES[b.dataset.themePick];
      const r = b.getBoundingClientRect();
      return void reveal(r.left + r.width / 2, r.top + 35, () => stage({ theme: b.dataset.themePick, ...(t && { accent: t[5] }) }));
    }
    const seg = b.closest('.seg');
    if (seg) return void stage({ [seg.dataset.key]: b.dataset.value });
    const row = b.closest('.colors');
    if (row) { move(b, [{ transform: 'scale(.7)' }, { transform: 'scale(1)' }], 500, SPRING); return void stage({ [row.dataset.color]: b.dataset.value }); }
    if (b.closest('#words')) {
      const box = lastBox || $('#set-embedText', root);
      box.focus();
      const glued = /\S$/.test(box.value.slice(0, box.selectionStart));
      box.setRangeText((glued ? ' ' : '') + b.textContent, box.selectionStart, box.selectionEnd, 'end');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  root.addEventListener('focusin', (e) => { if (e.target.dataset.text?.startsWith('embed')) lastBox = e.target; });
  root.addEventListener('input', (e) => {
    const { target: t } = e;
    const row = t.closest('.colors');
    if (row) return stage({ [row.dataset.color]: t.value });
    if (t.dataset.range) return stage({ [t.dataset.range]: Number(t.value) });
    if (t.dataset.toggle) {
      const both = t.dataset.toggle === 'embed' && t.checked && now().linkTo === 'file'; // file links can't show an embed
      if (both) toast('Copied links will open a page, so the embed can show');
      return stage({ [t.dataset.toggle]: t.checked, ...(both && { linkTo: 'page' }) });
    }
    if (t.dataset.text) stage({ [t.dataset.text]: ['maxMb', 'trashDays'].includes(t.dataset.text) ? Number(t.value) : t.value });
  });
  addEventListener('keydown', (e) => {
    if (root.hidden || e.key !== 's' || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (!document.querySelector('dialog[open]')) saveDraft();
  });
  $('#pass', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.password($('#pass-now', root).value, $('#pass-next', root).value);
      e.target.reset();
      toast('Password changed');
    } catch (err) { toast(err.message, { bad: true }); }
  });
  addEventListener('resize', () => { if (!root.hidden) $$('.seg, #tabs', root).forEach(slidePill); });

  async function phones() {
    const list = await api.devices();
    $('#phones', root).innerHTML = list.map((d) => `<li><span class="grow"><b>${esc(d.name)}</b><small>Last here ${esc(new Date(d.seen).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}</small></span>
      <button class="btn quiet" data-act="drop-phone" data-id="${esc(d.id)}" data-name="${esc(d.name)}">Sign out</button></li>`).join('') || '<li class="none">No device is signed in.</li>';
  }
  const storage = createStorage($('[data-panel=storage]', root), { onRestore });
  function show(next = tab) {
    const moved = next !== tab;
    tab = next;
    fill();
    if (tab === 'storage') storage.refresh();
    if (tab === 'account') phones().catch((err) => toast(err.message, { bad: true }));
    if (moved) {
      scrollTo({ top: 0 });
      move($(`[data-panel=${tab}]`, root), [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], 460);
    }
  }
  return { show, dirty, leave: review, setInfo(b, v) { base = b; version = v; } };
}
