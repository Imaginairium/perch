import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DATA, db, newKey, TMP } from './db.js';

/* A copy of the database (names, links, settings, password) once a day, for the last week.
   Your files themselves are not copied: they never change, and they would fill the disk. */
const DIR = path.join(DATA, 'backups');
const KEEP = 7;
export function backup(day = new Date().toISOString().slice(0, 10)) {
  mkdirSync(DIR, { recursive: true });
  const out = path.join(DIR, `perch-${day}.db`);
  const mine = () => readdirSync(DIR).filter((f) => /^perch-\d{4}-\d\d-\d\d\.db$/.test(f)).sort();
  if (mine().includes(path.basename(out))) return;
  const tmp = `${out}.part`;
  rmSync(tmp, { force: true });
  db.prepare('VACUUM INTO ?').run(tmp);
  chmodSync(tmp, 0o600);
  renameSync(tmp, out);
  for (const old of mine().slice(0, -KEEP)) rmSync(path.join(DIR, old), { force: true });
}

export const lastBackup = () => (existsSync(DIR) ? readdirSync(DIR).map((f) => /^perch-(\d{4}-\d\d-\d\d)\.db$/.exec(f)?.[1]).filter(Boolean).sort().at(-1) : null) || null;
/* A fresh copy to download. Whoever asked for it removes it afterwards. */
export function backupNow() {
  const file = path.join(TMP, `${newKey()}.db`);
  db.prepare('VACUUM INTO ?').run(file);
  return file;
}
