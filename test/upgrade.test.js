// Updating must never lose files, links, settings or the ShareX key. Starts from a database as 0.1 made it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';

test('a 0.1 data folder keeps working, twice', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'perch-up-'));
  for (const d of ['files', 'thumbs']) mkdirSync(path.join(dir, d));
  const img = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#336699' } }).png().toBuffer();
  writeFileSync(path.join(dir, 'files/abc1234.png'), img);
  writeFileSync(path.join(dir, 'thumbs/abc1234.webp'), await sharp(img).webp().toBuffer());
  const db = new DatabaseSync(path.join(dir, 'perch.db'));
  db.exec(`CREATE TABLE media (id TEXT PRIMARY KEY, ext TEXT NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL,
      w INTEGER NOT NULL, h INTEGER NOT NULL, duration REAL, color TEXT, fav INTEGER NOT NULL DEFAULT 0, opens INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL, deleted INTEGER, delete_key TEXT NOT NULL);
    CREATE TABLE sessions (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO media VALUES ('abc1234', 'png', 'image', 'image/png', 'Old one', ${img.length}, 30, 20, NULL, '#336699', 1, 5, 1766600000000, NULL, 'key');
    INSERT INTO kv VALUES ('uploadKey', '"old-upload-key"'), ('settings', '{"siteName":"Mine","theme":"dark","density":"large","publicUrl":"https://i.example.com"}');`);
  db.close();

  const port = 24000 + Math.floor(Math.random() * 9000);
  for (let round = 0; round < 2; round++) {
    const server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, DATA_DIR: dir, PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((r) => server.stdout.once('data', r));
    const site = `http://localhost:${port}`;
    assert.deepEqual(Buffer.from(await (await fetch(`${site}/abc1234.png`)).arrayBuffer()), img);
    const page = await (await fetch(`${site}/abc1234`)).text();
    assert.ok(page.includes('og:title" content="Old one"') && page.includes('content="Mine"'));
    const form = new FormData();
    form.append('file', new Blob([img]), 'new.png');
    const up = await (await fetch(`${site}/api/upload`, { method: 'POST', body: form, headers: { authorization: 'Bearer old-upload-key' } })).json();
    assert.match(up.url, /^https:\/\/i\.example\.com\//);
    assert.equal(up.item.embed, null);
    assert.equal(up.item.source, 'pc');
    const phone = await (await fetch(`${site}/api/devices`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"x"}' })).json();
    assert.match(phone.error, /choose a password/); // this folder never had one
    server.kill();
    await new Promise((r) => server.once('exit', r));
  }
  assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith('perch-before')), ['perch-before-upgrade-1.db']);
  const [saved, ...others] = readdirSync(path.join(dir, 'backups')); // one a day, however often it restarts
  assert.equal(others.length, 0);
  const copy = new DatabaseSync(path.join(dir, 'backups', saved));
  assert.equal(copy.prepare("SELECT name FROM media WHERE id = 'abc1234'").get().name, 'Old one');
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM photos').get().n, 0); // the photo library is there after an update
  copy.close();
  rmSync(dir, { recursive: true, force: true });
});
