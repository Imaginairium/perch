/* The phone's photo library. It is kept apart from Files on purpose: nothing in here has a public link.
   Sharing a photo makes an ordinary file in Files from it, without the location, and that gets the link. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync } from 'node:fs';
import { access, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { DATA, db, newKey, settings, TMP } from './db.js';
import { addMedia, getLive, inspect, newId, roomFor, sniff } from './media.js';

const run = promisify(execFile);
export const PHOTOS = path.join(DATA, 'photos'); // originals: <id>.<ext>, and <id>.<role>.<ext> for what belongs to them
export const PHOTO_THUMBS = path.join(DATA, 'photo-thumbs');
export const PHOTO_VIEWS = path.join(DATA, 'photo-views'); // screen-size copies; safe to delete
const INCOMING = path.join(DATA, 'incoming'); // half-sent uploads, so a phone can carry on where it stopped
for (const dir of [PHOTOS, PHOTO_THUMBS, PHOTO_VIEWS, INCOMING]) mkdirSync(dir, { recursive: true });

export const PART = 16 * 1024 * 1024;
const KEEP_INCOMING = 7 * 864e5;
/* main: what you see. live: the clip of a Live Photo. original: before your edits. raw: the camera's raw file. */
const ROLES = ['main', 'live', 'original', 'raw'];
const bad = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

/* ---------- The list ---------- */
const byId = db.prepare('SELECT * FROM photos WHERE id = ?');
const byHash = db.prepare('SELECT * FROM photos WHERE hash = ? AND purged = 0 ORDER BY deleted IS NOT NULL, added LIMIT 1');
const byAsset = db.prepare('SELECT p.* FROM photo_assets a JOIN photos p ON p.id = a.photo WHERE a.asset = ?');
const partsOf = db.prepare('SELECT role, ext, name, size, hash FROM photo_parts WHERE photo = ?');
const assetsOf = db.prepare('SELECT asset, modified FROM photo_assets WHERE photo = ?');
const since = db.prepare('SELECT * FROM photos WHERE changed > ? ORDER BY changed LIMIT ?');
const latest = db.prepare('SELECT COALESCE(MAX(changed), 0) AS n FROM photos');
const touch = db.prepare('UPDATE photos SET changed = (SELECT MAX(changed) + 1 FROM photos) WHERE id = ?');

export const get = (id) => byId.get(id);
export const usable = (id) => { const p = byId.get(id); return p && !p.purged ? p : undefined; };
const mainFile = (p) => `${p.id}.${p.ext}`;
const partFile = (p, part) => `${p.id}.${part.role}.${part.ext}`;

export const publicPhoto = ({ changed, mime, shared, hash, ...p }) => ({
  ...p, fav: Boolean(p.fav), purged: Boolean(p.purged),
  shared: shared && getLive(shared) ? shared : null,
  parts: partsOf.all(p.id).map(({ role, ext, size }) => ({ role, ext, size })),
  assets: assetsOf.all(p.id),
});
/* Only what changed since the last time you asked. Erased photos stay in the list as "purged", so phones hear about it. */
export function sync(from, limit = 1000) {
  const { n } = latest.get();
  const reset = from > n; // the database was put back from a backup
  const rows = since.all(reset ? 0 : from, limit);
  return { photos: rows.map(publicPhoto), cursor: rows.at(-1)?.changed ?? n, more: rows.length === limit, reset };
}
export const totals = () => db.prepare(`SELECT COUNT(*) AS photos,
  COALESCE(SUM(size), 0) + (SELECT COALESCE(SUM(size), 0) FROM photo_parts) AS photoBytes FROM photos WHERE purged = 0`).get();

export function setFav(id, fav) {
  db.prepare('UPDATE photos SET fav = ? WHERE id = ?').run(Number(fav), id);
  touch.run(id);
}
export function setDeleted(id, on) {
  db.prepare('UPDATE photos SET deleted = ? WHERE id = ? AND purged = 0').run(on ? Date.now() : null, id);
  touch.run(id);
}
/* The shared copies of these photos came or went, so phones should look again. */
export function sharesChanged(mediaIds) {
  for (const m of mediaIds) for (const { id } of db.prepare('SELECT id FROM photos WHERE shared = ?').all(m)) touch.run(id);
}

export async function erase(p) {
  if (!p?.deleted || p.purged) return;
  db.prepare("UPDATE photos SET purged = 1, name = '', color = NULL WHERE id = ?").run(p.id);
  touch.run(p.id);
  const parts = partsOf.all(p.id);
  db.prepare('DELETE FROM photo_parts WHERE photo = ?').run(p.id);
  for (const f of [path.join(PHOTOS, mainFile(p)), ...parts.map((x) => path.join(PHOTOS, partFile(p, x))),
    path.join(PHOTO_THUMBS, `${p.id}.webp`), path.join(PHOTO_VIEWS, `${p.id}.jpg`)]) await rm(f, { force: true });
}
export async function purge(olderThan = settings().trashDays * 864e5) {
  for (const p of db.prepare('SELECT * FROM photos WHERE purged = 0 AND deleted < ?').all(Date.now() - olderThan)) await erase(p);
  for (const dir of await readdir(INCOMING)) {
    if (finishing.has(dir)) continue;
    const { mtimeMs } = await stat(path.join(INCOMING, dir));
    if (Date.now() - mtimeMs > KEEP_INCOMING) await rm(path.join(INCOMING, dir), { recursive: true, force: true });
  }
}

/* Is everything that belongs to these photos really here? A phone asks before it frees up space. */
export async function intact(ids) {
  const good = [];
  for (const id of ids) {
    const p = byId.get(id);
    if (!p || p.deleted || p.purged) continue;
    const files = [[mainFile(p), p.size], ...partsOf.all(id).map((x) => [partFile(p, x), x.size])];
    const sizes = await Promise.all(files.map(([f]) => stat(path.join(PHOTOS, f)).then((s) => s.size, () => -1)));
    if (files.every(([, size], i) => sizes[i] === size)) good.push(id);
  }
  return good;
}

/* ---------- Receiving ---------- */
const cleanName = (name) => path.basename(String(name || '')).slice(0, 200);
const cleanExt = (name) => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] || 'bin').toLowerCase();

function readManifest(body) {
  const { asset, modified, taken, fav, name, files } = body || {};
  if (typeof asset !== 'string' || !asset || asset.length > 200) throw bad('Missing asset');
  if (!Array.isArray(files) || !files.length || files.length > ROLES.length) throw bad('Missing files');
  const seen = new Set();
  const list = files.map((f) => {
    if (!ROLES.includes(f?.role) || seen.has(f.role)) throw bad('Unknown kind of file');
    seen.add(f.role);
    if (!Number.isSafeInteger(f.size) || f.size < 1) throw bad('A file is empty');
    if (!/^[0-9a-f]{64}$/.test(f.hash)) throw bad('Missing checksum');
    return { role: f.role, name: cleanName(f.name), size: f.size, hash: f.hash };
  });
  if (!seen.has('main')) throw bad('Missing the main file');
  const when = (v) => (Number.isFinite(v) ? Math.round(v) : Date.now());
  return { asset, modified: when(modified), taken: when(taken), fav: Boolean(fav), name: cleanName(name || list[0].name), files: list };
}
const partsIn = (f) => Math.ceil(f.size / PART);
const partSize = (f, n) => Math.min(PART, f.size - n * PART);
const folder = (id) => path.join(INCOMING, id);
const manifestOf = async (id) => JSON.parse(await readFile(path.join(folder(id), 'manifest.json'), 'utf8').catch(() => 'null'));
async function missing(id, files) {
  const have = new Set(await readdir(folder(id)).catch(() => []));
  return Object.fromEntries(files.map((f) => [f.role, Array.from({ length: partsIn(f) }, (_, n) => n).filter((n) => !have.has(`${f.role}.${n}`))]));
}

/* Remember which photo on the phone this is. After an edit it points to the new version, and the old one goes to the trash. */
function link(m, p) {
  const before = byAsset.get(m.asset);
  db.prepare('INSERT INTO photo_assets (asset, photo, modified) VALUES (?, ?, ?) ON CONFLICT (asset) DO UPDATE SET photo = excluded.photo, modified = excluded.modified')
    .run(m.asset, p.id, m.modified);
  if (p.deleted) setDeleted(p.id, false);
  if (Boolean(p.fav) !== m.fav) setFav(p.id, m.fav);
  touch.run(p.id);
  if (before && before.id !== p.id && !before.purged && !before.deleted && !assetsOf.all(before.id).length) setDeleted(before.id, true);
  return byId.get(p.id);
}

/* The phone's record of a photo changed, but not the picture: it was made a favorite, for example. */
export function seen({ asset, modified, fav }) {
  const p = byAsset.get(asset);
  if (!p || p.purged) return false;
  db.prepare('UPDATE photo_assets SET modified = ? WHERE asset = ?').run(modified, asset);
  if (typeof fav === 'boolean') db.prepare('UPDATE photos SET fav = ? WHERE id = ?').run(Number(fav), p.id);
  touch.run(p.id);
  return true;
}

const complete = (p, files) => {
  const have = new Map(partsOf.all(p.id).map((x) => [x.role, x.hash]));
  return files.every((f) => f.role === 'main' || have.get(f.role) === f.hash);
};

/* A phone announces a photo. Answers "done" when it is here already, or which pieces to send. */
export async function begin(body) {
  const m = readManifest(body);
  const mine = byAsset.get(m.asset);
  if (mine && (mine.deleted || mine.purged) && !body.again) return { state: 'deleted', id: mine.id }; // you deleted it from Perch on purpose
  const main = m.files.find((f) => f.role === 'main');
  const same = byHash.get(main.hash);
  if (same && complete(same, m.files) && (same.deleted ? await usableAgain(same) : (await intact([same.id])).length)) {
    return { state: 'done', photo: publicPhoto(link(m, same)) };
  }
  const total = m.files.reduce((n, f) => n + f.size, 0);
  const id = createHash('sha256').update(m.files.map((f) => `${f.role}:${f.hash}:${f.size}`).sort().join()).digest('hex').slice(0, 32);
  // Pieces are joined into a second copy before they are erased, so twice the room is needed for a moment.
  if (!(await roomFor(total * 2))) throw bad('The server is almost out of disk space, so nothing was saved', 507);
  await mkdir(folder(id), { recursive: true });
  const tmp = path.join(folder(id), `.${newKey()}`);
  await writeFile(tmp, JSON.stringify(m));
  await rename(tmp, path.join(folder(id), 'manifest.json'));
  const need = await missing(id, m.files);
  if (Object.values(need).every((list) => !list.length)) return { state: 'done', photo: publicPhoto(await finish(id)) };
  return { state: 'send', upload: id, partSize: PART, need };
}
const usableAgain = (p) => access(path.join(PHOTOS, mainFile(p))).then(() => true, () => false);

/* One piece. Pieces may come in any order and more than once. The last one finishes the photo. */
export async function receive(id, role, n, body) {
  if (!/^[0-9a-f]{32}$/.test(id)) throw bad('Unknown upload', 410);
  if (finishing.has(id)) { body.resume(); return { state: 'done', photo: publicPhoto(await finishing.get(id)) }; }
  const m = await manifestOf(id);
  const f = m?.files.find((x) => x.role === role);
  if (!f || !(n >= 0 && n < partsIn(f))) { body.resume(); throw bad('This upload is not expected. Start it again.', m ? 400 : 410); }
  if (!(await roomFor(f.size))) { body.resume(); throw bad('The server is almost out of disk space, so nothing was saved', 507); }
  const tmp = path.join(folder(id), `.${newKey()}`);
  try {
    await pipeline(body, createWriteStream(tmp));
    if ((await stat(tmp)).size !== partSize(f, n)) throw bad('That piece has the wrong size');
    await rename(tmp, path.join(folder(id), `${role}.${n}`));
  } finally { await rm(tmp, { force: true }).catch(() => {}); }
  const need = await missing(id, m.files);
  if (Object.values(need).some((list) => list.length)) return { state: 'send' };
  return { state: 'done', photo: publicPhoto(await finish(id)) };
}

const finishing = new Map(); // upload id -> promise of the photo
let free = 2; // a phone can send thousands at once; the site should stay quick
const waiting = [];
async function inTurn(job) {
  if (free) free--; else await new Promise((r) => { waiting.push(r); });
  try { return await job(); } finally { const next = waiting.shift(); if (next) next(); else free++; }
}
function finish(id) {
  if (!finishing.has(id)) finishing.set(id, inTurn(() => assemble(id)).finally(() => finishing.delete(id)));
  return finishing.get(id);
}

async function join(id, f, out) {
  const hash = createHash('sha256');
  const to = await open(out, 'w');
  try {
    for (let n = 0; n < partsIn(f); n++) {
      for await (const chunk of createReadStream(path.join(folder(id), `${f.role}.${n}`), { highWaterMark: 1 << 20 })) {
        hash.update(chunk);
        await to.writeFile(chunk);
      }
    }
    await to.sync(); // really on the disk before a phone is told it may delete its copy
  } finally { await to.close(); }
  return hash.digest('hex') === f.hash;
}

async function assemble(id) {
  const m = await manifestOf(id);
  if (!m) throw bad('Start this upload again', 410);
  const main = m.files.find((f) => f.role === 'main');
  const made = [];
  const thumb = path.join(TMP, `${newKey()}.webp`);
  try {
    for (const f of m.files) {
      const tmp = path.join(TMP, newKey());
      made.push([f, tmp]);
      if (!(await join(id, f, tmp))) {
        await rm(folder(id), { recursive: true, force: true });
        throw bad('The file changed on the way here. Send it again.', 422);
      }
    }
    const file = made.find(([f]) => f === main)[1];
    const type = await sniff(file, true);
    if (!type) throw bad("Perch can't show this kind of file", 415);
    const [kind, ext, mime] = type;
    let info;
    try {
      info = ext === 'heic' ? await withJpeg(file, (jpg) => inspect(jpg, kind, thumb, true)) : await inspect(file, kind, thumb);
    } catch (err) {
      console.error('Could not read photo:', err.message);
      throw bad('This file looks damaged', 415);
    }
    // The same picture may already be here without, say, its Live Photo clip. Then only add what's new.
    let p = byHash.get(main.hash);
    const fresh = !p;
    if (fresh) p = { id: newId('long', m.name), ext, kind, mime, name: m.name.replace(/\.[^.]+$/, '') || 'Photo', size: main.size, hash: main.hash, fav: Number(m.fav), taken: m.taken, added: Date.now(), ...info };
    await rename(file, path.join(PHOTOS, mainFile(p)));
    await rename(thumb, path.join(PHOTO_THUMBS, `${p.id}.webp`));
    const parts = made.filter(([f]) => f !== main).map(([f, tmp]) => [{ ...f, ext: cleanExt(f.name) }, tmp]);
    for (const [part, tmp] of parts) await rename(tmp, path.join(PHOTOS, partFile(p, part)));
    db.exec('BEGIN');
    try {
      if (fresh) {
        db.prepare(`INSERT INTO photos (id, ext, kind, mime, name, size, hash, w, h, duration, color, fav, taken, added, changed)
          VALUES (:id, :ext, :kind, :mime, :name, :size, :hash, :w, :h, :duration, :color, :fav, :taken, :added, (SELECT COALESCE(MAX(changed), 0) + 1 FROM photos))`).run(p);
      }
      for (const [x] of parts) db.prepare('INSERT OR REPLACE INTO photo_parts (photo, role, ext, name, size, hash) VALUES (?, ?, ?, ?, ?, ?)').run(p.id, x.role, x.ext, x.name, x.size, x.hash);
      p = link(m, byId.get(p.id));
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    await rm(folder(id), { recursive: true, force: true });
    return p;
  } catch (err) {
    if (err.statusCode === 415) await rm(folder(id), { recursive: true, force: true }); // sending it again won't help
    throw err;
  } finally {
    for (const [, tmp] of made) await rm(tmp, { force: true });
    await rm(thumb, { force: true });
  }
}

/* ---------- Looking at them ---------- */
/* iPhone pictures are HEIC, which most browsers can't show. The decoder already turns them the right way up. */
async function withJpeg(file, use) {
  const jpg = path.join(TMP, `${newKey()}.jpg`);
  try {
    const args = ['-q', '95', file, jpg];
    await run('heif-dec', args, { timeout: 120000 }).catch((err) => { if (err.code !== 'ENOENT') throw err; return run('heif-convert', args, { timeout: 120000 }); });
    return await use(jpg);
  } finally { await rm(jpg, { force: true }); }
}
const readable = (p, use) => {
  const file = path.join(PHOTOS, mainFile(p));
  return p.ext === 'heic' ? withJpeg(file, (jpg) => use(sharp(jpg))) : use(sharp(file).autoOrient());
};

const making = new Map();
/* A picture sized for a screen, in a form every browser shows. */
export async function view(p) {
  const name = `${p.id}.jpg`;
  const out = path.join(PHOTO_VIEWS, name);
  if (await access(out).then(() => true, () => false)) return name;
  if (!making.has(name)) {
    making.set(name, inTurn(async () => {
      const tmp = path.join(TMP, `${newKey()}.jpg`);
      await readable(p, (img) => img.resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 86 }).toFile(tmp));
      await rename(tmp, out);
      return name;
    }).finally(() => making.delete(name)));
  }
  return making.get(name);
}
export const partNamed = (p, role) => { const x = partsOf.all(p.id).find((y) => y.role === role); return x && { file: partFile(p, x), name: x.name }; };
export const fileOf = mainFile;

/* ---------- Sharing ---------- */
const sharing = new Map();
/* An ordinary file in Files, full size but without location and other details about you. Made once per photo. */
export function share(p) {
  const old = p.shared && getLive(p.shared);
  if (old) return Promise.resolve({ item: old, fresh: false });
  if (!sharing.has(p.id)) sharing.set(p.id, inTurn(() => makeShared(p)).finally(() => sharing.delete(p.id)));
  return sharing.get(p.id);
}
async function makeShared(p) {
  const src = path.join(PHOTOS, mainFile(p));
  if (!(await roomFor(p.size * 2))) throw bad('The server is almost out of disk space', 507);
  let tmp = path.join(TMP, newKey());
  try {
    if (p.kind === 'video') tmp = await cleanVideo(src, tmp);
    else if (p.kind === 'gif') await pipeline(createReadStream(src), createWriteStream(tmp));
    else {
      await readable(p, (img) => (p.ext === 'png' ? img.png() : p.ext === 'webp' || p.ext === 'avif' ? img.webp({ quality: 92 }) : img.jpeg({ quality: 93 })).toFile(tmp));
    }
    const item = await addMedia(tmp, `${p.name}.${p.ext}`, 'phone');
    db.prepare('UPDATE photos SET shared = ? WHERE id = ?').run(item.id, p.id);
    touch.run(p.id);
    return { item, fresh: true };
  } finally { await rm(tmp, { force: true }); }
}
async function cleanVideo(src, base) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', src], { timeout: 30000 });
  const tag = stdout.trim().startsWith('hevc') ? ['-tag:v', 'hvc1'] : [];
  for (const ext of ['mp4', 'mov']) { // some sound formats only fit in a mov
    const out = `${base}.${ext}`;
    try {
      await run('ffmpeg', ['-v', 'error', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', ...tag, '-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', out], { timeout: 600000 });
      return out;
    } catch (err) {
      await rm(out, { force: true });
      if (ext === 'mov') throw err;
    }
  }
}
