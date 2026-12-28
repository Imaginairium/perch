/* Tries the whole app against a real server: signs in, shows the library, features and GIFs.
   On Windows it also presses the real shortcut in another window and checks that the link lands there.
     node test/try.mjs [path to Perch.exe]     pictures of each step go to test-shots/ */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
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
  return until(`${title} window`, () => browser.contexts()[0].pages().find((p) => /home\.html$|^data:/.test(p.url())));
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
  const home = await attach(9333, 'Perch');
  const browser = home.context();
  const problems = [];
  const mind = (p) => { p.setDefaultTimeout(10000); p.on('console', (m) => m.type() === 'error' && problems.push(m.text())); p.on('pageerror', (e) => problems.push(e.message)); return p; };
  mind(home);
  const state = async () => (await home.evaluate(() => window.perch.ask('state'))).ok;
  look = async () => { console.log('page problems:', problems, '\npages:', browser.pages().map((p) => p.url()), '\npage text:', await home.evaluate(() => document.body.innerText), '\nstate:', JSON.stringify(await state()).slice(0, 900)); await home.screenshot({ path: path.join(shots, 'failed.png') }); };
  const shot = async (p, name) => { await sleep(600); await p.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const other = (what, match) => until(what, () => browser.pages().find((p) => match.test(p.url())));

  await home.waitForSelector('#gate:not([hidden])');
  await shot(home, '1-sign-in');
  await home.fill('[name=address]', `localhost:${PORT}`);
  await home.fill('[name=password]', 'not the password');
  await home.click('#sign-in .btn');
  await until('a wrong password is explained', async () => /isn't right/.test(await home.textContent('#denied')));
  await home.fill('[name=password]', 'password1');
  await home.click('#sign-in .btn');
  const site = mind(await other('the library opens', new RegExp(`^${base}/`)));
  await site.waitForSelector('#app:not([hidden])');
  await until('it shows the files', async () => await site.locator('#recent img').count() >= kinds.length);
  await shot(site, '2-library');
  await site.setInputFiles('#files-input', { name: 'from the app.gif', mimeType: 'image/gif', buffer: await gif(300, 200, 150, 3) });
  const list = async () => (await fetch(`${base}/api/items`, { headers: { cookie } })).json();
  const viaApp = await until('an upload in the library arrives', async () => (await list()).find((m) => m.name === 'from the app'));
  assert.equal(viaApp.source, windows ? 'pc' : 'phone'); // only on Windows does the app say that it runs on Windows
  assert.equal(viaApp.fav, false);
  console.log('ok: library');

  await home.click('[data-tab=features]');
  await shot(home, '3-features');
  assert.equal(await home.getAttribute('[data-name=autoFav]', 'aria-checked'), 'false');
  await home.click('#keys');
  await home.keyboard.press('Control+Alt+KeyP');
  await home.click('[data-name=paste] [data-value=page]');
  assert.equal((await state()).settings.paste, 'file', 'nothing changes before Save');
  await home.click('#save');
  await until('saved', async () => { const { settings: x } = await state(); return x.paste === 'page' && x.shortcut === 'Ctrl+Alt+P'; });
  await home.click('[data-name=paste] [data-value=file]');
  await home.click('[data-name=discord]');
  await home.click('#save');
  await until('it asks for the webhook', async () => /webhook/.test(await home.textContent('#wrong')));
  await shot(home, '4-discord');
  await home.click('#undo');

  const folder = path.join(temp, 'clips');
  mkdirSync(folder);
  await home.evaluate((clipsFolder) => window.perch.ask('save', { clips: true, clipsFolder, paste: 'file', autoFav: true }), folder);
  await sleep(50);
  writeFileSync(path.join(folder, 'ace clutch.gif'), await gif(320, 180, 10, 4));
  const clip = await until('a new clip uploads itself', async () => (await list()).find((m) => m.name === 'ace clutch'));
  assert.equal(clip.source, 'pc');
  await until('with automatic favorites on, it becomes one', async () => (await list()).find((m) => m.id === clip.id).fav);
  await home.evaluate(() => window.perch.ask('save', { autoFav: false }));
  const fresh = await upload('brand new', await gif(320, 260, 300, 4));
  await sleep(700);
  assert.equal((await list()).find((m) => m.id === fresh.id).fav, false, 'with it off, a new GIF is left alone');
  await until('the features page says what it did', async () => /ace clutch/.test(await home.textContent('#clips-status')));
  await home.evaluate(() => document.querySelector('[data-feature=clips]').scrollIntoView({ block: 'center' }));
  await shot(home, '5-clips');
  console.log('ok: features');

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
    const picker = mind(await other('the picker opens', /picker\.html$/));
    await until('it has the keyboard', () => picker.evaluate(() => document.hasFocus() && !document.hidden));
    await picker.waitForSelector('.tile.in');
    await picker.click('[data-tab=gif]');
    await picker.fill('#search', 'dance');
    await until('search narrows it down', async () => await picker.locator('.tile').count() === 1);
    await picker.fill('#search', '');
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
