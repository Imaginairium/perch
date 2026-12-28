/* Checks that an installed Perch replaces itself with a newer version, the way it will on your PC.
     node test/update.mjs <installed Perch.exe> <folder with the newer latest.yml and Perch-Setup.exe> <newer version> */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const [, , exe, folder, version] = process.argv;
const PORT = 3493;
const until = async (what, ready, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) { const v = await Promise.resolve().then(ready).catch(() => null); if (v) return v; }
  assert.fail(`never happened: ${what}`);
};
const powershell = (command) => execFileSync('powershell', ['-NoProfile', '-Command', command]).toString().trim();

createServer((req, res) => { // the list in one place and the installer in another, as on GitHub
  if (req.url.startsWith('/list/latest.yml')) return res.end(readFileSync(path.join(folder, 'latest.yml'), 'utf8').replaceAll(': Perch-Setup.exe', `: http://localhost:${PORT}/files/Perch-Setup.exe`));
  if (req.url === '/files/Perch-Setup.exe') return res.end(readFileSync(path.join(folder, 'Perch-Setup.exe')));
  res.statusCode = 404;
  return res.end();
}).listen(PORT);
writeFileSync(path.join(path.dirname(exe), 'resources/app-update.yml'), `provider: generic\nurl: http://localhost:${PORT}/list\nupdaterCacheDirName: perch-desktop-updater\n`);

spawn(exe, ['--remote-debugging-port=9335'], { stdio: 'inherit' });
const page = await until('the app opens', async () => (await chromium.connectOverCDP('http://127.0.0.1:9335')).contexts()[0].pages().find((p) => /home\.html$/.test(p.url())), 40000);
const ask = (what) => page.evaluate((w) => window.perch.ask(w), what);
await until('the update is downloaded', async () => { const { update } = (await ask('state')).ok; console.log(update); return update.state === 'ready' && update.version === version; }, 60000);
ask('install').catch(() => {});
await until('the new version is installed', () => powershell(`(Get-Item '${exe}').VersionInfo.ProductVersion`).startsWith(version), 90000);
await until('it starts again', () => powershell('(Get-Process Perch -ErrorAction SilentlyContinue).Count') > 0, 40000);
console.log(`ok: updated itself to ${version}`);
powershell('Stop-Process -Name Perch -Force');
process.exit(0);
