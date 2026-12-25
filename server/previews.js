import { execFile, spawn } from 'node:child_process';
import { open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { COPIES, newKey, settings } from './db.js';
import { filePath, get, list, preparing, roomFor } from './media.js';

/* Up to two extra copies of a file, only when it needs them. The original is never changed.
   "light": what Discord gets. It gives up on slow downloads (10 seconds) and big files (50 MB), so this
            one is made as small as Settings asks.
   "web":   what the site plays when browsers can't handle the original, at full size and high quality. */
const run = promisify(execFile);
const MB = 1e6;
/* px: longest side. kbit: most data per second. max: biggest file. asIs: videos up to this size are sent unchanged. */
const LEVELS = {
  fast: { px: 1280, kbit: 2500, max: 20 * MB, asIs: 8 * MB, crf: 26, preset: 'veryfast', gifPx: 480, gifAsIs: 1 * MB },
  balanced: { px: 1920, kbit: 7000, max: 45 * MB, asIs: 45 * MB, crf: 23, preset: 'veryfast', gifPx: 640, gifAsIs: 2 * MB },
  best: { px: 2560, kbit: 14000, max: 48 * MB, asIs: 48 * MB, crf: 19, preset: 'faster', gifPx: 960, gifAsIs: 8 * MB },
};
const MIME = { webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4' };
const level = () => LEVELS[settings().discordQuality];
const stem = (m, what) => (what === 'light' && m.kind !== 'image' ? `${m.id}.light-${settings().discordQuality}` : `${m.id}.${what}`);
const extOf = (m) => ({ image: 'webp', gif: 'gif', video: 'mp4' })[m.kind];
const exists = (file) => stat(file).then(() => true, () => false);
const ffmpeg = (args, timeout) => run('nice', ['-n', '15', 'ffmpeg', '-v', 'error', '-y', ...args], { timeout });
/* The same, for long jobs: reports how far along it is. */
function ffmpegSlow(m, args) {
  return new Promise((resolve, reject) => {
    const child = spawn('nice', ['-n', '15', 'ffmpeg', '-v', 'error', '-nostdin', '-y', '-progress', 'pipe:1', ...args], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 36e5 });
    let err = '';
    child.stderr.on('data', (d) => { err = (err + d).slice(-500); });
    child.stdout.on('data', (d) => {
      const at = Number(/out_time_us=(\d+)(?![\s\S]*out_time_us=)/.exec(d)?.[1]) / 1e6;
      const percent = Math.min(99, Math.floor((at / m.duration) * 100));
      if (!(percent > preparing.get(m.id))) return;
      preparing.set(m.id, percent);
      announceProgress(m.id, percent);
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || 'It took too long'))));
  });
}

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

async function look(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,pix_fmt', '-of', 'json', file], { timeout: 30000 });
  const { streams } = JSON.parse(stdout);
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  return {
    everywhere: video.codec_name === 'h264' && video.pix_fmt === 'yuv420p' && (!audio || audio.codec_name === 'aac'), // Discord, phones, all browsers
    browsers: ['h264', 'vp8', 'vp9', 'av1'].includes(video.codec_name) && !/422|444/.test(video.pix_fmt) && (video.codec_name !== 'h264' || video.pix_fmt === 'yuv420p' || video.pix_fmt === 'yuvj420p'),
  };
}
const encode = (m, file, out, { px, crf, preset, kbit, audio }) => ffmpegSlow(m, ['-i', file, '-map', '0:v:0', '-map', '0:a:0?',
  '-vf', `scale=w='min(${px},iw)':h='min(${px},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
  '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-maxrate', `${kbit}k`, '-bufsize', `${kbit * 2}k`, '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', `${audio}k`, '-ac', '2', '-movflags', '+faststart', out]);

async function webVideo(m, out, lane) {
  const file = filePath(m);
  const { everywhere, browsers } = await look(file);
  if (everywhere && (m.ext !== 'mp4' || (m.size <= 200 * MB && !(await startsFast(file))))) {
    await ffmpeg(['-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', out], 6e5); // the same picture, only repacked
    return true;
  }
  if (browsers && m.ext !== 'mkv') return false;
  await lane(() => encode(m, file, out, { px: 3840, crf: 18, preset: 'veryfast', kbit: 25000, audio: 192 }));
  return true;
}

async function lightVideo(m, out, lane) {
  const { max, asIs, px, kbit, crf, preset } = level();
  const file = await repacked(m) || filePath(m);
  if ((await stat(file)).size <= asIs && file.endsWith('.mp4') && (await look(file)).everywhere && await startsFast(file)) return false;
  const rate = Math.min(kbit, Math.floor((max * 0.9 * 8) / 1000 / (m.duration || 120)) - 128); // what keeps it under the limit
  if (rate < 300) return false; // too long to look like anything at that size
  const fits = rate < 1000 ? 854 : rate < 3500 ? 1280 : rate < 10000 ? 1920 : 2560; // fewer, cleaner pixels beat many smeared ones
  await lane(() => encode(m, file, out, { px: Math.min(px, fits), crf, preset, kbit: rate, audio: 128 }));
  return true;
}

async function lightGif(m, out, lane) {
  const { gifPx, gifAsIs } = level();
  if (m.size <= gifAsIs) return false;
  await lane(() => ffmpeg(['-i', filePath(m), '-filter_complex',
    `[0:v]scale=w='min(${gifPx},iw)':h='min(${gifPx},ih)':force_original_aspect_ratio=decrease:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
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
let announceProgress = () => {};
export const onPreparing = (changed, progress) => { announce = changed; announceProgress = progress; };
async function showing(m, job) {
  preparing.set(m.id, 0);
  announce(m.id);
  try { return await job(); } finally { preparing.delete(m.id); announce(m.id); }
}

const making = new Map();
const failed = new Map();
/* Resolves to the copy's file name, or null when none is needed. */
function ensure(m, what, lane = fresh) {
  const key = stem(m, what);
  if (!making.has(key)) {
    const job = make(m, what, key, lane).catch((err) => { console.error(`No ${what} copy of ${m.id}: ${err.message.slice(0, 500)}`); failed.set(key, { id: m.id, why: err.full ? err.message : '' }); return undefined; });
    making.set(key, job);
    job.then((name) => { if (name !== undefined) making.delete(key); }); // after a failure, wait for a restart or "Try again"
  }
  return making.get(key);
}
async function make(m, what, key, lane) {
  const name = `${key}.${extOf(m)}`;
  const out = path.join(COPIES, name);
  const none = path.join(COPIES, `${key}.none`);
  if (await exists(out)) return name;
  if (await exists(none)) return null;
  const tmp = path.join(COPIES, `.${newKey()}.${extOf(m)}`);
  try {
    if (!(await roomFor(m.size, 1e9))) throw Object.assign(new Error('The disk is almost full.'), { full: true });
    const maker = what === 'web' ? webVideo : { image: lightImage, gif: lightGif, video: lightVideo }[m.kind];
    const made = await maker(m, tmp, (job) => showing(m, () => lane(job)));
    if (!get(m.id)) return null; // erased meanwhile
    const keep = made && (m.kind === 'video' || (await stat(tmp)).size < m.size * 0.8);
    if (keep) await rename(tmp, out); else await writeFile(none, '');
    if (what === 'light' && stem(m, what) === key) { // copies in a quality no longer chosen
      for (const f of await readdir(COPIES)) if (f.startsWith(`${m.id}.light`) && !f.startsWith(`${key}.`)) await rm(path.join(COPIES, f), { force: true });
    }
    return keep ? name : null;
  } finally { await rm(tmp, { force: true }); }
}

/* Repacking takes a moment, so Discord's copy can wait for it. Converting takes long, so it comes last. */
async function repacked(m) {
  if (!(await look(filePath(m))).everywhere) return null;
  const name = await ensure(m, 'web');
  return name ? path.join(COPIES, name) : null;
}
const wanted = (m) => m.kind === 'video' || settings().fastPreviews;
async function prepare(m, lane) {
  if (!wanted(m)) return;
  await ensure(m, 'light', lane);
  if (m.kind === 'video') await ensure(m, 'web', lane);
}
export const prepareSoon = (m) => { prepare(m, fresh); };

const present = async (name) => (await exists(path.join(COPIES, name)) ? name : null);
const webName = (m) => present(`${m.id}.web.mp4`);
async function anyLight(m) {
  const now = await present(`${stem(m, 'light')}.${extOf(m)}`);
  return now || (await readdir(COPIES)).find((f) => f.startsWith(`${m.id}.light`) && f.endsWith(`.${extOf(m)}`)) || null;
}

/* The file Discord should use: the lighter copy if it's ready within `ms`, else the best there is. */
export async function forDiscord(m, ms) {
  const original = { file: `${m.id}.${m.ext}`, mime: m.mime, light: false };
  if (!wanted(m)) return original;
  let timer;
  let name = await Promise.race([ensure(m, 'light'), new Promise((r) => { timer = setTimeout(r, ms); })]);
  clearTimeout(timer);
  if (name === undefined) name = await anyLight(m); // not ready: one in the quality chosen before will do
  if (!name && m.kind === 'video') name = await webName(m);
  return name ? { file: name, mime: MIME[extOf(m)], light: true } : original;
}
/* Is this the name of a copy that exists? */
export const copyFile = async (m, name) => (/^[\w-]+\.(light(-\w+)?|web)\.(mp4|gif|webp)$/.test(name) && name.startsWith(`${m.id}.`) && await present(name)
  ? { file: name, mime: MIME[name.split('.').pop()] } : null);

/* What the site plays: full quality, and a quicker version if one was made. It never makes anyone wait. */
export async function versions(m) {
  if (m.kind !== 'video') return null;
  const at = (name) => name && `/-/discord/${name}`;
  return { full: at(await webName(m)) || `/${m.id}.${m.ext}`, quick: at(await anyLight(m)) };
}

/* After a restart or a change of quality: get older videos and GIFs ready, newest first. */
let working = false;
let again = false;
export async function prepareOlder() {
  if (working) { again = true; return; }
  working = true;
  try {
    do {
      again = false;
      for (const { id, kind } of list()) {
        const m = kind !== 'image' && get(id);
        if (m && !m.deleted) await prepare(m, older);
        if (again) break;
      }
    } while (again);
  } finally { working = false; }
}
/* For the Storage page. */
export const work = () => ({
  running: [...preparing].map(([id, percent]) => ({ id, percent, name: get(id)?.name || id })),
  failed: [...failed.values()].filter((f) => get(f.id) && !get(f.id).deleted).map((f) => ({ ...f, name: get(f.id).name })),
});
export function retry() {
  for (const key of failed.keys()) making.delete(key);
  failed.clear();
  return prepareOlder();
}
/* Half-made copies from before a restart. */
export async function tidy() {
  for (const f of await readdir(COPIES)) if (f.startsWith('.')) await rm(path.join(COPIES, f), { force: true });
}
