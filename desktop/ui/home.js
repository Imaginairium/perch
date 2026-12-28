import { ask, attempt, dress, keycaps, slide, toast } from './common.js';
import { shortcutFrom } from './list.js';
import { GITHUB } from './shared/credits.js';
import { $, $$, calm, esc, icon, OUT } from './shared/ui.js';

let s = await ask('state');
let page = null;
let draft = null, typed = ''; // what you changed but haven't saved, and a webhook link you pasted
let recording = false;

/* ---------- Pages ---------- */
function go(to) {
  if (!s.signedIn) to = 'gate';
  if (page === to) return;
  stopRecording();
  page = to;
  for (const el of $$('main>section')) el.hidden = el.id !== to;
  $('#tabs').hidden = to === 'gate';
  for (const b of $$('#tabs button')) b.setAttribute('aria-pressed', b.dataset.tab === to);
  slide($('#tabs'));
  if (to === 'gate') { $('#sign-in').address.value ||= s.base || ''; $('#sign-in').address.focus(); }
  else ask('tab', to);
  if (to === 'features') { paint(); if (!calm()) form.animate([{ opacity: 0, translate: '0 12px' }, { opacity: 1, translate: '0 0' }], { duration: 280, easing: OUT }); }
}
$('#tabs').addEventListener('click', (e) => { const to = e.target.closest('button')?.dataset.tab; if (to) go(to); });
$('#retry').addEventListener('click', () => ask('retry'));
$('#new').addEventListener('click', () => ask('install'));

/* ---------- Features: nothing changes until you press Save ---------- */
const form = $('#form');
const toggle = (name, label) => `<button type="button" class="switch" role="switch" data-name="${name}" aria-label="${label}"><i></i></button>`;
const seg = (name, options) => `<div class="chips" data-name="${name}" role="group"><i class="pill"></i>${options.map(([v, t]) => `<button type="button" data-value="${v}">${t}</button>`).join('')}</div>`;
const row = (title, text, control) => `<div class="row"><div><b>${title}</b><p>${text}</p></div>${control}</div>`;
const feature = (name, picture, title, text, more) => `<article data-feature="${name}"><div class="head"><span>${icon(picture)}</span><div><h2>${title}</h2><p>${text}</p></div>${toggle(name, title)}</div><div class="more">${more}</div></article>`;
form.innerHTML = `<h1>Features</h1>
${feature('picker', 'files', 'GIF picker', 'Opens your GIFs over any program and pastes the one you pick.',
    row('Shortcut', 'Click, then press the keys you want.', '<button type="button" id="keys"></button>')
    + row('What to paste', 'Just the GIF, or the link with the embed you designed.', seg('paste', [['file', 'GIF'], ['page', 'Embed']]))
    + row('Moving GIFs', 'Automatic plays the small ones. Any GIF plays when you point at it.', seg('play', [['auto', 'Automatic'], ['hover', 'Pointed at'], ['all', 'All']]))
    + row('Favorite new GIFs', 'GIFs you upload with ShareX become favorites in Perch by themselves.', toggle('autoFav', 'Favorite new GIFs')))}
${feature('discord', 'chat', 'Discord channel', 'Sends your GIFs to a Discord channel of yours, where one click on the star adds each to your Discord favorites.',
    row('Webhook link', 'In Discord: Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL. <button type="button" class="text" data-help="webhook">Show me how</button>', '<input id="webhook" type="password" autocomplete="off" spellcheck="false" aria-label="Webhook link">')
    + row('Which GIFs', 'From now on. Send older ones with a right-click in the GIF picker.', seg('discordSend', [['new', 'New ones'], ['fav', 'Perch favorites'], ['ask', 'Only by hand']]))
    + '<p class="status" id="channel-status"></p>')}
${feature('clips', 'play', 'Clip folder', 'Uploads new videos and GIFs from a folder, such as your Medal clips. The files stay where they are.',
    row('Folder', '<span id="folder"></span>', '<button type="button" class="btn quiet" id="choose">Choose</button>')
    + row('Copy the link', 'Each clip’s link is on your clipboard when its upload is done.', toggle('clipsCopy', 'Copy the link'))
    + '<p class="status" id="clips-status"></p>')}
<h2>This app</h2>
${row('Start with Windows', 'So everything above works without opening Perch first.', toggle('startup', 'Start with Windows'))}
<div class="row"><div><b>Signed in</b><p id="base"></p></div><button type="button" class="btn quiet" id="sign-out">Sign out</button></div>
<div class="row"><div><b id="version"></b><p id="update"></p></div><button type="button" class="btn quiet" id="updater"></button></div>
<button type="button" id="github" data-help="github">${GITHUB}Perch on GitHub</button>`;

const changed = () => Boolean(typed) || Object.keys(draft || {}).some((k) => draft[k] !== s.settings[k]);
const say = (el, text) => { if (el.textContent !== text) el.textContent = text; };
function paint() {
  if (page !== 'features') return;
  if (!draft || !changed()) draft = { ...s.settings };
  for (const el of $$('article', form)) el.classList.toggle('on', draft[el.dataset.feature]);
  for (const el of $$('.more', form)) el.inert = !el.parentElement.classList.contains('on');
  for (const el of $$('.chips', form)) {
    for (const b of $$('button', el)) b.setAttribute('aria-pressed', b.dataset.value === draft[el.dataset.name]);
    slide(el);
  }
  for (const el of $$('.switch', form)) el.ariaChecked = draft[el.dataset.name];
  $('#keys').innerHTML = recording ? 'Press the keys…' : keycaps(draft.shortcut);
  $('#keys').classList.toggle('on', recording);
  $('#webhook').placeholder = s.webhook ? `Connected: ${s.webhook}` : 'Paste it here';
  say($('#folder'), draft.clipsFolder || 'None chosen yet');
  say($('#channel-status'), s.settings.discord ? s.channelStatus : '');
  say($('#clips-status'), s.settings.clips ? s.clipsStatus : '');
  say($('#base'), (s.base || '').replace(/^https?:\/\//, ''));
  say($('#version'), `Version ${s.version}`);
  const { state, version } = s.update;
  say($('#update'), { checking: 'Looking for updates…', loading: `Downloading ${version}…`, ready: `${version} is ready. It installs by itself while you’re away.`, newest: 'You have the newest version.', failed: 'Couldn’t look for updates. Trying again later.', off: 'Running from source.', idle: 'Updates install by themselves.' }[state]);
  $('#updater').hidden = !['ready', 'newest', 'failed', 'idle'].includes(state);
  say($('#updater'), state === 'ready' ? 'Restart now' : 'Check');
  $('.save').inert = !changed();
}
function stopRecording() {
  if (!recording) return;
  recording = false;
  ask('recording', false);
  paint();
}
form.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id !== 'keys') stopRecording();
  if (b.dataset.help) return ask('help', b.dataset.help);
  if (b.id === 'keys') { if (recording) return stopRecording(); recording = true; ask('recording', true); }
  else if (b.id === 'sign-out') return attempt('signOut');
  else if (b.id === 'updater') return ask(s.update.state === 'ready' ? 'install' : 'check');
  else if (b.id === 'choose') draft.clipsFolder = await attempt('folder') || draft.clipsFolder;
  else if (b.classList.contains('switch')) draft[b.dataset.name] = !draft[b.dataset.name];
  else if (b.dataset.value) draft[b.parentElement.dataset.name] = b.dataset.value;
  $('#wrong').textContent = '';
  paint();
});
$('#webhook').addEventListener('input', (e) => { typed = e.target.value.trim(); $('#wrong').textContent = ''; $('.save').inert = !changed(); });
addEventListener('keydown', (e) => {
  if (!recording) return;
  e.preventDefault();
  if (e.key === 'Escape') return stopRecording();
  const keys = shortcutFrom(e);
  if (keys) { draft.shortcut = keys; stopRecording(); }
});
const forget = () => { draft = null; typed = ''; $('#webhook').value = ''; $('#wrong').textContent = ''; };
$('#undo').addEventListener('click', () => { forget(); paint(); });
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!changed()) return;
  $('#save').disabled = true;
  try {
    await ask('save', { ...draft, webhook: typed });
    s = await ask('state');
    forget();
    toast('Saved');
  } catch (err) { $('#wrong').textContent = err.message; }
  $('#save').disabled = false;
  paint();
});

/* ---------- Signing in ---------- */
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
  if (!changed()) draft = null;
  s = next;
  dress(s.look);
  const { backgroundColor: bg, color: ink } = getComputedStyle(document.body);
  if (update.last !== bg + ink) { update.last = bg + ink; ask('colors', { bg, ink }); }
  say($('#note'), s.note || NOTE);
  $('#new').hidden = s.update.state !== 'ready';
  if (!s.signedIn) { forget(); go('gate'); }
  else if (page === 'gate' || !page) go('library');
  else paint();
}
window.perch.on('state', update);
window.perch.on('tab', go);
window.perch.on('failed', (on) => { $('#away').hidden = !on; });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => update(s));
new ResizeObserver(() => { for (const el of $$('.chips')) slide(el); }).observe(form);
update(s);
