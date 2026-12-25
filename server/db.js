import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

export const DATA = path.resolve(process.env.DATA_DIR || 'data');
export const FILES = path.join(DATA, 'files');
export const THUMBS = path.join(DATA, 'thumbs');
export const TMP = path.join(DATA, 'tmp');

rmSync(TMP, { recursive: true, force: true }); // half-finished uploads from a previous run
for (const dir of [FILES, THUMBS, TMP]) mkdirSync(dir, { recursive: true });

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
const OPTIONS = {
  siteName: ['Perch', (v) => text(40)(v) && v.trim() !== ''],
  accent: ['#ff5c6c', (v) => /^#[0-9a-f]{6}$/i.test(v)],
  theme: ['auto', oneOf('auto', 'light', 'dark')],
  density: ['cozy', oneOf('small', 'cozy', 'large')],
  corners: ['soft', oneOf('sharp', 'soft', 'round')],
  motion: ['full', oneOf('full', 'calm')],
  linkTo: ['page', oneOf('page', 'file')],
  linkStyle: ['short', oneOf('short', 'long', 'words')],
  embedSite: ['{site}', text(200)],
  embedTitle: ['{name}', text(200)],
  embedText: ['{size}, {dimensions}', text(500)],
  embedColor: ['#ff5c6c', (v) => /^#[0-9a-f]{6}$/i.test(v)],
  publicUrl: ['', (v) => v === '' || (text(200)(v) && /^https?:\/\/[^\s/?#"<>]+$/.test(v))],
  maxMb: [1024, (v) => Number.isInteger(v) && v >= 1 && v <= 102400],
};

export function settings() {
  const saved = kv.get('settings') || {};
  return Object.fromEntries(Object.entries(OPTIONS).map(([k, [def]]) => [k, saved[k] ?? def]));
}

export function saveSettings(patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (!OPTIONS[key]) throw Object.assign(new Error(`Unknown setting: ${key}`), { statusCode: 400 });
    if (!OPTIONS[key][1](value)) throw Object.assign(new Error(`That value doesn't work for ${key}`), { statusCode: 400 });
  }
  kv.set('settings', { ...kv.get('settings'), ...patch });
  return settings();
}
