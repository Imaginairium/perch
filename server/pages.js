import { GITHUB, REPO } from '../web/credits.js';
import { embeds } from '../web/rules.js';
import { look } from '../web/themes.js';
import { asset } from './assets.js';
import { settings } from './db.js';
import { formats } from './media.js';

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mb = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);

const shell = (title, head, body) => {
  const { mode, vars } = look(settings());
  return `<!doctype html>
<html lang="en" data-theme="${mode}" style="${esc(Object.entries(vars).map((v) => v.join(':')).join(';'))}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="icon" href="${asset('icon.svg')}">
<link rel="stylesheet" href="${asset('share.css')}">
${head}
</head>
<body>${body}</body>
</html>`;
};

/* Should Discord show the full embed for this file, or just the picture? */
export const wantsEmbed = (m) => embeds({ ...m, embed: m.embed === null ? null : Boolean(m.embed) }, settings());

/* Fills in {name}, {size} and friends. */
function filler(m, s, base) {
  const words = {
    name: m.name, site: s.siteName, size: mb(m.size), dimensions: `${m.w} × ${m.h}`, width: m.w, height: m.h,
    type: m.ext.toUpperCase(), kind: { image: 'Image', gif: 'GIF', video: 'Video' }[m.kind], id: m.id, opens: m.opens,
    date: new Date(m.created).toISOString().slice(0, 10), time: new Date(m.created).toISOString().slice(11, 16),
    length: m.duration ? `${Math.floor(m.duration / 60)}:${String(Math.floor(m.duration % 60)).padStart(2, '0')}` : '',
    link: `${base}/${m.id}`,
  };
  return (template) => template.replace(/\{(\w+)\}/g, (all, key) => (Object.hasOwn(words, key) ? words[key] : all)).trim();
}

export function oembed(m, base) {
  const s = settings();
  return { version: '1.0', type: 'link', author_name: filler(m, s, base)(s.embedAuthor), author_url: `${base}/${m.id}`, provider_name: filler(m, s, base)(s.embedSite) };
}

/* `copy` is the file Discord should load, which may be a lighter version of the original. */
function previewTags(m, s, base, copy) {
  const file = copy?.light ? `${base}/-/discord/${copy.file}` : `${base}/${m.id}.${m.ext}`;
  const mime = copy?.mime || m.mime;
  // Discord only plays videos from https. Some tunnels don't tell us they use it, so assume it for real domain names.
  const film = file.replace(/^http:(?=\/\/[^/:]+\.[a-z]{2,}\/)/i, 'https:');
  const thumb = `${base}/-/thumb/${m.id}.webp`;
  const video = m.kind === 'video';
  const media = [
    ['og:type', video ? 'video.other' : 'website'],
    ['og:image', video ? thumb : file],
    ...(video
      ? [['og:video', film], ['og:video:url', film], ['og:video:secure_url', film], ['og:video:type', mime], ['og:video:width', m.w], ['og:video:height', m.h]]
      : [['og:image:type', mime], ['og:image:width', m.w], ['og:image:height', m.h]]),
  ];
  const fill = filler(m, s, base);
  const full = wantsEmbed(m);
  const words = full ? [
    ['og:site_name', fill(s.embedSite)], ['og:title', fill(s.embedTitle)], ['og:description', fill(s.embedText)], ['og:url', `${base}/${m.id}`],
    ...(s.embedDate ? [['og:pubdate', new Date(m.created).toISOString()]] : []),
  ] : [];
  const color = s.embedColorFrom === 'image' && /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : s.embedColor;
  return [
    ...[...words, ...media].filter(([, c]) => c !== '').map(([p, c]) => `<meta property="${p}" content="${esc(c)}">`),
    ...(video ? [['card', 'player'], ['player', film], ['player:width', m.w], ['player:height', m.h], ['player:stream', film], ['player:stream:content_type', mime], ['image', thumb]]
      .map(([n, c]) => `<meta name="twitter:${n}" content="${esc(c)}">`) : [`<meta name="twitter:card" content="${full && s.embedImage === 'small' ? 'summary' : 'summary_large_image'}">`]),
    ...(full ? [`<meta name="theme-color" content="${color}">`] : []),
    ...(full && fill(s.embedAuthor) ? [`<link type="application/json+oembed" href="${base}/-/oembed/${m.id}">`] : []),
  ].join('\n');
}

/* The page a shared link opens, including the tags Discord and others read for previews. */
export function sharePage(m, base, copy, play) {
  const s = settings();
  const src = `/${m.id}.${m.ext}`;
  const media = m.kind === 'video'
    ? `<video poster="/-/thumb/${m.id}.webp" width="${m.w}" height="${m.h}" controls autoplay muted loop playsinline>${
      (s.shareVideo === 'quick' ? [play.quick, play.full] : [play.full, play.quick]).filter(Boolean).map((v) => `<source src="${v}">`).join('')}</video>`
    : `<a href="${src}"><img src="${src}" width="${m.w}" height="${m.h}" alt="${esc(m.name)}" fetchpriority="high"></a>`;
  const note = filler(m, s, base)(s.shareText);
  const name = esc(m.name);
  const original = `<a class="btn" href="${src}" download="${name}.${m.ext}">Download</a>`;
  const others = s.shareDownload === 'options' ? formats(m) : [];
  const row = (href, ext, label, hint) => `<a href="${href}" download="${name}.${ext}"><b>${label}</b><span>${hint}</span></a>`;
  const about = { png: 'Full quality', jpg: 'Works everywhere', webp: 'Smaller file', mp4: 'Plays as a video' };
  const download = s.shareDownload === 'off' ? '' : !others.length ? original
    : `<details class="get"><summary class="btn">Download</summary><div>
${row(src, m.ext, `Original ${m.ext.toUpperCase()}`, mb(m.size))}
${others.map((e) => row(`/-/as/${m.id}.${e}`, e, e.toUpperCase(), about[e])).join('\n')}</div></details>`;
  const footer = [
    s.shareInfo ? `<div class="about"><strong>${name}</strong><span>${m.w} × ${m.h}, ${mb(m.size)}</span></div>` : '',
    note ? `<p>${esc(note)}</p>` : '',
    play?.quick ? `<button class="btn quiet" id="quality" type="button" data-full="${play.full}" data-quick="${play.quick}" title="Switch between the best picture and quicker loading">Quality: ${s.shareVideo === 'quick' ? 'quick' : 'full'}</button>` : '',
    s.shareCopy ? '<button class="btn quiet" id="copy" type="button">Copy link</button>' : '',
    download,
    s.shareCredit ? `<a class="credit" href="${REPO}" target="_blank" rel="noopener" title="This site runs on Perch">${GITHUB}Perch</a>` : '',
  ].join('');
  return shell(`${m.name} · ${s.siteName}`, `<meta name="robots" content="noindex">\n${previewTags(m, s, base, copy)}\n<script src="${asset('share.js')}" defer></script>`,
    `${s.shareGlow ? `<div class="glow" style="--tint:${m.color || '#888888'}"><img src="/-/thumb/${m.id}.webp" alt=""></div>` : ''}<main style="--ratio:${m.w / m.h};--tint:${m.color || '#888888'}">${media}</main>\n<footer>${footer}</footer>`);
}

/* What strangers and Discord get for a locked file: no name, no picture. */
export function lockedPage(m, wrong) {
  const s = settings();
  return shell(`Locked file · ${s.siteName}`,
    `<meta name="robots" content="noindex">
<meta property="og:site_name" content="${esc(s.siteName)}"><meta property="og:title" content="Locked file"><meta property="og:description" content="Open the link and type the password to see it.">
<meta name="theme-color" content="${s.embedColor}">`,
    `<main class="msg"><form method="post" action="/${m.id}/unlock" class="${wrong ? 'wrong' : ''}">
<svg class="padlock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="hoop" d="M8 11V7.500a4 4 0 0 1 8 0V11"/><rect x="5" y="11" width="14" height="10" rx="3"/><path d="M12 15v2"/></svg>
<h1>This file is locked</h1><p id="hint" role="${wrong ? 'alert' : 'note'}">${esc(wrong || 'Type the password you were given.')}</p>
<input type="password" name="password" aria-label="Password" aria-describedby="hint" autocomplete="off" required autofocus>
<button class="btn">Unlock</button></form></main>`);
}

export const messagePage = (title, text, extra = '') =>
  shell(title, '<meta name="robots" content="noindex">', `<main class="msg"><h1>${esc(title)}</h1><p>${esc(text)}</p>${extra}</main>`);
