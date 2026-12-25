import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';

const dir = mkdtempSync(path.join(tmpdir(), 'perch-'));
const port = 3000 + Math.floor(Math.random() * 20000);
const site = `http://localhost:${port}`;
let server;
let cookie = '';
let key;

const call = (method, url, { body, headers, ...rest } = {}) => fetch(site + url, {
  method, redirect: 'manual', ...rest,
  headers: { cookie, 'x-perch': '1', ...(body && { 'content-type': 'application/json' }), ...headers },
  body: body && JSON.stringify(body),
});
const upload = async (bytes, name, headers = { authorization: `Bearer ${key}` }) => {
  const form = new FormData();
  form.append('file', new Blob([bytes]), name);
  const res = await fetch(`${site}/api/upload`, { method: 'POST', body: form, headers });
  return { status: res.status, ...(await res.json()) };
};
const png = (w = 60, h = 40) => sharp({ create: { width: w, height: h, channels: 3, background: '#cc3344' } }).png().toBuffer();
const film = (file, ...extra) => {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10:duration=2', ...extra, path.join(dir, file)]);
  return readFileSync(path.join(dir, file));
};

before(async () => {
  server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, DATA_DIR: path.join(dir, 'data'), PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => server.stdout.once('data', r));
});
after(() => { server.kill(); rmSync(dir, { recursive: true, force: true }); });

test('first start asks for a password, once', async () => {
  assert.equal((await (await call('GET', '/api/me')).json()).state, 'setup');
  assert.equal((await call('POST', '/api/setup', { body: { password: 'short' } })).status, 400);
  const res = await call('POST', '/api/setup', { body: { password: 'correct horse' } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  cookie = res.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('POST', '/api/setup', { body: { password: 'someone else' } })).status, 409);
  assert.equal((await (await call('GET', '/api/me')).json()).state, 'in');
});

test('page files are checked for updates on every visit', async () => {
  for (const url of ['/', '/-/app.js', '/-/grid.js', '/-/app.css']) assert.equal((await fetch(site + url)).headers.get('cache-control'), 'no-cache', url);
});

test('strangers cannot list, change, upload or read settings', async () => {
  for (const [m, u] of [['GET', '/api/items'], ['GET', '/api/sharex'], ['PATCH', '/api/settings'], ['GET', '/api/events'], ['POST', '/api/delete']]) {
    assert.equal((await call(m, u, { headers: { cookie: '' }, ...(m !== 'GET' && { body: {} }) })).status, 401, u);
  }
  assert.equal((await upload(await png(), 'a.png', {})).status, 401);
  assert.equal((await upload(await png(), 'a.png', { authorization: 'Bearer nope' })).status, 401);
  assert.equal((await upload(await png(), 'a.png', { cookie })).status, 403); // another website posting with your cookie
});

test('the ShareX file has everything ShareX needs', async () => {
  const res = await call('GET', '/api/sharex');
  assert.match(res.headers.get('content-disposition'), /perch\.sxcu/);
  const c = JSON.parse(await res.text());
  assert.equal(c.RequestURL, `${site}/api/upload`);
  assert.equal(c.FileFormName, 'file');
  assert.equal(c.URL, '{json:url}');
  key = c.Headers.Authorization.replace('Bearer ', '');
});

test('GIFs, images and videos upload, open and embed', async () => {
  const gif = film('clip.gif');
  const g = await upload(gif, 'My <clip>.gif');
  assert.equal(g.status, 200);
  assert.deepEqual([g.item.kind, g.item.w, g.item.h, g.item.name], ['gif', 320, 180, 'My <clip>']);
  assert.ok(!('delete_key' in g.item));
  const raw = await fetch(g.file);
  assert.equal(raw.headers.get('content-type'), 'image/gif');
  assert.deepEqual(Buffer.from(await raw.arrayBuffer()), gif); // served exactly as sent
  const page = await (await fetch(g.url)).text();
  assert.ok(page.includes(`<meta property="og:image" content="${g.file}">`));
  assert.ok(page.includes('content="My &#60;clip&#62;"'));
  assert.ok(!page.includes('<clip>'));
  assert.equal((await fetch(g.thumbnail)).headers.get('content-type'), 'image/webp');

  const v = await upload(film('clip.mp4', '-pix_fmt', 'yuv420p'), 'clip.mp4');
  assert.deepEqual([v.item.kind, Math.round(v.item.duration)], ['video', 2]);
  const part = await fetch(v.file, { headers: { range: 'bytes=10-19' } });
  assert.equal(part.status, 206); // needed for skipping around in a video
  assert.equal((await part.arrayBuffer()).byteLength, 10);
  const vp = await (await fetch(v.url)).text();
  assert.match(vp, /og:type" content="video\.other/);
  assert.match(vp, /og:video:type" content="video\/mp4/);

  const items = await (await call('GET', '/api/items')).json();
  assert.equal(items.length, 2);
  assert.equal(items.find((m) => m.id === g.item.id).opens, 2); // the file and the page
});

test('sideways phone photos get the right shape', async () => {
  const jpg = await sharp(await png(60, 40)).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const { item } = await upload(jpg, 'phone.jpg');
  assert.deepEqual([item.w, item.h], [40, 60]);
});

test('anything that is not media is refused and leaves nothing behind', async () => {
  const count = () => readdirSync(path.join(dir, 'data/files')).length;
  const n = count();
  assert.equal((await upload('<script>alert(1)</script>', 'x.png')).status, 415);
  assert.equal((await upload('<svg xmlns="http://www.w3.org/2000/svg"/>', 'x.svg')).status, 415);
  assert.equal((await upload((await png()).subarray(0, 50), 'cut.png')).status, 415);
  assert.equal(count(), n);
  assert.equal(readdirSync(path.join(dir, 'data/tmp')).length, 0);
});

test('settings are checked and used', async () => {
  const set = (body) => call('PATCH', '/api/settings', { body });
  for (const bad of [{ accent: 'red;}' }, { publicUrl: 'javascript:1' }, { publicUrl: 'https://a.b/"x' }, { maxMb: 0 }, { nope: 1 }]) assert.equal((await set(bad)).status, 400);
  await set({ publicUrl: 'https://i.example.com', linkTo: 'file', linkStyle: 'words', embedText: '', embedTitle: '{name} on {site}', maxMb: 1 });
  const u = await upload(await png(), 'shot.png');
  assert.match(u.url, /^https:\/\/i\.example\.com\/[a-z]+-[a-z]+-\d+\.png$/);
  const page = await (await fetch(`${site}/${u.item.id}`)).text();
  assert.match(page, /og:title" content="shot on Perch"/);
  assert.ok(!page.includes('og:description'));
  assert.equal((await upload(Buffer.alloc(1024 * 1024 + 1), 'big.png')).status, 413);
  await set({ publicUrl: '', linkTo: 'page', maxMb: 1024 });
});

test('delete stops the link, undo brings it back, delete link asks first', async () => {
  const u = await upload(await png(), 'bye.png');
  await call('POST', '/api/delete', { body: { ids: [u.item.id] } });
  assert.equal((await fetch(u.file)).status, 404);
  assert.equal((await fetch(u.thumbnail)).status, 404);
  await call('POST', '/api/restore', { body: { ids: [u.item.id] } });
  assert.equal((await fetch(u.file)).status, 200);
  assert.equal((await fetch(u.delete)).status, 200);
  assert.equal((await fetch(u.file)).status, 200); // opening the link alone deletes nothing
  assert.equal((await fetch(`${u.delete}x`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(u.delete, { method: 'POST', body: new URLSearchParams() })).status, 200);
  assert.equal((await fetch(u.file)).status, 404);
});

test('open galleries hear about ShareX uploads straight away', async () => {
  const stop = new AbortController();
  const res = await call('GET', '/api/events', { signal: stop.signal });
  const reader = res.body.getReader();
  await reader.read();
  const u = await upload(await png(), 'live.png');
  const text = new TextDecoder().decode((await reader.read()).value);
  stop.abort();
  assert.match(text, /^event: add/);
  assert.ok(text.includes(u.item.id));
});

const BOT = { 'user-agent': 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)' };
const as = (headers, url) => fetch(url, { headers, redirect: 'manual' });

test('the embed switch: full embed, or just the file from the same link', async () => {
  const set = (body) => call('PATCH', '/api/settings', { body });
  await set({ embed: true, embedAuthor: 'By {site}', embedText: 'a {type}, {nope}', embedColorFrom: 'image', embedImage: 'small', embedDate: true });
  const u = await upload(film('embed.gif'), 'embed.gif');
  let page = await (await as(BOT, u.page)).text();
  assert.match(page, /og:description" content="a GIF, {nope}"/);
  assert.match(page, /twitter:card" content="summary"/);
  assert.ok(page.includes(`theme-color" content="${u.item.color}"`));
  const more = await (await fetch(/oembed" href="([^"]+)"/.exec(page)[1])).json();
  assert.equal(more.author_name, 'By Perch');

  await call('PATCH', `/api/items/${u.item.id}`, { body: { embed: false } }); // one file
  const res = await as(BOT, u.page);
  assert.equal(res.headers.get('content-type'), 'image/gif');
  assert.equal(res.headers.get('vary'), 'User-Agent');
  page = await (await fetch(u.page)).text(); // people still get the page, without embed text for other apps
  assert.ok(page.includes('og:image') && !page.includes('og:title'));

  await set({ embed: false }); // everything, except files that say otherwise
  await call('PATCH', `/api/items/${u.item.id}`, { body: { embed: true } });
  assert.match((await as(BOT, u.page)).headers.get('content-type'), /html/);
  await set({ embed: true, embedAuthor: '', embedImage: 'large' });
});

test('a locked file needs its password everywhere', async () => {
  const u = await upload(await png(), 'secret plans.png');
  const lock = (password) => call('POST', `/api/items/${u.item.id}/lock`, { body: { password } });
  const item = await (await lock('hunter2')).json();
  assert.equal(item.locked, true);
  assert.ok(!('lock' in item));
  const copy = `${site}/-/as/${u.item.id}.jpg`;
  for (const url of [u.page, u.file, copy]) assert.equal((await fetch(url)).status, 401, url);
  assert.equal((await fetch(u.thumbnail)).status, 404);
  assert.equal((await fetch(`${site}/-/oembed/${u.item.id}`)).status, 404);
  const bot = await (await as(BOT, u.page)).text();
  assert.ok(!bot.includes('secret plans') && !bot.includes('og:image'));
  assert.equal((await call('GET', `/${u.item.id}.png`)).status, 200); // you always see your own

  const attempt = (password) => fetch(`${u.page}/unlock`, { method: 'POST', body: new URLSearchParams({ password }), redirect: 'manual' });
  assert.equal((await attempt('nope')).status, 401);
  const ok = await attempt('hunter2');
  assert.equal(ok.status, 303);
  const pass = { cookie: ok.headers.get('set-cookie').split(';')[0] };
  for (const url of [u.page, u.file, copy]) assert.equal((await as(pass, url)).status, 200, url);
  await lock('changed');
  assert.equal((await as(pass, u.file)).status, 401); // old visitors need the new password
  for (let i = 0; i < 11; i++) await attempt('guess');
  assert.equal((await attempt('changed')).status, 429);
  await lock(null);
  assert.equal((await fetch(u.file)).status, 200);
});

test('downloads in other formats', async () => {
  const g = await upload(film('dl.gif'), 'dl.gif');
  const p = await upload(await png(), 'dl.png');
  const get = (name) => fetch(`${site}/-/as/${name}`);
  const [mp4, again, jpg] = await Promise.all([get(`${g.item.id}.mp4`), get(`${g.item.id}.mp4`), get(`${p.item.id}.jpg`)]);
  assert.deepEqual([mp4, again, jpg].map((r) => r.headers.get('content-type')), ['video/mp4', 'video/mp4', 'image/jpeg']);
  assert.equal((await get(`${p.item.id}.mp4`)).status, 404);
  assert.ok((await (await fetch(p.page)).text()).includes(`/-/as/${p.item.id}.webp`));
  await call('PATCH', '/api/settings', { body: { shareDownload: 'off' } });
  assert.ok(!(await (await fetch(p.page)).text()).includes('Download'));
  assert.equal((await get(`${p.item.id}.jpg`)).status, 404);
  await call('PATCH', '/api/settings', { body: { shareDownload: 'options' } });
});

test('links made from names and dates are safe and unique', async () => {
  await call('PATCH', '/api/settings', { body: { linkStyle: 'name' } });
  const ids = [];
  for (const name of ['Héllo  Wörld!.png', 'health.png', '日本.png']) ids.push((await upload(await png(), name)).item.id);
  assert.match(ids[0], /^he-llo-wo-rld-\w{4}$|^hello-world-\w{4}$/);
  assert.match(ids[1], /^health-\w{4}$/);
  assert.match(ids[2], /^file-\w{4}$/);
  await call('PATCH', '/api/settings', { body: { linkStyle: 'date' } });
  const d = await upload(await png(), 'x.png');
  assert.match(d.item.id, /^\d{8}-\d{6}-\w{3}$/);
  assert.equal((await fetch(d.file)).status, 200);
  await call('PATCH', '/api/settings', { body: { linkStyle: 'short' } });
});

test('a new key retires the old one, and guessing passwords gets locked out', async () => {
  await call('POST', '/api/new-key', { body: {} });
  assert.equal((await upload(await png(), 'a.png')).status, 401);
  const tries = [];
  for (let i = 0; i < 12; i++) tries.push((await call('POST', '/api/login', { body: { password: 'guess' } })).status);
  assert.equal(tries[0], 401);
  assert.equal(tries.at(-1), 429);
});
