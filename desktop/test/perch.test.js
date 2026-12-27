/* The app's side of the conversation, against a real Perch server. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Perch, signIn } from '../main/perch.js';

const port = 3491, base = `http://localhost:${port}`;
const data = mkdtempSync(path.join(tmpdir(), 'perch-desktop-'));
const GIF = Buffer.from('R0lGODlhAQABAIAAAP8AAP///ywAAAAAAQABAAACAkQBADs=', 'base64');
let server, cookie;
const until = async (what, ready) => { for (let i = 0; i < 100; i++) { if (await ready()) return; await sleep(50); } assert.fail(`never happened: ${what}`); };
async function startServer() {
  server = spawn(process.execPath, ['server/index.js'], { cwd: path.join(import.meta.dirname, '../..'), env: { ...process.env, DATA_DIR: data, PORT: port }, stdio: ['ignore', 'ignore', 'inherit'] });
  await until('server start', () => fetch(`${base}/health`).then((r) => r.ok, () => false));
}
const stopServer = () => new Promise((done) => { server.once('exit', done); server.kill('SIGKILL'); });
const site = (method, url, body) => fetch(base + url, { method, headers: { cookie, 'x-perch': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
async function upload(name) {
  const form = new FormData();
  form.append('file', new Blob([GIF]), `${name}.gif`);
  return (await (await fetch(`${base}/api/upload`, { method: 'POST', headers: { cookie, 'x-perch': '1' }, body: form })).json()).item.id;
}
before(async () => {
  await startServer();
  const res = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"password1"}' });
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(async () => { await stopServer(); rmSync(data, { recursive: true, force: true }); });

function app(account, memory = { since: null, on: true }) {
  const perch = new Perch({ fetch, ...account, autoFav: () => memory.on, since: () => memory.since, setSince: (v) => { memory.since = v; } });
  perch.start();
  return { perch, memory, faved: (id) => perch.items.get(id)?.fav };
}

test('favorites new GIFs, once each, and catches up after being away', async () => {
  await assert.rejects(signIn(fetch, base, 'wrong password', 'PC'), /password isn't right/);
  const account = await signIn(fetch, `localhost:${port}`, 'password1', 'PC');
  const old = await upload('old');

  const one = app(account);
  await until('first list', () => one.memory.since !== null);
  assert.equal(one.faved(old), false, 'GIFs from before are left alone');

  const fresh = await upload('fresh');
  await until('new GIF is a favorite', () => one.faved(fresh));
  assert.equal(one.perch.link(fresh, 'file'), `${base}/${fresh}.gif`);
  assert.equal(one.perch.link(fresh, 'page'), `${base}/${fresh}`);

  await site('PATCH', `/api/items/${fresh}`, { fav: false });
  await until('the site’s change arrives', () => !one.faved(fresh));
  await one.perch.refresh();
  await sleep(200);
  assert.equal(one.faved(fresh), false, 'one you take out stays out');
  one.perch.stop();

  const missed = await upload('missed');
  const two = app(account, one.memory);
  await until('catches up', () => two.faved(missed));
  assert.equal(two.faved(fresh), false);

  two.memory.on = false;
  const off = await upload('off');
  await until('it hears of it', () => two.memory.since >= (two.perch.items.get(off)?.created ?? Infinity));
  two.memory.on = true;
  await two.perch.refresh();
  await sleep(200);
  assert.equal(two.faved(off), false, 'nothing from while the setting was off');

  await stopServer();
  await until('notices the server is gone', () => two.perch.online === false);
  await startServer();
  await until('comes back by itself', () => two.perch.online);
  const again = await upload('again');
  await until('and carries on', () => two.faved(again));

  let out = false;
  two.perch.on('out', () => { out = true; });
  await fetch(`${base}/api/devices/me`, { method: 'DELETE', headers: { authorization: `Bearer ${account.token}`, 'x-perch': '1' } });
  two.perch.hurry();
  await until('hears it was signed out', () => out);
});
