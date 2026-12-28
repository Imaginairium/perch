import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import serveStatic from '@fastify/static';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, readFileSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { compress, FONT, FONT_DIR, indexPage, sendAsset } from './assets.js';
import * as auth from './auth.js';
import { COPIES, DATA, DEFAULTS, FILES, kv, newKey, saveSettings, settings, THUMBS, TMP } from './db.js';
import { addLink, countLink, editLink, getLink, listLinks, removeLink } from './links.js';
import * as media from './media.js';
import { backup, backupNow } from './backup.js';
import { forPasting } from '../web/rules.js';
import * as photos from './photos.js';
import { copyFile, forDiscord, onPreparing, prepareOlder, prepareSoon, retry, tidy, versions } from './previews.js';
import { status } from './status.js';
import { watchDiscord } from './visits.js';
import { lockedPage, messagePage, oembed, sharePage, wantsEmbed } from './pages.js';

const root = path.join(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json')));
/* The app and the site update separately. Older versions of the iPhone app than this ask for an update.
   Raise it only when something they rely on had to change: test/photos.test.js shows what that is. */
const OLDEST_APP = '1.0.0';
/* What the sign-in page may know, so it matches your theme. */
const PUBLIC_LOOK = ['siteName', 'accent', 'theme', 'bgColor', 'panelColor', 'textColor', 'font', 'corners', 'motion'];
const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'warn' }, requestTimeout: 0, routerOptions: { maxParamLength: 200 } });

await app.register(multipart);
await app.register(serveStatic, { root: path.join(root, 'web'), prefix: '/-/', cacheControl: false, index: false });

const CSP = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
app.addHook('onRequest', async (req, reply) => watchDiscord(req, reply));
app.addHook('onSend', async (req, reply, payload) => {
  reply.header('x-content-type-options', 'nosniff');
  reply.header('referrer-policy', 'same-origin');
  if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-cache'); // so an update never mixes old and new page files
  if (!reply.hasHeader('content-security-policy')) reply.header('content-security-policy', CSP);
  return compress(req, reply, payload);
});
app.setErrorHandler((err, req, reply) => {
  if (err.code === 'ENOSPC') return reply.code(507).send({ error: 'The server ran out of disk space' });
  const code = err.statusCode || 500;
  if (code >= 500) req.log.error(err);
  reply.code(code).send({ error: code >= 500 && code !== 507 ? 'Something went wrong on the server' : err.message });
});

/* The address links should use: the one from Settings, or wherever this request came from. */
function baseUrl(req) {
  const fixed = settings().publicUrl;
  if (fixed) return fixed;
  const proto = (req.headers['x-forwarded-proto'] || /"scheme":"(\w+)"/.exec(req.headers['cf-visitor'])?.[1] || req.protocol).split(',')[0].trim();
  return `${proto === 'https' ? 'https' : 'http'}://${req.headers.host}`;
}
const withLinks = (m, req) => {
  const base = baseUrl(req);
  const page = `${base}/${m.id}`;
  const file = `${page}.${m.ext}`;
  return {
    url: forPasting(media.publicItem(m), settings().linkTo === 'file' ? file : page, settings()),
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
onPreparing(
  (id) => { const m = media.getLive(id); if (m) tell('update', media.publicItem(m)); },
  (id, percent) => tell('progress', { id, percent }),
);
setInterval(() => { for (const res of listeners) res.write(': still here\n\n'); }, 25000).unref();

/* ---------- Website ---------- */
app.get('/', (req, reply) => reply.type('text/html').send(indexPage()));
app.get('/-/v/:hash/:file', sendAsset);
app.get('/-/font.woff2', (req, reply) => reply.sendFile(FONT, FONT_DIR));
app.get('/robots.txt', (req, reply) => reply.type('text/plain').send('User-agent: Discordbot\nAllow: /\n\nUser-agent: *\nDisallow: /\n'));
app.get('/health', () => ({ ok: true }));

/* ---------- Sign in ---------- */
app.get('/api/me', (req) => {
  const s = settings();
  const owner = auth.isOwner(req);
  return {
    state: !auth.hasPassword() ? 'setup' : owner ? 'in' : 'out',
    settings: owner ? s : Object.fromEntries(PUBLIC_LOOK.map((k) => [k, s[k]])),
    ...(owner && { version, oldestApp: OLDEST_APP, defaults: DEFAULTS, photos: photos.totals().photos > 0 || auth.listDevices().length > 0 }),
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
app.post('/api/devices', async (req, reply) => { // the iPhone app signing in
  if (!auth.hasPassword()) return reply.code(409).send({ error: 'Open your Perch in a browser first and choose a password' });
  if (auth.tooManyTries(req.ip)) return reply.code(429).send({ error: 'Too many tries. Wait five minutes and try again.' });
  auth.countFail(req.ip);
  if (!(await auth.checkPassword(req.body?.password))) return reply.code(401).send({ error: "That password isn't right" });
  auth.clearFails(req.ip);
  return reply.header('cache-control', 'no-store').send(auth.addDevice(req.body?.name));
});
app.get('/api/hello', (req, reply) => {
  const { device, nonce } = req.query;
  if (typeof nonce !== 'string' || nonce.length < 16 || nonce.length > 100) return reply.code(400).send({ error: 'Missing nonce' });
  return reply.header('cache-control', 'no-store').send({ proof: auth.proof(device, nonce) });
});

/* ---------- Uploads ---------- */
/* Phone or computer? The Windows app and browsers say what they run on. Any other app is the iPhone's; ShareX is always a computer. */
const fromPhone = (req) => {
  const agent = req.headers['user-agent'] || '';
  return /iPhone|iPod|Android.+Mobile/.test(agent) || (!/Windows/.test(agent) && Boolean(auth.deviceOf(req)));
};
const arrived = new Map(); // upload id from the browser -> file id, for the last few hundred
app.post('/api/upload', { preHandler: auth.uploader }, async (req, reply) => {
  // A browser that lost the connection sends the same file again. If the first try did arrive, use that one.
  const again = String(req.headers['x-upload-id'] || '').slice(0, 64);
  const known = arrived.has(again) && media.getLive(arrived.get(again));
  if (known) { req.raw.resume(); return { ...withLinks(known, req), item: media.publicItem(known) }; }
  if (!(await media.roomFor(Number(req.headers['content-length']) || 0))) {
    req.raw.resume(); // let it finish sending, so the message gets through
    return reply.code(507).send({ error: 'The server is almost out of disk space, so nothing was saved' });
  }
  const limit = settings().maxMb * 1024 * 1024;
  let item;
  for await (const part of req.files({ limits: { fileSize: limit, files: 1 } })) {
    const tmp = path.join(TMP, randomUUID());
    try {
      await pipeline(part.file, createWriteStream(tmp));
      if (part.file.truncated) return reply.code(413).send({ error: `That file is over the ${settings().maxMb} MB limit` });
      item = await media.addMedia(tmp, part.filename, fromPhone(req) ? 'phone' : 'pc');
    } finally {
      await rm(tmp, { force: true });
    }
  }
  if (!item) return reply.code(400).send({ error: 'No file was sent' });
  if (again) arrived.set(again, item.id);
  if (arrived.size > 300) arrived.delete(arrived.keys().next().value);
  tell('add', media.publicItem(item));
  // ShareX hands the link over right away, so wait until Discord can play it. The site shows progress instead.
  const ready = prepareSoon(item, again ? 0 : 9000);
  if (!again) await ready;
  item = media.get(item.id) || item;
  return { ...withLinks(item, req), item: media.publicItem(item) };
});

app.post('/api/shorten', { preHandler: auth.uploader }, (req) => {
  const link = addLink(req.body || {});
  return { ...link, to: link.url, url: `${baseUrl(req)}/${link.id}` };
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
  photos.sharesChanged([m.id]);
  tell('remove', { ids: [m.id] });
  return messagePage('Deleted', `${m.name} is gone.`);
});

/* ---------- Everything the signed-in gallery uses ---------- */
app.register(async (api) => {
  api.addHook('preHandler', auth.ownerOnly);

  api.get('/items', (req, reply) => { // unchanged since last time? then a tiny "304" is enough
    const list = JSON.stringify(media.list());
    const tag = `W/"${createHash('sha1').update(list).digest('base64url')}"`;
    reply.header('etag', tag).header('cache-control', 'private, no-cache');
    if (req.headers['if-none-match'] === tag) return reply.code(304).send();
    return reply.type('application/json; charset=utf-8').send(list);
  });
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
    photos.sharesChanged(gone);
    tell('remove', { ids: gone });
    return { ids: gone };
  });
  api.post('/restore', (req) => {
    for (const id of ids(req)) {
      if (!media.get(id)?.deleted) continue;
      media.setDeleted(id, false);
      tell('add', media.publicItem(media.get(id)));
    }
    photos.sharesChanged(ids(req));
    return { ok: true };
  });

  api.get('/links', () => listLinks());
  api.patch('/links/:id', (req, reply) => (getLink(req.params.id) ? editLink(req.params.id, req.body?.url) : reply.code(404).send({ error: 'That link is gone' })));
  api.delete('/links/:id', (req) => { removeLink(req.params.id); return { ok: true }; });
  api.post('/erase', async (req) => {
    for (const id of ids(req)) await media.erase(media.get(id)); // only touches files already in the trash
    return { ok: true };
  });
  api.get('/status', async () => ({ ...(await status()), low: !(await media.roomFor()) }));
  api.post('/retry', () => { retry().catch((e) => app.log.error(e)); return { ok: true }; });
  api.get('/backup', (req, reply) => {
    const file = backupNow();
    const stream = createReadStream(file);
    stream.on('close', () => rmSync(file, { force: true }));
    return reply.type('application/octet-stream').header('cache-control', 'no-store')
      .header('content-disposition', `attachment; filename="perch-${new Date().toISOString().slice(0, 10)}.db"`).send(stream);
  });

  api.get('/events', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    res.write('retry: 2000\n\n');
    listeners.add(res);
    req.raw.on('close', () => listeners.delete(res));
  });

  api.patch('/settings', (req) => {
    const before = settings();
    const now = saveSettings(req.body || {});
    if (now.discordQuality !== before.discordQuality || (now.fastPreviews && !before.fastPreviews)) prepareOlder(true).catch((e) => app.log.error(e));
    return now;
  });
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
    if (req.query.for === 'links') {
      Object.assign(config, {
        Name: `${config.Name} links`, DestinationType: 'URLShortener', RequestURL: `${base}/api/shorten`,
        Body: 'FormURLEncoded', Arguments: { url: '{input}' }, ThumbnailURL: undefined, DeletionURL: undefined, FileFormName: undefined,
      });
    }
    reply.header('content-disposition', `attachment; filename="perch${req.query.for === 'links' ? '-links' : ''}.sxcu"`).header('cache-control', 'no-store');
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
  /* The phone's photo library */
  api.addContentTypeParser('application/octet-stream', (req, body, done) => done(null, body));
  const photoIds = (req) => ids(req).filter(photos.usable);
  const some = (req, reply, use) => {
    const p = photos.usable(req.params.id);
    return p ? use(p) : reply.code(404).send({ error: 'That photo is gone' });
  };
  const sendPrivate = (reply, file, root, forever) => reply.header('cache-control', forever ? 'private, max-age=31536000, immutable' : 'private, no-cache')
    .header('content-security-policy', RAW_CSP).sendFile(file, root, { cacheControl: false });
  api.get('/photos', (req) => photos.sync(Number(req.query.since) || 0));
  api.post('/photos/begin', async (req) => {
    const answer = await photos.begin(req.body);
    if (answer.photo) tell('photos', {});
    return answer;
  });
  api.put('/photos/up/:upload/:role/:n', { bodyLimit: photos.PART }, async (req, reply) => {
    if (typeof req.body?.pipe !== 'function') return reply.code(415).send({ error: 'Send the piece as application/octet-stream' });
    const answer = await photos.receive(req.params.upload, req.params.role, Number(req.params.n), req.body);
    if (answer.photo) tell('photos', {});
    return answer;
  });
  api.post('/photos/intact', async (req) => ({ ids: await photos.intact(ids(req)) }));
  api.post('/photos/seen', (req) => {
    const list = Array.isArray(req.body?.list) ? req.body.list : [];
    const hit = list.filter((x) => typeof x?.asset === 'string' && Number.isSafeInteger(x.modified) && photos.seen(x));
    if (hit.length) tell('photos', {});
    return { ok: true };
  });
  api.patch('/photos/:id', (req, reply) => some(req, reply, (p) => {
    if (typeof req.body?.fav === 'boolean') photos.setFav(p.id, req.body.fav);
    tell('photos', {});
    return photos.publicPhoto(photos.get(p.id));
  }));
  for (const [name, on] of [['delete', true], ['restore', false]]) {
    api.post(`/photos/${name}`, (req) => {
      const list = photoIds(req);
      list.forEach((id) => photos.setDeleted(id, on));
      tell('photos', {});
      return { ids: list };
    });
  }
  api.post('/photos/erase', async (req) => {
    for (const id of photoIds(req)) await photos.erase(photos.get(id));
    tell('photos', {});
    return { ok: true };
  });
  api.post('/photos/:id/share', (req, reply) => some(req, reply, async (p) => {
    const { item, fresh } = await photos.share(p);
    if (fresh) {
      tell('add', media.publicItem(item));
      tell('photos', {});
      prepareSoon(item, 0);
    }
    return { ...withLinks(item, req), item: media.publicItem(item) };
  }));
  api.get('/photos/:id/thumb', (req, reply) => some(req, reply, (p) => sendPrivate(reply, `${p.id}.webp`, photos.PHOTO_THUMBS, true)));
  api.get('/photos/:id/view', (req, reply) => some(req, reply, async (p) => (p.kind === 'image'
    ? sendPrivate(reply, await photos.view(p), photos.PHOTO_VIEWS, true) : sendPrivate(reply.type(p.mime), photos.fileOf(p), photos.PHOTOS))));
  api.get('/photos/:id/file', (req, reply) => some(req, reply, (p) => {
    if ('download' in req.query) reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${p.name}.${p.ext}`)}`);
    return sendPrivate(reply.type(p.mime), photos.fileOf(p), photos.PHOTOS);
  }));
  api.get('/photos/:id/part/:role', (req, reply) => some(req, reply, (p) => {
    const part = photos.partNamed(p, req.params.role);
    if (!part) return reply.code(404).send({ error: 'Not found' });
    return sendPrivate(reply.type(req.params.role === 'live' ? 'video/quicktime' : 'application/octet-stream'), part.file, photos.PHOTOS);
  }));

  api.get('/devices', () => auth.listDevices());
  api.delete('/devices/:id', (req) => {
    auth.removeDevice(req.params.id === 'me' ? auth.deviceOf(req)?.id ?? '' : req.params.id);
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
  const m = auth.isOwner(req) ? media.get(id) : media.getLive(id); // you can see what's in your trash
  if (!m || !auth.canSee(req, m)) return reply.code(404).header('cache-control', 'no-store').send({ error: 'Not found' });
  return reply.header('cache-control', auth.isOwner(req) ? 'private, max-age=31536000, immutable' : ASK).sendFile(`${id}.webp`, THUMBS, { cacheControl: false });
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
app.get('/-/discord/:file', async (req, reply) => {
  const m = media.getLive(req.params.file.split('.')[0]);
  if (!m || !auth.canSee(req, m)) return reply.code(404).header('cache-control', 'no-store').send({ error: 'Not found' });
  const copy = await copyFile(m, req.params.file);
  if (!copy) { // made in another quality since this link was sent
    const best = await forDiscord(m, 6000);
    return reply.redirect(best.light ? `/-/discord/${best.file}` : `/${best.file}`, 302);
  }
  // Discord asks for the same file several times in a row, so its caches may keep it for an hour.
  return reply.header('cache-control', m.lock ? 'private, no-cache' : `public, max-age=${/Discordbot/i.test(req.headers['user-agent'] || '') ? 3600 : 60}`).header('content-security-policy', RAW_CSP).type(copy.mime)
    .sendFile(copy.file, COPIES, { cacheControl: false });
});
app.get('/-/watch/:id', async (req, reply) => {
  const m = media.getLive(req.params.id);
  if (!m || m.kind !== 'video' || !auth.canSee(req, m)) return reply.code(404).header('cache-control', 'no-store').send({ error: 'Not found' });
  return reply.header('cache-control', 'no-cache').redirect((await versions(m)).full, 302);
});
app.get('/:name', async (req, reply) => {
  const [, id, ext] = /^([\w-]+?)(?:\.(\w+))?$/.exec(req.params.name) || [];
  const link = id && !ext && getLink(id);
  if (link) {
    if (req.method === 'GET' && !auth.isOwner(req) && !/Discordbot/i.test(req.headers['user-agent'] || '')) countLink(id);
    return reply.header('cache-control', 'no-store').redirect(link.url, 302);
  }
  const m = id && media.getLive(id);
  if (!m || (ext && ext !== m.ext)) return notHere(reply);
  if (!auth.canSee(req, m)) return locked(m, reply);
  const range = req.headers.range;
  const discord = /Discordbot/i.test(req.headers['user-agent'] || '');
  // Only people count, and once each: not Discord's previews, and not the picture inside a page that was counted already.
  const inside = ext && String(req.headers.referer || '').endsWith(`/${m.id}`);
  if (req.method === 'GET' && !discord && !inside && (!range || range.startsWith('bytes=0-')) && !auth.isOwner(req)) media.countOpen(m.id);
  const copy = discord ? await forDiscord(m, 5000) : null;
  // With embeds off, Discord gets the picture itself from the same link. Videos need the page's tags to play.
  const plain = !ext && discord && !wantsEmbed(m) && m.kind !== 'video';
  reply.header('cache-control', m.lock ? 'private, no-cache' : discord && ext ? 'public, max-age=3600' : ASK);
  reply.header('vary', 'User-Agent');
  if (!ext && !plain) return reply.type('text/html').send(sharePage(m, baseUrl(req), copy, await versions(m)));
  if (copy?.light) return reply.type(copy.mime).header('content-security-policy', RAW_CSP).sendFile(copy.file, COPIES, { cacheControl: false });
  return reply.type(m.mime).header('content-security-policy', RAW_CSP).sendFile(`${m.id}.${m.ext}`, FILES, { cacheControl: false });
});
app.setNotFoundHandler((req, reply) =>
  req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Not found' })
    : reply.code(404).type('text/html').send(messagePage('Not here', "This link doesn't lead to anything.")));

async function chores() {
  try { backup(); await media.purge(); await photos.purge(); } catch (err) { app.log.error(err); } // a full disk must not stop the site
}
await chores();
setInterval(chores, 36e5).unref();

const port = Number(process.env.PORT || 3400);
await app.listen({ port, host: process.env.HOST || '0.0.0.0' });
tidy().then(() => prepareOlder()).catch((e) => app.log.error(e));
console.log(`Perch is running on port ${port}. Files are kept in ${DATA}`);

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    for (const res of listeners) res.end();
    app.server.closeIdleConnections();
    setTimeout(() => process.exit(0), 5000).unref();
    app.close().then(() => process.exit(0));
  });
}
