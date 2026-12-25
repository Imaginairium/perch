import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, NODE_ENV: 'production', DATA_DIR: path.join(dir, 'data'), PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] });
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

test('page files are compressed and kept, at an address that changes with updates', async () => {
  const res = await fetch(site);
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  const page = await res.text();
  const urls = [...page.matchAll(/(?:src|href)="(-\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(urls.length > 8 && urls.every((u) => u.startsWith('-/v/')));
  for (const u of urls) {
    const r = await fetch(`${site}/${u}`, { headers: { 'accept-encoding': 'br' } });
    assert.equal(r.status, 200, u);
    assert.match(r.headers.get('cache-control'), /immutable/);
    if (!u.endsWith('woff2')) assert.equal(r.headers.get('content-encoding'), 'br', u);
    assert.ok((await r.arrayBuffer()).byteLength > 100);
  }
  const plain = await fetch(`${site}/${urls.find((u) => u.endsWith('app.js'))}`, { headers: { 'accept-encoding': 'identity' } });
  assert.equal(plain.headers.get('content-encoding'), null);
  const old = await fetch(`${site}/-/v/0123456789ab/app.js`); // a tab left open across an update
  assert.deepEqual([old.status, old.headers.get('cache-control')], [200, 'no-cache']);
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

test('the file list is only sent again when it changed', async () => {
  const first = await call('GET', '/api/items');
  const tag = { headers: { 'if-none-match': first.headers.get('etag') } };
  assert.match(first.headers.get('cache-control'), /private/);
  assert.equal((await call('GET', '/api/items', tag)).status, 304);
  await upload(await png(), 'one more.png');
  const next = await call('GET', '/api/items', tag);
  assert.equal(next.status, 200);
  assert.ok((await next.json()).some((m) => m.name === 'one more'));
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

const tag = (page, name) => new RegExp(`(?:property|name)="${name}" content="([^"]*)"`).exec(page)?.[1];
const probe = (bytes, name) => {
  writeFileSync(path.join(dir, name), bytes);
  return execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,pix_fmt', '-of', 'csv=p=0', path.join(dir, name)]).toString();
};

test('Discord gets a video it can play, and the original stays as it was', async () => {
  const late = film('late.mp4', '-pix_fmt', 'yuv420p'); // index at the end, which is how most recorders save
  const odd = film('odd.webm', '-c:v', 'libvpx-vp9', '-vf', 'crop=301:171');
  assert.ok(late.indexOf('moov') > late.indexOf('mdat'));
  for (const [bytes, name] of [[late, 'late.mp4'], [odd, 'odd.webm']]) {
    const u = await upload(bytes, name);
    const page = await (await as(BOT, u.page)).text();
    assert.equal(tag(page, 'og:video:type'), 'video/mp4');
    assert.equal(tag(page, 'twitter:card'), 'player');
    const link = tag(page, 'og:video');
    assert.match(link, /\/-\/discord\/[\w-]+\.(web|light-auto)\.mp4$/);
    const res = await as({ ...BOT, range: 'bytes=0-' }, link);
    assert.equal(res.status, 206);
    const copy = Buffer.from(await res.arrayBuffer());
    assert.ok(copy.indexOf('moov') < copy.indexOf('mdat'), 'starts right away');
    assert.match(probe(copy, 'check.mp4'), /^h264,\d+,\d+,yuv420p/);
    assert.deepEqual(Buffer.from(await (await fetch(u.file)).arrayBuffer()), bytes);
    // with the embed off, videos still need the tags to play
    await call('PATCH', `/api/items/${u.item.id}`, { body: { embed: false } });
    const bare = await (await as(BOT, u.page)).text();
    assert.ok(tag(bare, 'og:video') && !tag(bare, 'og:title'));
  }
  const fine = await upload(film('fine.mp4', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'), 'fine.mp4');
  const page = await (await as(BOT, fine.page)).text();
  assert.equal(tag(page, 'og:video'), fine.file); // already good, so no second copy
});

test('video links are https on a real address, even if the tunnel does not say so', async () => {
  const u = await upload(film('t.mp4', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'), 't.mp4');
  await call('PATCH', '/api/settings', { body: { publicUrl: 'http://i.example.com' } });
  const page = await (await as(BOT, `${site}/${u.item.id}`)).text();
  await call('PATCH', '/api/settings', { body: { publicUrl: '' } });
  assert.equal(tag(page, 'og:video'), `https://i.example.com/${u.item.id}.mp4`);
});

test('big pictures and GIFs get a lighter copy for Discord, which can be turned off', async () => {
  const noise = await sharp({ create: { width: 2600, height: 1400, channels: 3, noise: { type: 'gaussian', mean: 120, sigma: 40 } } }).png().toBuffer();
  const gif = film('big.gif', '-vf', 'scale=1000:-2,noise=alls=60:allf=t');
  assert.ok(gif.length > 2e6);
  for (const [bytes, name, mime] of [[noise, 'big.png', 'image/webp'], [gif, 'big.gif', 'image/gif']]) {
    const u = await upload(bytes, name);
    const link = tag(await (await as(BOT, u.page)).text(), 'og:image');
    assert.match(link, /\.light[.-]/);
    const res = await fetch(link);
    assert.equal(res.headers.get('content-type'), mime);
    const copy = Buffer.from(await res.arrayBuffer());
    assert.ok(copy.length < bytes.length * 0.8);
    if (mime === 'image/gif') assert.equal((await sharp(copy, { animated: true }).metadata()).pages, 20); // still moves
    assert.equal(Buffer.from(await (await as(BOT, u.file)).arrayBuffer()).length, copy.length); // straight links too
    assert.equal(Buffer.from(await (await fetch(u.file)).arrayBuffer()).length, bytes.length); // people get the original
    await call('POST', `/api/items/${u.item.id}/lock`, { body: { password: 'hunter2' } });
    assert.equal((await fetch(link)).status, 404);
    await call('POST', `/api/items/${u.item.id}/lock`, { body: { password: null } });
    await call('PATCH', '/api/settings', { body: { fastPreviews: false } });
    assert.equal(tag(await (await as(BOT, u.page)).text(), 'og:image'), u.file);
    await call('PATCH', '/api/settings', { body: { fastPreviews: true } });
  }
});

test('the embed can be for videos only, and one file can still differ', async () => {
  await call('PATCH', '/api/settings', { body: { embedFor: 'video' } });
  const p = await upload(await png(), 'pic.png');
  const v = await upload(film('only.mp4', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'), 'only.mp4');
  assert.equal((await as(BOT, p.page)).headers.get('content-type'), 'image/png');
  assert.equal(tag(await (await as(BOT, v.page)).text(), 'og:title'), 'only on Perch');
  await call('PATCH', `/api/items/${p.item.id}`, { body: { embed: true } });
  assert.equal(tag(await (await as(BOT, p.page)).text(), 'og:title'), 'pic on Perch');
  await call('PATCH', '/api/settings', { body: { embedFor: 'all' } });
  const { opens } = (await (await call('GET', '/api/items')).json()).find((m) => m.id === p.item.id);
  assert.equal(opens, 0); // Discord looking at a link is not a person opening it
});

test('video links can be copied so Discord shows a name or nothing', async () => {
  const clip = film('named.mp4', '-pix_fmt', 'yuv420p', '-movflags', '+faststart');
  await call('PATCH', '/api/settings', { body: { videoLink: 'name' } });
  const v = await upload(clip, 'My [best] clip.mp4');
  assert.equal(v.url, `[My best clip](${v.page})`);
  const p = await upload(await png(), 'pic.png');
  assert.equal(p.url, p.page); // Discord already hides these
  await call('PATCH', '/api/settings', { body: { videoLink: 'hidden' } });
  assert.equal((await upload(clip, 'x.mp4')).url.slice(0, 4), '[\u2800](');
  await call('PATCH', '/api/settings', { body: { videoLink: 'plain' } });
  assert.equal((await upload(clip, 'x.mp4')).url.slice(0, 4), 'http');
});

test('full quality on the page, and the chosen quality in Discord', async () => {
  const clip = film('sharp.mp4', '-pix_fmt', 'yuv420p', '-vf', 'scale=1600:900,noise=alls=70:allf=t', '-crf', '12', '-preset', 'ultrafast', '-movflags', '+faststart');
  assert.ok(clip.length > 8e6 && clip.length < 45e6);
  await call('PATCH', '/api/settings', { body: { discordQuality: 'best' } });
  const v = await upload(clip, 'sharp.mp4');
  const sources = async () => [...(await (await fetch(v.page)).text()).matchAll(/<source src="([^"]+)"/g)].map((m) => m[1]);
  const inDiscord = async () => tag(await (await as(BOT, v.page)).text(), 'og:video');
  const own = `/${v.item.id}.mp4`;
  assert.equal(await inDiscord(), v.file); // small enough as it is
  assert.deepEqual(await sources(), [own]);

  await call('PATCH', '/api/settings', { body: { discordQuality: 'fast' } });
  let link;
  for (let i = 0; i < 40 && !/light-fast/.test(link = await inDiscord()); i++) await new Promise((r) => setTimeout(r, 250));
  const copy = Buffer.from(await (await fetch(link)).arrayBuffer());
  assert.ok(copy.length < 8e6);
  assert.match(probe(copy, 'fast.mp4'), /^h264,1280,720/);
  const quick = new URL(link).pathname;
  assert.deepEqual(await sources(), [own, quick]); // people still get the best first
  assert.match(await (await fetch(v.page)).text(), /id="quality"/);
  await call('PATCH', '/api/settings', { body: { shareVideo: 'quick' } });
  assert.deepEqual(await sources(), [quick, own]);
  await call('PATCH', '/api/settings', { body: { shareVideo: 'full', discordQuality: 'best' } });
  for (let i = 0; i < 40 && (await inDiscord()) !== v.file; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(await inDiscord(), v.file);
  assert.equal((await as({}, link)).headers.get('location'), own); // a link Discord still remembers
  await call('PATCH', '/api/settings', { body: { discordQuality: 'auto' } });
});

test('a long clip sent right after uploading already plays, and gets better soon', async () => {
  const v = await upload(film('long.webm', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-vf', 'loop=-1:20,scale=1280:720,noise=alls=20:allf=t', '-t', '25', '-r', '30'), 'long.webm');
  const start = Date.now();
  const first = tag(await (await as(BOT, v.page)).text(), 'og:video');
  assert.ok(Date.now() - start < 1500); // it was made before the link was handed out
  assert.match(first, /light-(early|auto)\.mp4$/);
  assert.equal((await as(BOT, first)).status, 200);
  assert.match((await as(BOT, first)).headers.get('cache-control'), /max-age=3600/);
  let link;
  for (let i = 0; i < 150 && !/auto/.test(link = tag(await (await as(BOT, v.page)).text(), 'og:video')); i++) await new Promise((r) => setTimeout(r, 200));
  assert.match(link, /light-auto\.mp4$/);
  assert.equal((await as(BOT, first)).status, 200); // the first link keeps working
  const s = await (await call('GET', '/api/status')).json();
  assert.ok(s.visits.some((x) => x.id === v.item.id && x.page >= 0 && x.bytes > 1000));
});

test('videos browsers cannot play get a version they can, in full size', async () => {
  const v = await upload(film('odd.mov', '-pix_fmt', 'yuv422p10le', '-c:v', 'libx264', '-vf', 'scale=640:360'), 'odd.mov');
  const watch = `/-/watch/${v.item.id}`;
  let to;
  for (let i = 0; i < 40 && !/web/.test(to = (await as({}, site + watch)).headers.get('location')); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(probe(Buffer.from(await (await fetch(site + to)).arrayBuffer()), 'watch.mp4'), /^h264,640,360,yuv420p/);
  await call('POST', `/api/items/${v.item.id}/lock`, { body: { password: 'hunter2' } });
  assert.equal((await as({}, site + watch)).status, 404);
  assert.equal((await as({}, site + to)).status, 404);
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

test('short links lead elsewhere, count people, and never clash with files', async () => {
  const make = async (body, headers = { authorization: `Bearer ${key}` }) => {
    const res = await fetch(`${site}/api/shorten`, { method: 'POST', body: new URLSearchParams(body), headers }); // the way ShareX sends it
    return { status: res.status, ...(await res.json()) };
  };
  assert.equal((await make({ url: 'https://example.com' }, {})).status, 401);
  const l = await make({ url: 'https://example.com/a?b=1&c=2#d' });
  assert.equal(l.url, `${site}/${l.id}`);
  const go = await as({}, l.url);
  assert.deepEqual([go.status, go.headers.get('location')], [302, 'https://example.com/a?b=1&c=2#d']);
  await as(BOT, l.url);
  assert.equal((await make({ url: 'example.com/page', name: 'My-Link' })).to, 'https://example.com/page');
  const file = await upload(await png(), 'x.png');
  for (const name of ['My-Link', file.item.id]) assert.equal((await make({ url: 'https://example.com', name })).status, 409, name);
  for (const name of ['api', 'a/b', 'a.png', 'x'.repeat(61)]) assert.equal((await make({ url: 'https://example.com', name })).status, 400, name);
  for (const url of ['', 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'nonsense']) assert.equal((await make({ url })).status, 400, url);
  assert.equal((await call('PATCH', '/api/links/My-Link', { body: { url: 'https://example.org' } })).status, 200);
  assert.equal((await as({}, `${site}/My-Link`)).headers.get('location'), 'https://example.org/');
  const list = await (await call('GET', '/api/links')).json();
  assert.deepEqual(list.map((x) => [x.id, x.opens]), [['My-Link', 1], [l.id, 1]]);
  await call('DELETE', '/api/links/My-Link');
  assert.equal((await as({}, `${site}/My-Link`)).status, 404);
  assert.equal((await fetch(`${site}/api/links`)).status, 401);
  const x = await (await call('GET', '/api/sharex?for=links')).json();
  assert.deepEqual([x.DestinationType, x.Body, x.Arguments.url, x.RequestURL], ['URLShortener', 'FormURLEncoded', '{input}', `${site}/api/shorten`]);
});

test('the trash can be looked through, emptied and restored', async () => {
  const [a, b, c] = [await upload(await png(), 'a.png'), await upload(await png(), 'b.png'), await upload(await png(), 'c.png')];
  await call('POST', '/api/delete', { body: { ids: [a.item.id, b.item.id] } });
  const status = async () => (await call('GET', '/api/status')).json();
  const s = await status();
  assert.ok(s.free > 0 && s.total > s.free && s.originals > 0 && s.backup);
  assert.ok([a, b].every((u) => s.trash.some((t) => t.id === u.item.id)));
  assert.equal((await call('GET', `/-/thumb/${a.item.id}.webp`)).status, 200); // only for you
  assert.equal((await fetch(a.thumbnail)).status, 404);
  await call('POST', '/api/erase', { body: { ids: [a.item.id, c.item.id] } });
  assert.equal((await fetch(c.file)).status, 200); // not in the trash, so not erased
  assert.ok(!(await status()).trash.some((t) => t.id === a.item.id));
  assert.ok(!readdirSync(path.join(dir, 'data/files')).includes(`${a.item.id}.png`));
  await call('POST', '/api/restore', { body: { ids: [b.item.id] } });
  assert.equal((await fetch(b.file)).status, 200);
});

test('a repeated upload after a lost connection is not saved twice', async () => {
  const headers = { authorization: `Bearer ${key}`, 'x-upload-id': 'same-one' };
  const one = await upload(await png(), 'once.png', headers);
  assert.equal((await upload(await png(), 'once.png', headers)).item.id, one.item.id);
});

test('an upload from the site answers at once, and its Discord copy is still made', async () => {
  const clip = film('site.webm', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8');
  const v = await upload(clip, 'site.webm', { authorization: `Bearer ${key}`, 'x-upload-id': 'from-the-site' });
  const made = () => readdirSync(path.join(dir, 'data/converted')).some((f) => f.startsWith(`${v.item.id}.light`) && f.endsWith('.mp4'));
  for (let i = 0; i < 100 && !made(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(made());
});

test('a backup can be downloaded, by you only', async () => {
  assert.equal((await fetch(`${site}/api/backup`)).status, 401);
  const res = await call('GET', '/api/backup');
  assert.match(res.headers.get('content-disposition'), /perch-\d{4}-\d\d-\d\d\.db/);
  assert.match(Buffer.from(await res.arrayBuffer()).toString('latin1', 0, 15), /^SQLite format 3/);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(readdirSync(path.join(dir, 'data/tmp')), []);
});

test('a new key retires the old one, and guessing passwords gets locked out', async () => {
  await call('POST', '/api/new-key', { body: {} });
  assert.equal((await upload(await png(), 'a.png')).status, 401);
  const tries = [];
  for (let i = 0; i < 12; i++) tries.push((await call('POST', '/api/login', { body: { password: 'guess' } })).status);
  assert.equal(tries[0], 401);
  assert.equal(tries.at(-1), 429);
});
