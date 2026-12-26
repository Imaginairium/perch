import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { THEMES } from '../web/themes.js';

export const DATA = path.resolve(process.env.DATA_DIR || 'data');
export const FILES = path.join(DATA, 'files');
export const THUMBS = path.join(DATA, 'thumbs');
export const COPIES = path.join(DATA, 'converted'); // other formats made for downloads; safe to delete
export const TMP = path.join(DATA, 'tmp');

rmSync(TMP, { recursive: true, force: true }); // half-finished uploads from a previous run
for (const dir of [FILES, THUMBS, COPIES, TMP]) mkdirSync(dir, { recursive: true });

const dbFile = path.join(DATA, 'perch.db');
export const db = new DatabaseSync(dbFile);
chmodSync(dbFile, 0o600);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY,
    ext TEXT NOT NULL,
    kind TEXT NOT NULL,          -- image | gif | video
    mime TEXT NOT NULL,
    name TEXT NOT NULL,          -- shown in the gallery, editable
    size INTEGER NOT NULL,
    w INTEGER NOT NULL,
    h INTEGER NOT NULL,
    duration REAL,
    color TEXT,                  -- average color, painted while the preview loads
    fav INTEGER NOT NULL DEFAULT 0,
    opens INTEGER NOT NULL DEFAULT 0,
    created INTEGER NOT NULL,
    deleted INTEGER,             -- set when deleted; the files go a day later
    delete_key TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS media_created ON media (created DESC);
  CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

/* Database changes since 0.1, in order. Each runs once, after a safety copy of the database.
   Only ever add to the end of this list. */
const UPGRADES = [
  'ALTER TABLE media ADD COLUMN embed INTEGER', // per-file Discord choice: null = same as Settings, 1 = embed, 0 = just the file
  'ALTER TABLE media ADD COLUMN lock TEXT', // password lock: null, or { salt, hash, token } as JSON
  'CREATE TABLE links (id TEXT PRIMARY KEY, url TEXT NOT NULL, opens INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)', // short links
  // 0.8: the phone's photo library, and phones that are signed in
  `CREATE TABLE photos (
    id TEXT PRIMARY KEY, ext TEXT NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL, name TEXT NOT NULL,
    size INTEGER NOT NULL, hash TEXT NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, duration REAL, color TEXT,
    fav INTEGER NOT NULL DEFAULT 0,
    taken INTEGER NOT NULL, added INTEGER NOT NULL,
    deleted INTEGER,                    -- set while it waits in the trash
    purged INTEGER NOT NULL DEFAULT 0,  -- 1 once its files are erased; the row stays so phones don't send it again
    shared TEXT,                        -- the file in media made for its link
    changed INTEGER NOT NULL            -- goes up with every change, so phones can ask what's new
  );
  CREATE INDEX photos_changed ON photos (changed);
  CREATE INDEX photos_hash ON photos (hash);
  CREATE TABLE photo_parts (photo TEXT NOT NULL, role TEXT NOT NULL, ext TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (photo, role));
  CREATE TABLE photo_assets (asset TEXT PRIMARY KEY, photo TEXT NOT NULL, modified INTEGER NOT NULL);
  CREATE INDEX photo_assets_photo ON photo_assets (photo);
  CREATE TABLE devices (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL)`,
  // 0.9: where each file came from, 'phone' or 'pc'. Older files didn't note it. Shared photos are from a phone for sure;
  // the rest goes by the names iPhones give (IMG_1234, or a long code when the app got no name). You can move a file by hand.
  `ALTER TABLE media ADD COLUMN source TEXT NOT NULL DEFAULT 'pc';
  UPDATE media SET source = 'phone' WHERE id IN (SELECT shared FROM photos WHERE shared IS NOT NULL)
    OR name GLOB 'IMG_[0-9][0-9][0-9][0-9]*'
    OR (length(name) = 36 AND name NOT GLOB '*[^0-9A-F-]*' AND name LIKE '________-____-____-____-____________')`,
];
const { user_version: level } = db.prepare('PRAGMA user_version').get();
if (level < UPGRADES.length) {
  if (db.prepare('SELECT 1 FROM media LIMIT 1').get()) {
    const copy = path.join(DATA, `perch-before-upgrade-${level + 1}.db`);
    rmSync(copy, { force: true });
    db.prepare('VACUUM INTO ?').run(copy);
    chmodSync(copy, 0o600);
  }
  db.exec('BEGIN');
  UPGRADES.slice(level).forEach((sql) => db.exec(sql));
  db.exec(`PRAGMA user_version = ${UPGRADES.length}; COMMIT`);
}

const getKv = db.prepare('SELECT value FROM kv WHERE key = ?');
const setKv = db.prepare('INSERT INTO kv VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
export const kv = {
  get: (key) => {
    const row = getKv.get(key);
    return row ? JSON.parse(row.value) : undefined;
  },
  set: (key, value) => setKv.run(key, JSON.stringify(value)),
  delete: (key) => db.prepare('DELETE FROM kv WHERE key = ?').run(key),
};

export const newKey = () => randomBytes(24).toString('base64url');
if (!kv.get('uploadKey')) kv.set('uploadKey', newKey());

/* Settings: every option the Settings panel can change, with its default and check. */
const oneOf = (...values) => (v) => values.includes(v);
const text = (max) => (v) => typeof v === 'string' && v.length <= max;
const bool = (v) => typeof v === 'boolean';
const color = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const whole = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max;
const OPTIONS = {
  // Look
  siteName: ['Perch', (v) => text(40)(v) && v.trim() !== ''],
  theme: ['auto', oneOf('auto', 'light', 'dark', 'custom', ...Object.keys(THEMES))],
  accent: ['#ff5c6c', color],
  bgColor: ['#15171c', color],
  panelColor: ['#20232b', color],
  textColor: ['#f1f1f3', color],
  font: ['onest', oneOf('onest', 'system', 'rounded', 'serif', 'mono')],
  corners: ['soft', oneOf('sharp', 'soft', 'round')],
  motion: ['full', oneOf('full', 'quick', 'calm')],
  backdrop: ['', (v) => typeof v === 'string' && /^[\w-]{0,120}$/.test(v)],
  backdropDim: [70, whole(0, 95)],
  customCss: ['', text(20000)],
  // Layout
  nav: ['side', oneOf('side', 'icons', 'top')],
  startPage: ['home', oneOf('home', 'files')],
  view: ['rows', oneOf('rows', 'squares', 'table')],
  density: ['cozy', oneOf('small', 'cozy', 'large', 'huge')],
  gap: [8, whole(0, 32)],
  names: ['hover', oneOf('hover', 'always', 'never')],
  sort: ['new', oneOf('new', 'old', 'big', 'name', 'opens')],
  groupDays: [true, bool],
  hoverPlay: [true, bool],
  onClick: ['open', oneOf('open', 'copy')],
  // Discord
  embed: [true, bool],
  embedFor: ['all', oneOf('all', 'video')],
  embedAuthor: ['', text(200)],
  embedSite: ['{site}', text(200)],
  embedTitle: ['{name}', text(200)],
  embedText: ['{size}, {dimensions}', text(500)],
  embedColor: ['#ff5c6c', color],
  embedColorFrom: ['pick', oneOf('pick', 'image')],
  embedImage: ['large', oneOf('large', 'small')],
  embedDate: [false, bool],
  fastPreviews: [true, bool],
  discordQuality: ['auto', oneOf('auto', 'fast', 'balanced', 'best')],
  videoLink: ['plain', oneOf('plain', 'name', 'hidden')],
  // Links and the page they open
  linkTo: ['page', oneOf('page', 'file')],
  linkStyle: ['short', oneOf('short', 'long', 'words', 'date', 'name')],
  publicUrl: ['', (v) => v === '' || (text(200)(v) && /^https?:\/\/[^\s/?#"<>]+$/.test(v))],
  maxMb: [1024, whole(1, 102400)],
  trashDays: [7, whole(1, 90)],
  shareVideo: ['full', oneOf('full', 'quick')],
  shareInfo: [true, bool],
  shareDownload: ['options', oneOf('options', 'simple', 'off')],
  shareCopy: [true, bool],
  shareGlow: [true, bool],
  shareCredit: [true, bool],
  shareText: ['', text(300)],
};

export const DEFAULTS = Object.fromEntries(Object.entries(OPTIONS).map(([k, [def]]) => [k, def]));
export function settings() {
  const saved = kv.get('settings') || {};
  return Object.fromEntries(Object.entries(OPTIONS).map(([k, [def, ok]]) => [k, ok(saved[k]) ? saved[k] : def]));
}

export function saveSettings(patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(OPTIONS, key)) throw Object.assign(new Error(`Unknown setting: ${key}`), { statusCode: 400 });
    if (!OPTIONS[key][1](value)) throw Object.assign(new Error(`That value doesn't work for ${key}`), { statusCode: 400 });
  }
  kv.set('settings', { ...kv.get('settings'), ...patch });
  return settings();
}
