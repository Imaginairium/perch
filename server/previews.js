import { execFile } from 'node:child_process';
import { open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { COPIES, newKey, settings } from './db.js';
import { filePath, get, list, preparing } from './media.js';

/* Lighter copies for Discord. It gives up on slow downloads (10 seconds) and big files (50 MB), and it
   only plays videos it can start right away. The original is never changed, and people still get it. */
const run = promisify(execFile);
const MB = 1e6;
const MAX_VIDEO = 45 * MB;
const EXT = { image: 'webp', gif: 'gif', video: 'mp4' };
const MIME = { image: 'image/webp', gif: 'image/gif', video: 'video/mp4' };
const lightName = (m) => `${m.id}.light.${EXT[m.kind]}`;
const exists = (file) => stat(file).then(() => true, () => false);
const ffmpeg = (args, timeout) => run('nice', ['-n', '15', 'ffmpeg', '-v', 'error', '-y', ...args], { timeout });

/* Videos start right away only if their index ("moov") comes before the picture data. */
async function startsFast(file) {
  const fh = await open(file);
  try {
    const b = Buffer.alloc(16);
    for (let at = 0; (await fh.read(b, 0, 16, at)).bytesRead === 16;) {
      const type = b.toString('latin1', 4, 8);
      if (type === 'moov') return true;
      if (type === 'mdat') return false;
      const size = b.readUInt32BE(0) === 1 ? Number(b.readBigUInt64BE(8)) : b.readUInt32BE(0);
      if (size < 8) return false;
      at += size;
    }
    return false;
  } finally { await fh.close(); }
}

async function lightVideo(m, out, lane) {
  const file = filePath(m);
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,pix_fmt', '-of', 'json', file], { timeout: 30000 });
  const { streams } = JSON.parse(stdout);
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const plays = video.codec_name === 'h264' && video.pix_fmt === 'yuv420p' && (!audio || audio.codec_name === 'aac');
  if (plays && m.size <= MAX_VIDEO) {
    if (m.ext === 'mp4' && await startsFast(file)) return false;
    await ffmpeg(['-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', out], 120000); // same picture, reordered
    return true;
  }
  const rate = Math.min(5000, Math.floor((MAX_VIDEO * 0.85 * 8) / 1000 / (m.duration || 120)) - 128); // kbit/s that keeps it under the limit
  if (rate < 300) return false; // over about 12 minutes: too long to look like anything at that size
  const px = rate < 1200 ? 854 : 1280;
  await lane(() => ffmpeg(['-i', file, '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', `scale=w='min(${px},iw)':h='min(${px},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-maxrate', `${rate}k`, '-bufsize', `${rate * 2}k`, '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', out], 36e5));
  return true;
}

async function lightGif(m, out, lane) {
  if (m.size <= 2 * MB) return false;
  await lane(() => ffmpeg(['-i', filePath(m), '-filter_complex',
    "[0:v]scale=w='min(640,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
    '-fps_mode', 'passthrough', '-loop', '0', out], 6e5));
  return true;
}

async function lightImage(m, out) {
  if (m.size <= 0.3 * MB) return false;
  if ((await sharp(filePath(m)).metadata()).pages > 1) return false; // moving WebP
  await sharp(filePath(m)).autoOrient().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toFile(out);
  return true;
}

/* One heavy conversion at a time, so the server stays quick. New uploads don't wait for older files. */
const makeLane = () => {
  let last = Promise.resolve();
  return (job) => { const mine = last.then(job); last = mine.catch(() => {}); return mine; };
};
const fresh = makeLane();
const older = makeLane();

/* The gallery shows which files are still being made ready. */
let announce = () => {};
export const onPreparing = (fn) => { announce = fn; };
async function showing(m, job) {
  preparing.add(m.id);
  announce(m.id);
  try { return await job(); } finally { preparing.delete(m.id); announce(m.id); }
}

const making = new Map();
/* Resolves to the lighter copy's file name, or null when the original is already fine. */
function prepare(m, lane = fresh) {
  if (!making.has(m.id)) {
    const job = make(m, lane).catch((err) => { console.error(`No Discord copy of ${m.id}: ${err.message.slice(0, 500)}`); return null; });
    making.set(m.id, job);
    job.then((name) => { if (name !== null || making.get(m.id) !== job) making.delete(m.id); });
  }
  return making.get(m.id);
}
async function make(m, lane) {
  const name = lightName(m);
  const out = path.join(COPIES, name);
  const fine = path.join(COPIES, `${m.id}.light.none`);
  if (await exists(out)) return name;
  if (await exists(fine)) return null;
  const tmp = path.join(COPIES, `.${newKey()}.${EXT[m.kind]}`);
  try {
    const made = await { image: lightImage, gif: lightGif, video: lightVideo }[m.kind](m, tmp, (job) => showing(m, () => lane(job)));
    if (!get(m.id)) return null; // erased meanwhile
    if (made && (m.kind === 'video' || (await stat(tmp)).size < m.size * 0.8)) {
      await rename(tmp, out);
      return name;
    }
    await writeFile(fine, '');
    return null;
  } finally { await rm(tmp, { force: true }); }
}

const wanted = (m) => m.kind === 'video' || settings().fastPreviews;
export const prepareSoon = (m) => { if (wanted(m)) prepare(m); };

/* The file Discord should use: the lighter copy if it's ready within `ms`, else the original. */
export async function forDiscord(m, ms) {
  const original = { file: `${m.id}.${m.ext}`, mime: m.mime, light: false };
  if (!wanted(m)) return original;
  let timer;
  const name = await Promise.race([prepare(m), new Promise((r) => { timer = setTimeout(r, ms, null); })]);
  clearTimeout(timer);
  return name ? { file: name, mime: MIME[m.kind], light: true } : original;
}

/* The copy for people to watch on the page, if there is one. It never makes anyone wait. */
export async function readyVideo(m) {
  return m.kind === 'video' && await exists(path.join(COPIES, lightName(m))) ? `/-/discord/${lightName(m)}` : null;
}

/* After an update or restart: finish what was interrupted, and get older videos and GIFs ready. */
export async function prepareOlder() {
  for (const f of await readdir(COPIES)) if (f.startsWith('.')) await rm(path.join(COPIES, f), { force: true });
  for (const { id, kind } of list()) {
    const m = kind !== 'image' && get(id);
    if (m && !m.deleted && wanted(m)) await prepare(m, older);
  }
}
