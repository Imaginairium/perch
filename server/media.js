import { execFile } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { access, open, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { COPIES, DATA, db, FILES, newKey, settings, THUMBS } from './db.js';

const run = promisify(execFile);
sharp.cache(false);
const THUMB_PX = 720;

export const filePath = (m) => path.join(FILES, `${m.id}.${m.ext}`);
export const thumbPath = (id) => path.join(THUMBS, `${id}.webp`);

/* Look at the first bytes, not the file name, so nothing but media gets in. */
export async function sniff(file, heic = false) {
  const fh = await open(file);
  const b = Buffer.alloc(64);
  try { await fh.read(b, 0, 64, 0); } finally { await fh.close(); }
  const at = (i, s) => b.toString('latin1', i, i + s.length) === s;
  if (at(0, '\x89PNG')) return ['image', 'png', 'image/png'];
  if (at(0, '\xff\xd8\xff')) return ['image', 'jpg', 'image/jpeg'];
  if (at(0, 'GIF8')) return ['gif', 'gif', 'image/gif'];
  if (at(0, 'RIFF') && at(8, 'WEBP')) return ['image', 'webp', 'image/webp'];
  if (at(4, 'ftyp')) {
    if (at(8, 'avif') || at(8, 'avis')) return ['image', 'avif', 'image/avif'];
    if (['heic', 'heix', 'heim', 'heis', 'mif1'].some((brand) => at(8, brand))) return heic ? ['image', 'heic', 'image/heic'] : null;
    return at(8, 'qt') ? ['video', 'mov', 'video/quicktime'] : ['video', 'mp4', 'video/mp4'];
  }
  if (b.readUInt32BE(0) === 0x1a45dfa3) {
    return b.includes('webm') ? ['video', 'webm', 'video/webm'] : ['video', 'mkv', 'video/x-matroska'];
  }
  return null;
}

async function probeVideo(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height:stream_side_data=rotation:format=duration', '-of', 'json', file],
  { timeout: 30000 });
  const info = JSON.parse(stdout);
  const s = info.streams?.[0];
  if (!s?.width) throw new Error('no video stream');
  const turned = Math.abs(s.side_data_list?.find((d) => d.rotation)?.rotation || 0) % 180 === 90;
  return { w: turned ? s.height : s.width, h: turned ? s.width : s.height, duration: Number(info.format?.duration) || null };
}

/* Work out size, color and a small preview. Throws if the file is damaged. */
export async function inspect(tmp, kind, thumb, upright = false) {
  if (kind === 'video') {
    const v = await probeVideo(tmp);
    const { stdout } = await run('ffmpeg', ['-v', 'error', '-ss', String(Math.min(1, (v.duration || 0) / 10)), '-i', tmp,
      '-frames:v', '1', '-vf', `scale='min(${THUMB_PX * 2},iw)':-2`, '-f', 'image2pipe', '-c:v', 'png', '-'],
    { timeout: 60000, encoding: 'buffer', maxBuffer: 64e6 });
    return { ...v, color: await makeThumb(stdout, thumb) };
  }
  const meta = await sharp(tmp).metadata();
  const color = await makeThumb(tmp, thumb, upright);
  const { width: w, height: h } = upright ? meta : meta.autoOrient;
  return { w, h, duration: null, color };
}

/* upright: the picture was turned already, whatever its details say. */
async function makeThumb(input, out, upright = false) {
  const img = sharp(input, { failOn: 'error' });
  const small = await (upright ? img : img.autoOrient())
    .resize({ width: THUMB_PX, height: THUMB_PX, fit: 'outside', withoutEnlargement: true })
    .webp({ quality: 78 }).toBuffer();
  await sharp(small).toFile(out);
  const { data } = await sharp(small).flatten({ background: '#888' }).toColourspace('srgb')
    .resize(1, 1, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  return '#' + [...data.subarray(0, 3)].map((n) => n.toString(16).padStart(2, '0')).join('');
}

const ABC = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const WORDS = [
  'amber brave calm clever cosmic crisp dusty early fuzzy gentle golden happy hidden icy jolly lively lucky mellow misty noble odd paper plain proud quick quiet rapid rosy royal rusty salty shy silver sleepy snowy soft sunny swift tidy tiny velvet warm wild witty'.split(' '),
  'acorn badger beacon biscuit canyon cedar cloud comet coral cricket ember falcon fern finch fjord fox garden harbor heron island jacket kettle lagoon lantern lemon maple marble meadow moth nest ocean otter pebble pepper pine planet pond rabbit raven river robin sparrow teapot thicket tiger trail tulip violet walnut whale willow'.split(' '),
];
const pick = (list) => list[randomInt(list.length)];
const taken = db.prepare('SELECT 1 FROM media WHERE id = ?1 UNION ALL SELECT 1 FROM links WHERE id = ?1 UNION ALL SELECT 1 FROM photos WHERE id = ?1');
export const nameTaken = (id) => Boolean(taken.get(id));
const random = (n) => Array.from({ length: n }, () => pick(ABC)).join('');
const slug = (name) => name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '') || 'file';
export function newId(style, filename) {
  for (;;) {
    const id = style === 'date' ? `${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}-${random(3)}`
      : style === 'name' ? `${slug(filename)}-${random(4)}`
      : style === 'words'
      ? `${pick(WORDS[0])}-${pick(WORDS[1])}-${randomInt(100, 10000)}`
      : random(style === 'long' ? 16 : 7);
    if (!nameTaken(id)) return id;
  }
}

const insert = db.prepare(`INSERT INTO media (id, ext, kind, mime, name, size, w, h, duration, color, created, delete_key, source)
  VALUES (:id, :ext, :kind, :mime, :name, :size, :w, :h, :duration, :color, :created, :delete_key, :source)`);

/* Takes a finished temporary file and turns it into a gallery item. The source is where it came from: 'phone' or 'pc'. */
export async function addMedia(tmp, filename, source = 'pc') {
  const bad = (msg) => Object.assign(new Error(msg), { statusCode: 415 });
  const type = await sniff(tmp);
  if (!type) throw bad('Only images (PNG, JPG, WebP, AVIF), GIFs and videos (MP4, WebM, MOV, MKV) can be uploaded');
  const [kind, ext, mime] = type;
  const name = path.basename(String(filename || '')).replace(/\.[^.]+$/, '').slice(0, 200) || 'Untitled';
  const id = newId(settings().linkStyle, name);
  let info;
  try {
    info = await inspect(tmp, kind, thumbPath(id));
  } catch (err) {
    console.error('Could not read upload:', err.message);
    await rm(thumbPath(id), { force: true });
    throw bad("This file looks damaged, so it wasn't saved");
  }
  const item = { id, ext, kind, mime, name, size: (await stat(tmp)).size, created: Date.now(), delete_key: newKey(), source, ...info };
  await rename(tmp, filePath(item));
  insert.run(item);
  return get(id);
}

const byId = db.prepare('SELECT * FROM media WHERE id = ?');
export const get = (id) => byId.get(id);
export const getLive = (id) => {
  const m = byId.get(id);
  return m && !m.deleted ? m : undefined;
};
export const list = () => db.prepare('SELECT * FROM media WHERE deleted IS NULL ORDER BY created DESC').all().map(publicItem);
export const preparing = new Map(); // id -> percent, for videos and GIFs whose copy is being made right now
export const publicItem = ({ delete_key, deleted, mime, lock, ...m }) => ({ ...m, preparing: preparing.get(m.id) ?? null, locked: Boolean(lock), fav: Boolean(m.fav), embed: m.embed === null ? null : Boolean(m.embed) });

export const setDeleted = (id, on) =>
  db.prepare('UPDATE media SET deleted = ? WHERE id = ?').run(on ? Date.now() : null, id);
export const setLock = (id, lock) => db.prepare('UPDATE media SET lock = ? WHERE id = ?').run(lock, id);
export const countOpen = (id) => db.prepare('UPDATE media SET opens = opens + 1 WHERE id = ?').run(id);
export function edit(id, { name, fav, embed, source }) {
  if (typeof name === 'string' && name.trim()) db.prepare('UPDATE media SET name = ? WHERE id = ?').run(name.trim().slice(0, 200), id);
  if (source === 'phone' || source === 'pc') db.prepare('UPDATE media SET source = ? WHERE id = ?').run(source, id);
  if (typeof fav === 'boolean') db.prepare('UPDATE media SET fav = ? WHERE id = ?').run(Number(fav), id);
  if (embed === null || typeof embed === 'boolean') db.prepare('UPDATE media SET embed = ? WHERE id = ?').run(embed === null ? null : Number(embed), id);
}

/* Other formats people can download. Each is made once, one at a time, then kept. */
export const formats = (m) => (m.kind === 'video' ? [] : m.kind === 'gif' ? ['mp4'] : ['png', 'jpg', 'webp'].filter((e) => e !== m.ext));
const making = new Map();
let line = Promise.resolve();
export function convert(m, ext) {
  const out = path.join(COPIES, `${m.id}.${ext}`);
  if (!making.has(out)) {
    const job = line.then(async () => {
      if (await access(out).then(() => true, () => false)) return out;
      const tmp = path.join(COPIES, `.${newKey()}.${ext}`);
      try {
        if (ext === 'mp4') {
          await run('ffmpeg', ['-v', 'error', '-i', filePath(m), '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', tmp], { timeout: 180000 });
        } else {
          const img = sharp(filePath(m)).autoOrient();
          if (ext === 'jpg') await img.flatten({ background: '#fff' }).jpeg({ quality: 92 }).toFile(tmp);
          else await img.toFormat(ext, ext === 'webp' ? { quality: 90 } : {}).toFile(tmp);
        }
        await rename(tmp, out);
        return out;
      } finally { await rm(tmp, { force: true }); }
    });
    making.set(out, job);
    line = job.catch(() => {});
    job.catch(() => {}).finally(() => making.delete(out));
  }
  return making.get(out);
}

/* Deleted items stop working at once; their files wait in the trash first, so they can be restored. */
export const trash = () => db.prepare('SELECT id, name, kind, ext, size, deleted FROM media WHERE deleted IS NOT NULL ORDER BY deleted DESC').all();
export async function erase(m) {
  if (!m?.deleted) return;
  db.prepare('DELETE FROM media WHERE id = ?').run(m.id);
  await rm(filePath(m), { force: true });
  await rm(thumbPath(m.id), { force: true });
  for (const f of await readdir(COPIES)) if (f.startsWith(`${m.id}.`)) await rm(path.join(COPIES, f), { force: true });
}
export async function purge(olderThan = settings().trashDays * 864e5) {
  for (const m of db.prepare('SELECT * FROM media WHERE deleted < ?').all(Date.now() - olderThan)) await erase(m);
}

/* Keep some room free: a completely full disk could damage the database. */
const RESERVE = 300e6;
export async function roomFor(bytes = 0, reserve = RESERVE) {
  const { bavail, bsize } = await statfs(DATA);
  return bavail * bsize - bytes > reserve;
}
