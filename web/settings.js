/* The settings page. Every change saves and shows straight away. */
import * as api from './api.js';
import { FONTS, THEMES } from './themes.js';
import { $, $$, ask, esc, icon, move, SPRING, toast } from './ui.js';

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
    ${field('siteName', 'Site name', '', 'maxlength="40"')}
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
      ${field('embedAuthor', 'Author line', 'Small text above the title. Leave any box empty to hide that line.')}
      ${field('embedSite', 'Site line')}${field('embedTitle', 'Title')}
      ${area('embedText', 'Description', '', 'rows="3" maxlength="500"')}
      <fieldset><legend>Click to add to the box you were typing in</legend><div id="words">${['name', 'size', 'dimensions', 'type', 'kind', 'length', 'date', 'time', 'opens', 'site', 'id', 'link'].map((w) => `<button type="button">{${w}}</button>`).join('')}</div></fieldset>
      ${choice('embedColorFrom', 'Stripe color', [['pick', 'Pick one'], ['image', "Match each file's colors"]])}
      ${swatches('embedColor', 'Color')}
      ${choice('embedImage', 'Picture', [['large', 'Large'], ['small', 'Small, on the side']])}
      ${toggle('embedDate', 'Send the upload date')}
    </div></div>
    <div class="discord" aria-label="Preview"><div class="msg-row"><i></i><div><b>You</b><a></a>
      <div class="card"><div><small class="site"></small><small class="author"></small><strong></strong><p></p></div><img alt=""></div><img class="bare" alt=""></div></div>
      <p class="note">Discord decides the final look. It also remembers a link for about 30 minutes, so test changes with a new upload.</p></div></div>`,
  ['embed', 'embedAuthor', 'embedSite', 'embedTitle', 'embedText', 'embedColor', 'embedColorFrom', 'embedImage', 'embedDate']],
  links: ['Links', () => `
    ${field('publicUrl', 'Public address', 'The address friends use, such as https://i.example.com. Empty means whatever address you upload through.', 'type="url" placeholder="https://"')}
    ${choice('linkTo', 'Copied links open', [['page', 'A page'], ['file', 'Just the file']], 'Links straight to the file never show an embed in Discord.')}
    ${choice('linkStyle', 'New links look like', [['short', 'x7Kp2Qa'], ['words', 'quiet-fox-482'], ['name', 'my-clip-x7Kp'], ['date', '20261225-0835'], ['long', 'Hard to guess']], 'Links you already shared stay the same.')}
    ${field('maxMb', 'Biggest upload, in MB', '', 'type="number" min="1" max="102400"')}
    <h2>The page people see</h2>
    ${choice('shareDownload', 'Download button', [['options', 'With format choices'], ['simple', 'Original only'], ['off', 'Hidden']], 'Format choices: PNG, JPG or WebP for images, and MP4 for GIFs.')}
    ${toggle('shareInfo', 'Show the name and size')}
    ${toggle('shareCopy', 'Show a Copy link button')}
    ${field('shareText', 'Your own line of text', 'You can use {name}, {date}, {opens} and the others from the Discord tab.', 'maxlength="300"')}`,
  ['linkTo', 'linkStyle', 'maxMb', 'shareDownload', 'shareInfo', 'shareCopy', 'shareText']],
  sharex: ['ShareX', () => `<p>Download the setup file and double-click it on your PC. ShareX adds this site as an upload destination, and your link is copied after each upload.</p>
    <button class="btn" data-act="sharex">${icon('down')}<b>Download ShareX file</b></button>
    <p>The file holds your private upload key, so don't share it. If it ever leaks, make a new key and download the file again.</p>
    <button class="btn quiet" data-act="new-key">Make a new key</button>`],
  account: ['Account', () => `<p id="stats"></p>
    <form id="pass"><label class="field"><span>Current password</span><input type="password" id="pass-now" autocomplete="current-password" required></label>
    <label class="field"><span>New password</span><input type="password" id="pass-next" autocomplete="new-password" minlength="8" required></label>
    <button class="btn quiet">Change password</button></form>
    <button class="btn quiet" data-act="logout">Sign out</button>`],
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

export function createSettings(root, { get, defaults, apply, stats, sample, wallName }) {
  let tab = 'look';
  let base = location.origin;
  let version = '';
  let lastBox = null;

  root.innerHTML = `<div class="tools"><h1>Settings</h1><div id="tabs" class="chips" role="group" aria-label="Settings sections"><i class="pill"></i>
    ${Object.entries(TABS).map(([k, [name]]) => `<button type="button" data-tab="${k}">${name}</button>`).join('')}</div></div>
    ${Object.entries(TABS).map(([k, [, body, keys]]) => `<div class="panel stack" data-panel="${k}" hidden>${body()}${keys ? '<button class="text reset" data-act="reset">Reset this tab</button>' : ''}</div>`).join('')}`;

  function fill() {
    const s = get();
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
    for (const i of $$('[data-text]', root)) if (i !== document.activeElement) i.value = s[i.dataset.text];
    for (const i of $$('[data-toggle]', root)) i.checked = s[i.dataset.toggle];
    for (const i of $$('[data-range]', root)) { i.value = s[i.dataset.range]; showRange(i); }
    $('#set-publicUrl', root).placeholder = base;
    const wall = wallName();
    $('#wall p', root).innerHTML = wall ? `<b>Background:</b> ${esc(wall)} <button class="text" data-act="no-wall">Remove</button>` : '<b>Background picture:</b> right-click any image in Files and choose “Use as background”.';
    $('[data-for=backdropDim]', root).hidden = !wall;
    const embed = $('#embed-options', root);
    embed.inert = !s.embed;
    $('[data-for=embedColor]', root).hidden = s.embedColorFrom !== 'pick';
    const st = stats();
    $('#stats', root).textContent = `${st.count} ${st.count === 1 ? 'upload' : 'uploads'}, ${st.size} in total. Perch version ${version}.`;
    discord(s);
  }
  const showRange = (i) => { $('output', i.closest('label')).textContent = i.value + i.dataset.unit; };

  function discord(s) {
    const m = sample();
    const d = new Date(m?.created || Date.now()).toISOString();
    const words = { name: m?.name || 'My clip', site: s.siteName, size: m?.sizeText || '2.4 MB', dimensions: m ? `${m.w} × ${m.h}` : '800 × 450', width: m?.w || 800, height: m?.h || 450,
      type: (m?.ext || 'gif').toUpperCase(), kind: { image: 'Image', gif: 'GIF', video: 'Video' }[m?.kind || 'gif'], id: m?.id || 'x7Kp2Qa', opens: m?.opens || 0, date: d.slice(0, 10), time: d.slice(11, 16),
      length: m?.duration ? `${Math.floor(m.duration / 60)}:${String(Math.floor(m.duration % 60)).padStart(2, '0')}` : '', link: `${s.publicUrl || base}/${m?.id || 'x7Kp2Qa'}` };
    const text = (t) => t.replace(/\{(\w+)\}/g, (all, k) => (Object.hasOwn(words, k) ? words[k] : all)).trim();
    const box = $('.discord', root);
    const card = $('.card', box);
    $('a', box).textContent = words.link;
    card.hidden = !s.embed;
    card.classList.toggle('small', s.embedImage === 'small' && m?.kind !== 'video');
    card.style.setProperty('--c', s.embedColorFrom === 'image' && m ? m.color : s.embedColor);
    $('.site', card).textContent = text(s.embedSite);
    $('.author', card).textContent = text(s.embedAuthor);
    $('strong', card).textContent = text(s.embedTitle);
    $('p', card).textContent = text(s.embedText);
    const src = m && (m.kind === 'gif' ? api.file(m) : api.thumb(m));
    for (const img of $$('img', box)) {
      img.hidden = !m || (img.classList.contains('bare') === s.embed);
      if (m && img.getAttribute('src') !== src) img.src = src;
    }
  }

  async function save(patch) {
    const was = get();
    const changed = Object.keys(patch).filter((k) => was[k] !== patch[k]);
    if (!changed.length) return;
    apply(patch);
    fill();
    try {
      await api.saveSettings(patch);
    } catch (err) {
      apply(Object.fromEntries(changed.map((k) => [k, was[k]])));
      fill();
      toast(err.message, { bad: true });
    }
  }

  const acts = {
    sharex: () => api.downloadSharex(),
    'new-key': async () => {
      if (!(await ask({ title: 'Make a new key?', text: 'ShareX files you already installed will stop working.', ok: 'Make a new key' }))) return;
      await api.newKey();
      toast('New key made. Download the ShareX file again.');
    },
    'no-wall': () => save({ backdrop: '' }),
    reset: async () => {
      const [name, , keys] = TABS[tab];
      if (await ask({ title: `Reset ${name}?`, text: 'Everything on this tab goes back to how it came. Your files and links stay as they are.', ok: 'Reset' })) {
        document.activeElement?.blur();
        save(Object.fromEntries(keys.map((k) => [k, defaults()[k]])));
      }
    },
    logout: async () => { await api.logout(); location.reload(); },
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.act) return void (async () => acts[b.dataset.act](b))().catch((err) => toast(err.message, { bad: true }));
    if (b.dataset.tab) return show(b.dataset.tab);
    if (b.dataset.themePick) {
      const t = THEMES[b.dataset.themePick];
      move(b, [{ transform: 'scale(.92)' }, { transform: 'scale(1)' }], 500, SPRING);
      return void save({ theme: b.dataset.themePick, ...(t && { accent: t[5] }) });
    }
    const seg = b.closest('.seg');
    if (seg) return void save({ [seg.dataset.key]: b.dataset.value });
    const row = b.closest('.colors');
    if (row) { move(b, [{ transform: 'scale(.7)' }, { transform: 'scale(1)' }], 500, SPRING); return void save({ [row.dataset.color]: b.dataset.value }); }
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
    if (row) {
      apply({ [row.dataset.color]: t.value }, true);
      return discord({ ...get(), [row.dataset.color]: t.value });
    }
    if (t.dataset.range) { showRange(t); return apply({ [t.dataset.range]: Number(t.value) }, true); }
    if (t.dataset.text?.startsWith('embed')) discord({ ...get(), [t.dataset.text]: t.value });
  });
  root.addEventListener('focusout', (e) => { // words added by button don't fire "change", so save on leaving too
    const key = e.target.dataset.text;
    if (key?.startsWith('embed')) save({ [key]: e.target.value.trim() });
  });
  root.addEventListener('change', (e) => {
    const { target: t } = e;
    const row = t.closest('.colors');
    if (row) return void save({ [row.dataset.color]: t.value });
    if (t.dataset.toggle) {
      const both = t.dataset.toggle === 'embed' && t.checked && get().linkTo === 'file'; // file links can't show an embed
      if (both) toast('Copied links now open a page, so the embed can show');
      return void save({ [t.dataset.toggle]: t.checked, ...(both && { linkTo: 'page' }) });
    }
    if (t.dataset.range) return void save({ [t.dataset.range]: Number(t.value) });
    const key = t.dataset.text;
    if (!key) return;
    let v = t.value.trim();
    if (key === 'maxMb') v = Math.round(Number(v));
    if (key === 'publicUrl') v = v.replace(/\/+$/, '');
    save({ [key]: v });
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

  function show(next = tab) {
    const moved = next !== tab;
    tab = next;
    fill();
    if (moved) {
      scrollTo({ top: 0 });
      move($(`[data-panel=${tab}]`, root), [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], 460);
    }
  }
  return { show, setInfo(b, v) { base = b; version = v; } };
}
