// The iPhone app's side of the server: signing in, sending photos in pieces, syncing, sharing and the trash.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import sharp from 'sharp';

const dir = mkdtempSync(path.join(tmpdir(), 'perch-photos-'));
const data = path.join(dir, 'data');
const port = 25000 + Math.floor(Math.random() * 9000);
const site = `http://localhost:${port}`;
let server;
let token;

const call = async (method, url, body, headers = {}) => {
  const res = await fetch(site + url, { method, redirect: 'manual', headers: { authorization: `Bearer ${token}`, 'x-perch': '1', ...(body && { 'content-type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, ...(type.includes('json') ? await res.json() : { bytes: Buffer.from(await res.arrayBuffer()) }) };
};
const sha = (b) => createHash('sha256').update(b).digest('hex');
const put = async (url, bytes) => {
  const res = await fetch(site + url, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'x-perch': '1', 'content-type': 'application/octet-stream' }, body: bytes });
  return { status: res.status, ...(await res.json()) };
};
const announce = (asset, files, more = {}) => call('POST', '/api/photos/begin', {
  asset, modified: 1000, taken: 1700000000000, fav: false, ...more,
  files: files.map(([role, name, bytes]) => ({ role, name, size: bytes.length, hash: sha(bytes) })),
});
async function send(asset, files, more) {
  let answer = await announce(asset, files, more);
  if (answer.state !== 'send') return answer;
  const { upload, partSize, need } = answer;
  for (const [role, , bytes] of files) for (const n of need[role].reverse()) answer = await put(`/api/photos/up/${upload}/${role}/${n}`, bytes.subarray(n * partSize, (n + 1) * partSize));
  return answer;
}
const picture = (color, w = 60, h = 40) => sharp({ create: { width: w, height: h, channels: 3, background: color } });
const jpg = (color) => picture(color).jpeg().withExif({ IFD3: { GPSLatitude: '51/1 30/1 0/1', GPSLatitudeRef: 'N' } }).toBuffer();
const start = async () => {
  server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, DATA_DIR: data, PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => { server.stdout.once('data', r); });
};
before(start);
after(() => { server.kill(); rmSync(dir, { recursive: true, force: true }); });

test('a phone signs in once and can be signed out from the site', async () => {
  const at = (body) => fetch(`${site}/api/devices`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await at({ password: 'correct horse' })).status, 409);
  const setup = await fetch(`${site}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"correct horse"}' });
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  assert.equal((await at({ password: 'wrong' })).status, 401);
  const phone = await (await at({ password: 'correct horse', name: 'Test iPhone' })).json();
  token = 'nope';
  assert.equal((await call('GET', '/api/photos')).status, 401);
  token = phone.token;
  const me = await call('GET', '/api/me');
  assert.equal(me.state, 'in');
  // The app compares both to say which of the two needs an update.
  assert.match(me.version, /^\d+\.\d+\.\d+$/);
  assert.match(me.oldestApp, /^\d+\.\d+\.\d+$/);
  const nonce = 'a-nonce-from-the-phone';
  assert.equal((await call('GET', `/api/hello?device=${phone.id}&nonce=${nonce}`)).proof, createHmac('sha256', sha(phone.token)).update(nonce).digest('hex'));
  const extra = await (await at({ password: 'correct horse' })).json();
  const list = await (await fetch(`${site}/api/devices`, { headers: { cookie } })).json();
  assert.deepEqual(list.map((d) => d.name).sort(), ['Test iPhone', 'iPhone']);
  assert.ok(!JSON.stringify(list).includes(phone.token));
  await call('DELETE', `/api/devices/${extra.id}`);
  assert.equal((await call('GET', '/api/me', null, { authorization: `Bearer ${extra.token}` })).state, 'out');
});

test('a photo arrives whole, once, and stays private', async () => {
  const bytes = await jpg('#3366cc');
  const { state, photo } = await send('A/L0/001', [['main', 'IMG_0001.JPG', bytes]], { fav: true });
  assert.equal(state, 'done');
  assert.deepEqual([photo.name, photo.ext, photo.w, photo.h, photo.taken, photo.fav, photo.shared], ['IMG_0001', 'jpg', 60, 40, 1700000000000, true, null]);
  assert.deepEqual(photo.assets, [{ asset: 'A/L0/001', modified: 1000 }]);
  assert.deepEqual((await call('GET', `/api/photos/${photo.id}/file`)).bytes, bytes);
  for (const url of [`/${photo.id}`, `/${photo.id}.jpg`, `/-/thumb/${photo.id}.webp`]) assert.equal((await fetch(site + url)).status, 404, url);
  for (const what of ['file', 'thumb', 'view']) assert.equal((await fetch(`${site}/api/photos/${photo.id}/${what}`)).status, 401);
  assert.equal((await call('GET', '/api/items')).length, undefined);
  // The same photo under another name on the phone is not sent again.
  const again = await announce('B/L0/001', [['main', 'copy.JPG', bytes]], { fav: true });
  assert.deepEqual([again.state, again.photo.id, again.photo.assets.length], ['done', photo.id, 2]);
});

test('big files go in pieces, survive a restart, and damaged ones are refused', async () => {
  const film = path.join(dir, 'big.mov');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10:duration=2', '-pix_fmt', 'yuv420p', '-metadata', 'location=+51.5-0.1/', film]);
  const bytes = Buffer.concat([readFileSync(film), Buffer.from([1, 0x20, 0, 8]), Buffer.from('free'), Buffer.alloc(0x1200000)]); // padding, to need two pieces
  const files = [['main', 'IMG_0002.MOV', bytes]];
  const first = await announce('C/L0/001', files);
  assert.deepEqual([first.state, first.need.main], ['send', [0, 1]]);
  assert.equal((await put(`/api/photos/up/${first.upload}/main/1`, bytes.subarray(first.partSize))).state, 'send');
  assert.equal((await put(`/api/photos/up/${first.upload}/main/0`, Buffer.from('short'))).status, 400);
  server.kill();
  await new Promise((r) => { server.once('exit', r); });
  await start();
  assert.deepEqual((await announce('C/L0/001', files)).need.main, [0]);
  const done = await put(`/api/photos/up/${first.upload}/main/0`, bytes.subarray(0, first.partSize));
  assert.deepEqual([done.state, done.photo.kind, done.photo.size], ['done', 'video', bytes.length]);
  assert.equal((await put(`/api/photos/up/${first.upload}/main/0`, bytes.subarray(0, first.partSize))).status, 410); // a late repeat
  const part = await call('GET', `/api/photos/${done.photo.id}/file`, null, { range: 'bytes=0-99' });
  assert.deepEqual([part.status, part.bytes.length], [206, 100]);

  const real = await jpg('#112233');
  const wrong = Buffer.from(real); wrong[50] ^= 255;
  const { upload } = await announce('D/L0/001', [['main', 'x.jpg', real]]);
  assert.equal((await put(`/api/photos/up/${upload}/main/0`, wrong)).status, 422);
  assert.equal((await send('D/L0/001', [['main', 'x.txt', Buffer.from('hello there')]])).status, 415);
  assert.deepEqual(readdirSync(path.join(data, 'incoming')), []);
  assert.deepEqual(readdirSync(path.join(data, 'tmp')), []);
});

test('Live Photos keep their clip, and iPhone pictures show everywhere', async () => {
  const png = path.join(dir, 'tall.png');
  const heic = path.join(dir, 'tall.heic');
  await sharp({ create: { width: 128, height: 256, channels: 3, background: '#000' } }).composite([{ input: await picture('#ff0000', 128, 128).png().toBuffer(), top: 0, left: 0 }]).png().toFile(png);
  execFileSync('heif-enc', ['-q', '90', '-o', heic, png]);
  const { photo } = await send('E/L0/001', [['main', 'IMG_3.HEIC', readFileSync(heic)], ['live', 'IMG_3.MOV', Buffer.from('a little clip')]]);
  assert.deepEqual([photo.ext, photo.w, photo.h, photo.parts], ['heic', 128, 256, [{ role: 'live', ext: 'mov', size: 13 }]]);
  assert.equal((await call('GET', `/api/photos/${photo.id}/part/live`)).bytes.toString(), 'a little clip');
  const view = await call('GET', `/api/photos/${photo.id}/view`);
  assert.equal(view.headers.get('content-type'), 'image/jpeg');
  const { data: px, info } = await sharp(view.bytes).raw().toBuffer({ resolveWithObject: true });
  assert.ok(info.height === 256 && px[0] > 200 && px.at(-3) < 50); // red on top
  assert.deepEqual((await call('POST', '/api/photos/intact', { ids: [photo.id, 'nope'] })).ids, [photo.id]);
  writeFileSync(path.join(data, 'photos', `${photo.id}.live.mov`), 'cut');
  assert.deepEqual((await call('POST', '/api/photos/intact', { ids: [photo.id] })).ids, []);
  assert.equal((await send('E/L0/001', [['main', 'IMG_3.HEIC', readFileSync(heic)], ['live', 'IMG_3.MOV', Buffer.from('a little clip')]])).photo.id, photo.id); // sent again, and repaired
  assert.deepEqual((await call('POST', '/api/photos/intact', { ids: [photo.id] })).ids, [photo.id]);
});

test('an edit replaces the photo and the old version waits in the trash', async () => {
  const before = await jpg('#884422');
  const { photo: old } = await send('F/L0/001', [['main', 'e.jpg', before]]);
  const edited = await jpg('#448822');
  const { photo } = await send('F/L0/001', [['main', 'e.jpg', edited], ['original', 'e.jpg', before]], { modified: 2000 });
  assert.notEqual(photo.id, old.id);
  assert.equal(photo.assets[0].modified, 2000);
  const back = (await call('GET', '/api/photos')).photos.find((p) => p.id === old.id);
  assert.ok(back.deleted && !back.assets.length);
  assert.equal((await announce('F/L0/001', [['main', 'e.jpg', before]], { modified: 3000 })).photo.id, old.id); // undone on the phone
});

test('syncing sends only what changed, and deleting is remembered', async () => {
  const { cursor } = await call('GET', '/api/photos');
  assert.deepEqual((await call('GET', `/api/photos?since=${cursor}`)).photos, []);
  assert.equal((await call('GET', '/api/photos?since=999999')).reset, true);
  const bytes = await jpg('#abcdef');
  const { photo } = await send('G/L0/001', [['main', 'g.jpg', bytes]]);
  await call('PATCH', `/api/photos/${photo.id}`, { fav: true });
  await call('POST', '/api/photos/seen', { list: [{ asset: 'G/L0/001', modified: 5000, fav: true }, { asset: 'unknown', modified: 1 }] });
  const news = await call('GET', `/api/photos?since=${cursor}`);
  assert.deepEqual(news.photos.map((p) => [p.id, p.fav, p.assets[0].modified]), [[photo.id, true, 5000]]);
  await call('POST', '/api/photos/delete', { ids: [photo.id] });
  assert.equal((await announce('G/L0/001', [['main', 'g.jpg', bytes]])).state, 'deleted');
  await call('POST', '/api/photos/erase', { ids: [photo.id] });
  assert.equal(readdirSync(path.join(data, 'photos')).some((f) => f.startsWith(photo.id)), false);
  assert.equal((await call('GET', `/api/photos/${photo.id}/file`)).status, 404);
  const gone = (await call('GET', `/api/photos?since=${news.cursor}`)).photos[0];
  assert.deepEqual([gone.id, gone.purged, gone.assets.length], [photo.id, true, 1]);
  assert.equal((await announce('G/L0/001', [['main', 'g.jpg', bytes]])).state, 'deleted'); // still not sent again by itself
  assert.equal((await send('G/L0/001', [['main', 'g.jpg', bytes]], { again: true })).state, 'done');
});

test('sharing makes a link without the location, once', async () => {
  const bytes = await jpg('#654321');
  assert.ok((await sharp(bytes).metadata()).exif);
  const { photo } = await send('H/L0/001', [['main', 'Beach.jpg', bytes]]);
  const [a, b] = await Promise.all([1, 2].map(() => call('POST', `/api/photos/${photo.id}/share`, {})));
  assert.equal(a.item.id, b.item.id);
  const open = Buffer.from(await (await fetch(a.file)).arrayBuffer());
  assert.equal((await sharp(open).metadata()).exif, undefined);
  assert.equal(a.item.name, 'Beach');
  const find = async () => (await call('GET', '/api/photos')).photos.find((p) => p.id === photo.id).shared;
  assert.equal(await find(), a.item.id);
  await call('POST', '/api/delete', { ids: [a.item.id] });
  assert.equal(await find(), null);
  assert.equal((await fetch(a.file)).status, 404);

  const movie = (await call('GET', '/api/photos')).photos.find((p) => p.kind === 'video');
  const shared = await call('POST', `/api/photos/${movie.id}/share`, {});
  const out = path.join(dir, 'shared.mp4');
  writeFileSync(out, Buffer.from(await (await fetch(shared.file)).arrayBuffer()));
  assert.ok(!execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags', out]).toString().includes('51.5'));
});

test('uploads from the phone and the PC can be told apart', async () => {
  const form = () => { const f = new FormData(); f.append('file', new Blob([Buffer.from(small)]), 'shot.png'); return f; };
  const small = await picture('#123456').png().toBuffer();
  const upload = async (headers) => (await (await fetch(`${site}/api/upload`, { method: 'POST', headers, body: form() })).json()).item;
  const app = await upload({ authorization: `Bearer ${token}` });
  assert.equal(app.source, 'phone');
  assert.equal((await upload({ authorization: `Bearer ${token}`, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/45' })).source, 'pc'); // the Windows app
  const login = await fetch(`${site}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"correct horse"}' });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await upload({ cookie, 'x-perch': '1', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })).source, 'pc');
  assert.equal((await upload({ cookie, 'x-perch': '1', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)' })).source, 'phone');
  assert.equal((await call('PATCH', `/api/items/${app.id}`, { source: 'pc' })).source, 'pc');
  assert.equal((await call('PATCH', `/api/items/${app.id}`, { source: 'toaster' })).source, 'pc');
});
test('a 0.8 library full of backups survives the update to 0.9', async () => {
  const before = await call('GET', '/api/photos');
  const shot = await jpg('#0a7');
  const files = [['main', 'IMG_7001.JPG', shot]];
  const { photo } = await send('from-0.8', files);
  const shared = (await call('POST', `/api/photos/${photo.id}/share`, {})).item.id;
  const form = (name) => { const f = new FormData(); f.append('file', new Blob([shot]), name); return f; };
  const upload = async (name) => (await (await fetch(`${site}/api/upload`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form(name) })).json()).item.id;
  const [named, coded, pc] = [await upload('IMG_7002.jpg'), await upload('0F1E2D3C-4B5A-6978-8796-A5B4C3D2E1F0.jpg'), await upload('ShareX_x9Kd2.png')];
  server.kill();
  await new Promise((r) => { server.once('exit', r); });
  const db = new DatabaseSync(path.join(data, 'perch.db')); // back to how 0.8 left it
  const { user_version: level } = db.prepare('PRAGMA user_version').get();
  db.exec(`ALTER TABLE media DROP COLUMN source; PRAGMA user_version = ${level - 1}`);
  db.close();
  await start();
  const items = await (await fetch(`${site}/api/items`, { headers: { authorization: `Bearer ${token}` } })).json(); // the phone is still signed in
  const from = Object.fromEntries(items.map((m) => [m.id, m.source]));
  assert.deepEqual([from[shared], from[named], from[coded], from[pc]], ['phone', 'phone', 'phone', 'pc']);
  const after = await call('GET', '/api/photos');
  assert.equal(after.photos.length, before.photos.length + 1);
  assert.equal(after.reset, false);
  const again = await announce('from-0.8', files);
  assert.equal(again.state, 'done'); // nothing is sent twice
  assert.equal(again.photo.id, photo.id);
  assert.deepEqual((await call('GET', `/api/photos/${photo.id}/file`)).bytes, shot);
});
test('changing the password signs phones out', async () => {
  await call('POST', '/api/password', { current: 'correct horse', next: 'battery staple' });
  assert.equal((await call('GET', '/api/photos')).status, 401);
});
