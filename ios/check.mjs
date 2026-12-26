// After ios/test.sh: did the server get exactly the files that were on the phone?
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const [work, away] = process.argv.slice(2); // away: while the app is in the background, only the new photo is of interest
const db = new DatabaseSync(path.join(work, 'data/perch.db'), { readOnly: true });
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const photos = db.prepare('SELECT * FROM photos').all();
const parts = db.prepare('SELECT * FROM photo_parts').all();
const have = new Set([...photos, ...parts].map((x) => x.hash));
let bad = 0;
for (const [dir, name] of (away ? ['later'] : ['media', 'later']).flatMap((d) => readdirSync(path.join(work, d)).map((n) => [d, n]))) {
  const ok = have.has(sha(path.join(work, dir, name)));
  if (!ok) bad++;
  console.log(ok ? 'arrived' : 'MISSING', name);
}
if (away) process.exit(0);
for (const p of photos) {
  const f = path.join(work, 'data/photos', `${p.id}.${p.ext}`);
  if (sha(f) !== p.hash) { bad++; console.log('DAMAGED', p.name); }
}
console.log(`${photos.length} photos, ${parts.length} extra files (${[...new Set(parts.map((x) => x.role))].join(', ')}), biggest ${Math.round(Math.max(...photos.map((p) => p.size)) / 1e6)} MB`);
console.log(photos.map((p) => `${p.name}.${p.ext} ${p.w}x${p.h}${p.shared ? ' shared' : ''}`).join('\n'));
const left = readdirSync(path.join(work, 'data/incoming')).length;
console.log(`${left} unfinished uploads, ${statSync(path.join(work, 'data/perch.db')).size} bytes of database`);
process.exit(bad ? 1 : 0);
