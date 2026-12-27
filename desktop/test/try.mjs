/* Tries the whole app against a real server: signs in, shows GIFs, favorites a new one.
   On Windows it also presses the real shortcut in another window and checks that the link lands there.
     node test/try.mjs [path to Perch.exe]     pictures of each step go to test-shots/ */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const sharp = createRequire(path.join(import.meta.dirname, '../../package.json'))('sharp');
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const electron = require('electron');
const windows = process.platform === 'win32';
const here = path.join(import.meta.dirname, '..');
const shots = path.join(here, 'test-shots');
mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(path.join(tmpdir(), 'perch-try-'));
const PORT = 3492, base = `http://localhost:${PORT}`;
const running = [];
let look = () => {};
const until = async (what, ready, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) { const v = await Promise.resolve().then(ready).catch(() => null); if (v) return v; }
  assert.fail(`never happened: ${what}`);
};
const start = (file, args, options) => { const p = spawn(file, args, { stdio: 'inherit', ...options }); running.push(p); return p; };
const flags = windows ? [] : ['--no-sandbox', '--password-store=basic'];
async function attach(port, title) {
  const browser = await until(`${title} answers`, () => chromium.connectOverCDP(`http://127.0.0.1:${port}`), 40000);
  return until(`${title} window`, () => browser.contexts()[0].pages().find((p) => !p.isClosed() && !/^devtools/.test(p.url())));
}
/* A little moving picture: colored dots drifting around. */
async function gif(w, h, hue, dots) {
  const frames = await Promise.all(Array.from({ length: 12 }, (_, f) => {
    const t = (f / 12) * Math.PI * 2;
    const circles = Array.from({ length: dots }, (_, i) => `<circle cx="${w * (0.5 + 0.38 * Math.sin(t + i * 2.1))}" cy="${h * (0.5 + 0.38 * Math.cos(t + i * 1.3))}" r="${Math.min(w, h) * (0.12 + 0.05 * (i % 3))}" fill="hsl(${hue + i * 25} 85% ${55 + i * 5}%)"/>`).join('');
    return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="hsl(${hue} 45% 22%)"/>${circles}</svg>`)).png().toBuffer();
  }));
  return sharp(frames, { join: { animated: true } }).gif({ delay: 80 }).toBuffer();
}

let cookie;
async function upload(name, bytes) {
  const form = new FormData();
  form.append('file', new Blob([bytes]), `${name}.gif`);
  return (await (await fetch(`${base}/api/upload`, { method: 'POST', headers: { cookie, 'x-perch': '1' }, body: form })).json()).item;
}

try {
  start(process.execPath, ['server/index.js'], { cwd: path.join(here, '..'), env: { ...process.env, DATA_DIR: path.join(temp, 'data'), PORT } });
  await until('server start', () => fetch(`${base}/health`).then((r) => r.ok));
  const setup = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"password1"}' });
  cookie = setup.headers.get('set-cookie').split(';')[0];
  const kinds = [['happy dance', 320, 240, 340, 3], ['wave hello', 300, 300, 200, 4], ['mind blown', 360, 200, 40, 5], ['slow clap', 260, 330, 120, 3], ['nope', 340, 220, 260, 2], ['victory lap', 320, 320, 20, 6], ['typing', 360, 180, 180, 3]];
  for (const [name, ...look] of kinds) await upload(name, await gif(...look));

  const exe = process.argv[2];
  start(exe || electron, [...(exe ? [] : [here]), `--user-data-dir=${path.join(temp, 'app')}`, '--remote-debugging-port=9333', ...flags], { cwd: temp });
  const page = await attach(9333, 'Perch');
  const problems = [];
  page.setDefaultTimeout(10000);
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.message));
  look = async () => { console.log('page problems:', problems, '\npage text:', await page.evaluate(() => document.body.innerText), '\nstate:', JSON.stringify(await page.evaluate(() => window.perch.ask('state'))).slice(0, 900)); await page.screenshot({ path: path.join(shots, 'failed.png') }); };
  const shot = async (name) => { await sleep(600); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

  await page.waitForSelector('#gate:not([hidden])');
  await shot('1-sign-in');
  await page.fill('[name=address]', `localhost:${PORT}`);
  await page.fill('[name=password]', 'not the password');
  await page.click('#sign-in .btn');
  await until('a wrong password is explained', async () => /isn't right/.test(await page.textContent('#denied')));
  await page.fill('[name=password]', 'password1');
  await page.click('#sign-in .btn');
  await page.waitForSelector('#pick:not([hidden]) .tile.in');
  assert.equal(await page.locator('.tile').count(), kinds.length);
  await shot('2-gifs');

  await page.click('[data-tab=fav]');
  await page.waitForSelector('#fav-all');
  await shot('3-no-favorites');
  const fresh = await upload('brand new', await gif(320, 260, 300, 4));
  await page.waitForSelector(`.tile[data-id="${fresh.id}"].faved`);
  const { fav } = (await (await fetch(`${base}/api/items`, { headers: { cookie } })).json()).find((m) => m.id === fresh.id);
  assert.equal(fav, true, 'a new GIF becomes a favorite on the server too');
  console.log('ok: a new GIF became a favorite by itself');

  await page.click('[data-tab=gif]');
  await page.fill('#search', 'dance');
  await until('search narrows it down', async () => await page.locator('.tile').count() === 1);
  await page.click('.tile', { button: 'right' });
  await page.click('[data-do=name]');
  await page.fill('.rename', 'happy dance party');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.tile[title="happy dance party"]');
  await page.fill('#search', '');
  await page.click('.tile >> nth=2', { button: 'right' });
  await shot('4-menu');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('.tile[aria-selected=true]').count(), 1);

  await page.click('#to-settings');
  await shot('5-settings');
  await page.click('#keys');
  await page.keyboard.press('Control+Alt+KeyP');
  await page.click('[data-name=paste] [data-value=page]');
  assert.equal((await page.evaluate(() => window.perch.ask('state'))).ok.settings.paste, 'file', 'nothing changes before Save');
  await page.click('#save');
  await until('saved', async () => { const { settings: s } = (await page.evaluate(() => window.perch.ask('state'))).ok; return s.paste === 'page' && s.shortcut === 'Ctrl+Alt+P'; });
  await page.click('[data-name=paste] [data-value=file]');
  await page.click('#save');
  await page.click('#back');
  console.log('ok: settings');

  if (windows) {
    start(electron, [path.join(here, 'test/chat.cjs'), `--user-data-dir=${path.join(temp, 'chat')}`, '--remote-debugging-port=9334']);
    const chat = await attach(9334, 'Chat');
    await chat.click('textarea');
    const { default: koffi } = await import('koffi');
    const { keys } = await import('../main/windows.js');
    const send = koffi.load('user32.dll').func('uint32_t __stdcall SendInput(uint32_t count, void *inputs, int size)');
    const press = (list) => assert.equal(send(list.length, keys(list), 40), list.length);
    const screen = (name) => execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${path.join(shots, `${name}.png`)}')`]);
    await sleep(1500);
    await screen('6-chat');
    // Ctrl+Alt+P, for real, while the chat has the keyboard
    press([[0x11, 0x1d, 0], [0x12, 0x38, 0], [0x50, 0x19, 0], [0x50, 0x19, 2], [0x12, 0x38, 2], [0x11, 0x1d, 2]]);
    await until('the picker opens over the chat', () => page.evaluate(() => document.hasFocus() && !document.hidden));
    await sleep(700);
    await screen('7-picker-over-chat');
    press([[0x0d, 0x1c, 0], [0x0d, 0x1c, 2]]);
    const pasted = await until('the link lands in the chat', () => chat.inputValue('textarea')).catch(async (err) => { await screen('8-pasted'); throw err; });
    await sleep(300);
    await screen('8-pasted');
    assert.equal(pasted, `${base}/${fresh.id}.gif`);
    console.log(`ok: pasted ${pasted}`);
  }
  assert.deepEqual(problems, []);
  console.log('ok: everything');
} catch (err) {
  await Promise.resolve(look()).catch(console.error);
  throw err;
} finally {
  for (const p of running) p.kill();
}
process.exit(0);
