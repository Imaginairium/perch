import { readdir, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { lastBackup } from './backup.js';
import { COPIES, DATA, db, settings } from './db.js';
import { getLive, trash } from './media.js';
import { PHOTO_THUMBS, PHOTO_VIEWS, totals } from './photos.js';
import { work } from './previews.js';
import { discordSpeed, recentVisits } from './visits.js';

export async function status() {
  const disk = await statfs(DATA);
  let copies = 0;
  for (const dir of [COPIES, PHOTO_VIEWS, PHOTO_THUMBS]) {
    for (const f of await readdir(dir)) copies += (await stat(path.join(dir, f)).catch(() => ({ size: 0 }))).size;
  }
  const { bytes, files } = db.prepare('SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS files FROM media').get();
  return {
    free: disk.bavail * disk.bsize, total: disk.blocks * disk.bsize, originals: bytes, files, copies, ...totals(),
    trash: trash(), trashDays: settings().trashDays, backup: lastBackup(), ...work(),
    speed: discordSpeed(), visits: recentVisits().map((v) => ({ ...v, name: getLive(v.id)?.name })).filter((v) => v.name),
  };
}
