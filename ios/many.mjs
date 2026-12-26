// Puts thousands of made-up photos in a test server's library, so ios/test.sh can see how the app copes.
// They share the thumbnails that are already there. Never run it on a real library.
import { linkSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const [data, count] = process.argv.slice(2);
const db = new DatabaseSync(path.join(data, 'perch.db'));
const thumbs = readdirSync(path.join(data, 'photo-thumbs')).filter((f) => f.endsWith('.webp'));
const add = db.prepare(`INSERT INTO photos (id, ext, kind, mime, name, size, hash, w, h, taken, added, changed)
  VALUES (?, 'jpg', 'image', 'image/jpeg', ?, 3000000, ?, 1600, 1200, ?, ?, (SELECT COALESCE(MAX(changed), 0) + 1 FROM photos))`);
db.exec('PRAGMA busy_timeout = 10000; BEGIN IMMEDIATE');
for (let i = 0; i < Number(count); i++) {
  const id = `many${String(i).padStart(6, '0')}`;
  linkSync(path.join(data, 'photo-thumbs', thumbs[i % thumbs.length]), path.join(data, 'photo-thumbs', `${id}.webp`));
  add.run(id, `Many ${i}`, id, Date.now() - i * 3 * 3600_000, Date.now()); // eight a day, for seven years
}
db.exec('COMMIT');
console.log(`Added ${count} photos`);
