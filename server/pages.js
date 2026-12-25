import { settings } from './db.js';

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mb = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);

/* Dark or light text, whichever reads better on the accent color. */
export function onAccent(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#141414' : '#ffffff';
}

const shell = (title, head, body) => {
  const s = settings();
  return `<!doctype html>
<html lang="en" data-theme="${s.theme}" style="--accent:${s.accent};--on-accent:${onAccent(s.accent)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="icon" href="/-/icon.svg">
<link rel="stylesheet" href="/-/share.css">
${head}
</head>
<body>${body}</body>
</html>`;
};

/* The page a shared link opens, including the tags Discord and others read for previews. */
export function sharePage(m, base) {
  const s = settings();
  const file = `${base}/${m.id}.${m.ext}`;
  const thumb = `${base}/-/thumb/${m.id}.webp`;
  const words = { name: m.name, site: s.siteName, size: mb(m.size), dimensions: `${m.w} × ${m.h}`, type: m.ext.toUpperCase(), date: new Date(m.created).toISOString().slice(0, 10) };
  const fill = (template) => template.replace(/\{(\w+)\}/g, (all, key) => words[key] ?? all).trim();
  const tags = [
    ['og:site_name', fill(s.embedSite)], ['og:title', fill(s.embedTitle)], ['og:description', fill(s.embedText)],
    ['og:url', `${base}/${m.id}`],
    ['og:type', m.kind === 'video' ? 'video.other' : 'website'],
    ['og:image', m.kind === 'video' ? thumb : file],
    ...(m.kind === 'video'
      ? [['og:video', file], ['og:video:secure_url', file], ['og:video:type', m.mime], ['og:video:width', m.w], ['og:video:height', m.h]]
      : [['og:image:type', m.mime], ['og:image:width', m.w], ['og:image:height', m.h]]),
  ].filter(([, c]) => c !== '').map(([p, c]) => `<meta property="${p}" content="${esc(c)}">`).join('\n');
  const src = `/${m.id}.${m.ext}`;
  const media = m.kind === 'video'
    ? `<video src="${src}" poster="/-/thumb/${m.id}.webp" width="${m.w}" height="${m.h}" controls autoplay muted loop playsinline></video>`
    : `<a href="${src}"><img src="${src}" width="${m.w}" height="${m.h}" alt="${esc(m.name)}"></a>`;
  return shell(`${m.name} · ${s.siteName}`,
    `<meta name="theme-color" content="${s.embedColor}">
<meta name="twitter:card" content="summary_large_image">
<meta name="robots" content="noindex">
${tags}`,
    `<main style="--ratio:${m.w / m.h};--tint:${m.color || '#888888'}">${media}</main>
<footer><div><strong>${esc(m.name)}</strong><span>${m.w} × ${m.h}, ${mb(m.size)}</span></div>
<a class="btn" href="${src}" download="${esc(m.name)}.${m.ext}">Download</a></footer>`);
}

export const messagePage = (title, text, extra = '') =>
  shell(title, '<meta name="robots" content="noindex">', `<main class="msg"><h1>${esc(title)}</h1><p>${esc(text)}</p>${extra}</main>`);
