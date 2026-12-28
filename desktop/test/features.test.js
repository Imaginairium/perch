import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Clips } from '../main/clips.js';
import { Channel, clean } from '../main/discord.js';
import { isPublic } from '../main/perch.js';
import { Store } from '../main/store.js';

const until = async (what, ready) => { for (let i = 0; i < 100; i++) { if (ready()) return; await sleep(20); } assert.fail(`never happened: ${what}`); };
const temp = () => mkdtempSync(path.join(tmpdir(), 'perch-features-'));

test('sends each new GIF to the channel once, and nothing from before', async () => {
  const sent = [], replies = [];
  const memory = { on: true, send: 'new', webhook: 'https://discord.com/api/webhooks/1/x', posted: null };
  let gone = false;
  const channel = new Channel({
    fetch: async (url, { body }) => { const status = replies.shift() || 204; if (status === 204) sent.push(JSON.parse(body).content); return new Response(status === 204 ? null : '{"retry_after":0.01}', { status }); },
    options: () => memory, posted: () => memory.posted, setPosted: (v) => { memory.posted = v; }, link: (id) => id, changed: () => {}, gone: () => { gone = true; memory.on = false; }, settle: 30, again: 50,
  });
  const gif = (id, more) => ({ id, name: id, kind: 'gif', source: 'pc', fav: false, locked: false, preparing: null, created: id.charCodeAt(0), ...more });
  let items = [gif('a')];
  await channel.sync(items);
  items = [gif('d'), gif('c', { preparing: 10 }), gif('b'), gif('a'), gif('p', { source: 'phone' }), gif('l', { locked: true }), gif('i', { kind: 'image' })];
  replies.push(429, 500); // told to slow down, then trouble at Discord
  channel.sync(items);
  await until('b and d arrive', () => sent.length === 2);
  assert.deepEqual(sent, ['b', 'd']);
  items = items.map((m) => ({ ...m, preparing: null }));
  channel.sync(items);
  await until('c arrives once its copy is ready', () => sent.length === 3);
  await channel.sync(items);
  await sleep(100);
  assert.deepEqual(sent, ['b', 'd', 'c']);

  Object.assign(memory, { send: 'fav', posted: null });
  await channel.sync(items);
  items = items.map((m) => (m.id === 'p' ? { ...m, fav: true } : m));
  channel.sync(items);
  await until('a new favorite arrives', () => sent.at(-1) === 'p');

  replies.push(404);
  channel.sync([...items, gif('z', { fav: true })]);
  await until('a deleted webhook turns it off', () => gone);
});

test('only takes real webhook links, and only public addresses go to Discord', () => {
  assert.equal(clean(' https://ptb.discord.com/api/webhooks/12/a-B_c?wait=true '), 'https://ptb.discord.com/api/webhooks/12/a-B_c');
  assert.equal(clean('https://discord.com.evil.example/api/webhooks/12/abc'), null);
  assert.deepEqual(['https://i.example.com', 'http://i.example.com', 'https://192.168.1.5'].map(isPublic), [true, false, false]);
});

test('uploads finished clips once, and leaves older files alone', async () => {
  const folder = temp(), sent = [], failed = [];
  writeFileSync(path.join(folder, 'old.mp4'), 'old');
  await sleep(30);
  const memory = { on: true, folder, since: Date.now(), done: [] };
  let trouble = 1;
  const clips = new Clips({
    options: () => memory, done: () => memory.done, setDone: (v) => { memory.done = v; }, changed: () => {}, calm: 150, every: 60,
    upload: async (blob, name) => {
      if (trouble-- > 0) throw new Error('Can’t reach your Perch.');
      if (name === 'huge.mp4') throw Object.assign(new Error('That file is over the limit'), { status: 413 });
      return { name, size: blob.size };
    },
    sent: (a) => sent.push(a), failed: (name) => failed.push(name),
  });
  await sleep(30);
  clips.restart();
  mkdirSync(path.join(folder, 'Valorant'));
  const clip = path.join(folder, 'Valorant', 'ace.mp4');
  writeFileSync(clip, 'start');
  writeFileSync(path.join(folder, 'notes.txt'), 'no');
  for (let i = 0; i < 5; i++) { await sleep(60); appendFileSync(clip, '+more'); }
  assert.deepEqual(sent, [], 'not while it is still being written');
  await until('the whole clip goes up, after one failed try', () => sent.length);
  assert.deepEqual(sent, [{ name: 'ace.mp4', size: 30 }]);
  writeFileSync(path.join(folder, 'huge.mp4'), 'x');
  await until('a file that can never work is reported', () => failed.length);
  await sleep(300);
  assert.equal(sent.length + failed.length, 2);
  clips.stop();
  rmSync(folder, { recursive: true });
});

test('the update to 1.1 turns automatic favorites off, but keeps the rest', () => {
  const folder = temp(), file = path.join(folder, 'perch.json');
  writeFileSync(file, JSON.stringify({ shortcut: 'Alt+X', autoFav: true, since: 5, account: { base: 'b', key: 'k' } }));
  const store = new Store(file, {});
  assert.deepEqual([store.get('autoFav'), store.get('shortcut'), store.get('since'), store.get('account').base], [false, 'Alt+X', 5, 'b']);
  store.set({ autoFav: true });
  assert.equal(new Store(file, {}).get('autoFav'), true, 'turning it on again lasts');
  rmSync(folder, { recursive: true });
});
