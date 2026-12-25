import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import serveStatic from '@fastify/static';
import { randomUUID } from 'node:crypto';
import { createWriteStream, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import * as auth from './auth.js';
import { COPIES, DATA, DEFAULTS, FILES, kv, newKey, saveSettings, settings, THUMBS, TMP } from './db.js';
import * as media from './media.js';
import { lockedPage, messagePage, oembed, sharePage, wantsEmbed } from './pages.js';

const root = path.join(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json')));
/* What the sign-in page may know, so it matches your theme. */
const PUBLIC_LOOK = ['siteName', 'accent', 'theme', 'bgColor', 'panelColor', 'textColor', 'font', 'corners', 'motion'];
const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'warn' }, requestTimeout: 0, routerOptions: { maxParamLength: 200 } });

await app.register(multipart);
await app.register(serveStatic, { root: path.join(root, 'web'), prefix: '/-/', cacheControl: false, index: false });

const CSP = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
app.addHook('onSend', async (req, reply) => {
  reply.header('x-content-type-options', 'nosniff');
  reply.header('referrer-policy', 'same-origin');
  if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-cache'); // so an update never mixes old and new page files
  if (!reply.hasHeader('content-security-policy')) reply.header('content-security-policy', CSP);
});
app.setErrorHandler((err, req, reply) => {
  const code = err.statusCode || 500;
  if (code >= 500) req.log.error(err);
  reply.code(code).send({ error: code >= 500 ? 'Something went wrong on the server' : err.message });
});

/* The address links should use: the one from Settings, or wherever this request came from. */
function baseUrl(req) {
  const fixed = settings().publicUrl;
  if (fixed) return fixed;
  const proto = (req.headers['x-forwarded-proto'] || req.protocol).split(',')[0].trim();
  return `${proto === 'https' ? 'https' : 'http'}://${req.headers.host}`;
}
const withLinks = (m, req) => {
  const base = baseUrl(req);
  const page = `${base}/${m.id}`;
  const file = `${page}.${m.ext}`;
  return {
    url: settings().linkTo === 'file' ? file : page,
    page, file,
    thumbnail: `${base}/-/thumb/${m.id}.webp`,
    delete: `${base}/delete/${m.id}/${m.delete_key}`,
  };
};

/* Live updates: every open gallery hears about new, changed and removed items. */
const listeners = new Set();
const tell = (type, data) => {
  for (const res of listeners) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
};
setInterval(() => { for (const res of listeners) res.write(': still here\n\n'); }, 25000).unref();

/* ---------- Website ---------- */
app.get('/', (req, reply) => reply.header('cache-control', 'no-cache').sendFile('index.html'));
app.get('/-/font.woff2', (req, reply) =>
  reply.header('cache-control', 'public, max-age=31536000, immutable')
    .sendFile('onest-latin-wght-normal.woff2', path.join(root, 'node_modules/@fontsource-variable/onest/files')));
app.get('/robots.txt', (req, reply) => reply.type('text/plain').send('User-agent: *\nDisallow: /\n'));
app.get('/health', () => ({ ok: true }));

/* ---------- Sign in ---------- */
app.get('/api/me', (req) => {
  const s = settings();
  const owner = auth.isOwner(req);
  return {
    state: !auth.hasPassword() ? 'setup' : owner ? 'in' : 'out',
    settings: owner ? s : Object.fromEntries(PUBLIC_LOOK.map((k) => [k, s[k]])),
    ...(owner && { version, defaults: DEFAULTS }),
    base: baseUrl(req),
  };
});
let settingUp = false;
app.post('/api/setup', async (req, reply) => {
  if (settingUp || auth.hasPassword()) return reply.code(409).send({ error: 'Already set up. Sign in instead.' });
  settingUp = true;
  try { await auth.setPassword(req.body?.password); } finally { settingUp = false; }
  auth.signIn(req, reply);
  return { ok: true };
});
app.post('/api/login', async (req, reply) => {
  if (auth.tooManyTries(req.ip)) return reply.code(429).send({ error: 'Too many tries. Wait five minutes and try again.' });
  auth.countFail(req.ip); // counted first, so parallel guesses can't slip through
  if (!(await auth.checkPassword(req.body?.password))) return reply.code(401).send({ error: "That password isn't right" });
  auth.clearFails(req.ip);
  auth.signIn(req, reply);
  return { ok: true };
});

/* ---------- Uploads ---------- */
app.post('/api/upload', { preHandler: auth.uploader }, async (req, reply) => {
  const limit = settings().maxMb * 1024 * 1024;
  let item;
  for await (const part of req.files({ limits: { fileSize: limit, files: 1 } })) {
    const tmp = path.join(TMP, randomUUID());
    try {
      await pipeline(part.file, createWriteStream(tmp));
      if (part.file.truncated) return reply.code(413).send({ error: `That file is over the ${settings().maxMb} MB limit` });
      item = await media.addMedia(tmp, part.filename);
    } finally {
      await rm(tmp, { force: true });
    }
  }
  if (!item) return reply.code(400).send({ error: 'No file was sent' });
  tell('add', media.publicItem(item));
  return { ...withLinks(item, req), item: media.publicItem(item) };
});

/* The delete link ShareX keeps. Opening it asks first, so link previews can't delete anything. */
const byDeleteKey = (req) => {
  const m = media.getLive(req.params.id);
  return m && auth.same(m.delete_key, req.params.key) ? m : null;
};
app.get('/delete/:id/:key', (req, reply) => {
  reply.type('text/html');
  const m = byDeleteKey(req);
  if (!m) return reply.code(404).send(messagePage('Nothing to delete', 'This upload is already gone.'));
  return messagePage(`Delete ${m.name}?`, 'Its link will stop working right away.', '<form method="post"><button class="btn">Delete</button></form>');
});
app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 4096 }, (req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body))));
app.post('/delete/:id/:key', (req, reply) => {
  reply.type('text/html');
  const m = byDeleteKey(req);
  if (!m) return reply.code(404).send(messagePage('Nothing to delete', 'This upload is already gone.'));
  media.setDeleted(m.id, true);
  tell('remove', { ids: [m.id] });
  return messagePage('Deleted', `${m.name} is gone.`);
});

/* ---------- Everything the signed-in gallery uses ---------- */
app.register(async (api) => {
  api.addHook('preHandler', auth.ownerOnly);

  api.get('/items', () => media.list());
  api.patch('/items/:id', (req, reply) => {
    if (!media.getLive(req.params.id)) return reply.code(404).send({ error: 'That item is gone' });
    media.edit(req.params.id, req.body || {});
    const item = media.publicItem(media.get(req.params.id));
    tell('update', item);
    return item;
  });
  api.post('/items/:id/lock', async (req, reply) => {
    const m = media.getLive(req.params.id);
    if (!m) return reply.code(404).send({ error: 'That item is gone' });
    media.setLock(m.id, req.body?.password ? await auth.makeLock(req.body.password) : null);
    const item = media.publicItem(media.get(m.id));
    tell('update', item);
    return item;
  });
  const ids = (req) => (Array.isArray(req.body?.ids) ? req.body.ids.map(String) : []);
  api.post('/delete', (req) => {
    const gone = ids(req).filter((id) => media.getLive(id));
    gone.forEach((id) => media.setDeleted(id, true));
    tell('remove', { ids: gone });
    return { ids: gone };
  });
  api.post('/restore', (req) => {
    for (const id of ids(req)) {
      if (!media.get(id)?.deleted) continue;
      media.setDeleted(id, false);
      tell('add', media.publicItem(media.get(id)));
    }
    return { ok: true };
  });

  api.get('/events', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    res.write('retry: 2000\n\n');
    listeners.add(res);
    req.raw.on('close', () => listeners.delete(res));
  });

  api.patch('/settings', (req) => saveSettings(req.body || {}));
  api.get('/sharex', (req, reply) => {
    const base = baseUrl(req);
    const config = {
      Version: '17.0.0',
      Name: settings().siteName,
      DestinationType: 'ImageUploader, FileUploader',
      RequestMethod: 'POST',
      RequestURL: `${base}/api/upload`,
      Headers: { Authorization: `Bearer ${kv.get('uploadKey')}` },
      Body: 'MultipartFormData',
      FileFormName: 'file',
      URL: '{json:url}',
      ThumbnailURL: '{json:thumbnail}',
      DeletionURL: '{json:delete}',
      ErrorMessage: '{json:error}',
    };
    reply.header('content-disposition', 'attachment; filename="perch.sxcu"').header('cache-control', 'no-store');
    return reply.type('application/octet-stream').send(JSON.stringify(config, null, 2));
  });
  api.post('/new-key', () => { kv.set('uploadKey', newKey()); return { ok: true }; });
  api.post('/password', async (req, reply) => {
    if (auth.tooManyTries(req.ip)) return reply.code(429).send({ error: 'Too many tries. Wait five minutes and try again.' });
    if (!(await auth.checkPassword(req.body?.current))) {
      auth.countFail(req.ip);
      return reply.code(403).send({ error: "Your current password isn't right" });
    }
    await auth.setPassword(req.body?.next);
    auth.signIn(req, reply);
    return { ok: true };
  });
  api.post('/logout', (req, reply) => { auth.signOut(req, reply); return { ok: true }; });
}, { prefix: '/api' });

/* ---------- Public links: /abc1234 is the page, /abc1234.png is the file ---------- */
/* Caches must ask again each time, so deleting or locking a file takes effect at once. */
const ASK = 'no-cache';
const RAW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; media-src 'self'; sandbox";
const locked = (m, reply) => reply.code(401).type('text/html').header('cache-control', 'no-store').send(lockedPage(m));
const notHere = (reply) => reply.code(404).type('text/html').send(messagePage('Not here', "This link doesn't lead to anything. It may have been deleted."));

app.get('/-/thumb/:file', (req, reply) => {
  const id = req.params.file.replace(/\.webp$/, '');
  const m = media.getLive(id);
  if (!m || !auth.canSee(req, m)) return reply.code(404).header('cache-control', 'no-store').send({ error: 'Not found' });
  return reply.header('cache-control', auth.isOwner(req) ? 'private, max-age=86400' : ASK).sendFile(`${id}.webp`, THUMBS, { cacheControl: false });
});
app.get('/-/oembed/:id', (req, reply) => {
  const m = media.getLive(req.params.id);
  return m && !m.lock ? oembed(m, baseUrl(req)) : reply.code(404).send({ error: 'Not found' });
});
app.get('/-/as/:file', async (req, reply) => {
  const [, id, ext] = /^([\w-]+)\.(\w+)$/.exec(req.params.file) || [];
  const m = id && media.getLive(id);
  if (!m || !media.formats(m).includes(ext) || (settings().shareDownload !== 'options' && !auth.isOwner(req))) return notHere(reply);
  if (!auth.canSee(req, m)) return locked(m, reply);
  const file = await media.convert(m, ext);
  return reply.header('cache-control', ASK).header('content-security-policy', RAW_CSP).sendFile(path.basename(file), COPIES, { cacheControl: false });
});
app.post('/:id/unlock', async (req, reply) => {
  const m = media.getLive(req.params.id);
  if (!m) return notHere(reply);
  if (!m.lock) return reply.redirect(`/${m.id}`, 303);
  const who = `${req.ip} ${m.id}`;
  reply.type('text/html').header('cache-control', 'no-store');
  if (auth.tooManyTries(who)) return reply.code(429).send(lockedPage(m, 'Too many tries. Wait five minutes and try again.'));
  auth.countFail(who);
  if (!(await auth.unlock(req, reply, m, req.body?.password))) return reply.code(401).send(lockedPage(m, "That password isn't right."));
  auth.clearFails(who);
  return reply.redirect(`/${m.id}`, 303);
});
app.get('/:name', (req, reply) => {
  const [, id, ext] = /^([\w-]+?)(?:\.(\w+))?$/.exec(req.params.name) || [];
  const m = id && media.getLive(id);
  if (!m || (ext && ext !== m.ext)) return notHere(reply);
  if (!auth.canSee(req, m)) return locked(m, reply);
  const range = req.headers.range;
  if (req.method === 'GET' && (!range || range.startsWith('bytes=0-')) && !auth.isOwner(req)) media.countOpen(m.id);
  // With embeds off, Discord gets the file itself from the same link, so it shows just the picture.
  const plain = !ext && !wantsEmbed(m) && /Discordbot/i.test(req.headers['user-agent'] || '');
  reply.header('cache-control', m.lock ? 'private, no-cache' : ASK);
  if (!ext) reply.header('vary', 'User-Agent');
  if (!ext && !plain) return reply.type('text/html').send(sharePage(m, baseUrl(req)));
  return reply.type(m.mime).header('content-security-policy', RAW_CSP).sendFile(`${m.id}.${m.ext}`, FILES, { cacheControl: false });
});
app.setNotFoundHandler((req, reply) =>
  req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Not found' })
    : reply.code(404).type('text/html').send(messagePage('Not here', "This link doesn't lead to anything.")));

await media.purge();
setInterval(() => media.purge().catch((e) => app.log.error(e)), 36e5).unref();

const port = Number(process.env.PORT || 3400);
await app.listen({ port, host: process.env.HOST || '0.0.0.0' });
console.log(`Perch is running on port ${port}. Files are kept in ${DATA}`);

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    for (const res of listeners) res.end();
    app.server.closeIdleConnections();
    setTimeout(() => process.exit(0), 5000).unref();
    app.close().then(() => process.exit(0));
  });
}
