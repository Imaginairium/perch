import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import { app, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, Notification, powerMonitor, safeStorage, session, Tray } from 'electron';
import { Clips } from './clips.js';
import { Channel, checkWebhook } from './discord.js';
import { Home, outside } from './home.js';
import { isPublic, Perch, signIn } from './perch.js';
import { ICON, Picker } from './picker.js';
import { Store } from './store.js';
import { update, watchUpdates } from './update.js';
import { pasteInto } from './windows.js';

/* What the Features page can change, and which values make sense. */
const flag = (v) => typeof v === 'boolean', one = (...list) => (v) => list.includes(v), text = (v) => typeof v === 'string' && v.length < 1000;
const CHOICES = {
  startup: flag, picker: flag, shortcut: text, paste: one('file', 'page'), play: one('auto', 'hover', 'all'), autoFav: flag,
  discord: flag, discordSend: one('new', 'fav', 'ask'), clips: flag, clipsFolder: text, clipsCopy: flag,
};

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(run);

async function run() {
  app.setAppUserModelId('app.perch.desktop');
  Menu.setApplicationMenu(null);
  const web = session.defaultSession;
  web.setSpellCheckerEnabled(false); // it would download a dictionary
  const store = new Store(path.join(app.getPath('userData'), 'perch.json'), {
    seal: async (secret) => (await safeStorage.encryptStringAsync(secret)).toString('base64'),
    open: async (sealed) => (await safeStorage.decryptStringAsync(Buffer.from(sealed, 'base64'))).result,
  });
  const fetch = (url, options) => net.fetch(url, { credentials: 'omit', ...options });
  let perch, tray, note = '', shortcutWorks = true, webhook = null, sending = 0;

  const picker = new Picker({ store, opened: () => perch?.hurry() });
  const home = new Home({ store, base: () => perch?.base ?? null, busy: () => sending > 0 });

  /* ---------- Your Perch ---------- */
  const files = () => (perch?.me ? [...perch.items.values()] : null);
  function connect(account) {
    perch?.stop();
    perch = null;
    clips.stop();
    home.dropSite();
    sending = 0;
    for (const when of ['onBeforeSendHeaders', 'onCompleted', 'onErrorOccurred']) web.webRequest[when](null);
    if (account) {
      const { base, token } = account;
      const mine = (url) => new URL(url).origin === base;
      const uploads = { urls: [`${base}/api/upload`, `${base}/api/logout`] };
      // Shows your site and your pictures as you, so watching a GIF here doesn't count as someone opening it.
      web.webRequest.onBeforeSendHeaders({ urls: [`${base}/*`] }, (d, done) => {
        if (d.url === `${base}/api/upload`) sending++;
        done({ requestHeaders: mine(d.url) ? { ...d.requestHeaders, Authorization: `Bearer ${token}` } : d.requestHeaders });
      });
      web.webRequest.onCompleted(uploads, (d) => { if (d.url.endsWith('/logout')) can.signOut(); else sending = Math.max(0, sending - 1); });
      web.webRequest.onErrorOccurred(uploads, (d) => { if (d.url.endsWith('/upload')) sending = Math.max(0, sending - 1); });
      perch = new Perch({
        fetch, base, token, autoFav: () => store.get('picker') && store.get('autoFav'), since: () => store.get('since'), setSince: (since) => store.set({ since }),
      });
      perch.on('change', () => { tell(); if (perch?.me) channel.sync(files()); if (perch?.online) home.retry(); });
      perch.on('out', () => { note = 'This PC was signed out. Sign in again to carry on.'; store.signOut(); connect(null); home.open(); });
      perch.start();
      clips.restart();
    }
    home.refresh();
    tell();
  }

  /* ---------- Features ---------- */
  const notify = (title, body, click) => {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, icon: ICON });
    if (click) n.on('click', click);
    n.show();
  };
  const channel = new Channel({
    fetch, options: () => ({ on: store.get('discord'), send: store.get('discordSend'), webhook }),
    posted: () => store.get('posted'), setPosted: (posted) => store.set({ posted }), link: (id) => perch.link(id, 'file'), changed: () => tell(),
    gone: () => { webhook = null; store.set({ discord: false, webhook: null }); notify('Discord channel turned off', 'Its webhook was deleted in Discord. You can add a new one under Features.', () => home.open('features')); tell(); },
  });
  const clips = new Clips({
    options: () => ({ on: store.get('clips') && Boolean(perch), folder: store.get('clipsFolder'), since: store.get('clipsSince') }),
    done: () => store.get('clipsDone'), setDone: (clipsDone) => store.set({ clipsDone }), changed: () => tell(),
    upload: (...file) => perch.upload(...file),
    sent: (answer) => {
      if (store.get('clipsCopy')) clipboard.writeText(answer.url);
      notify(store.get('clipsCopy') ? 'Uploaded, link copied' : 'Uploaded', answer.item.name, () => outside(answer.page));
    },
    failed: (name, why) => notify('Not uploaded', `${name}: ${why}`, () => home.open('features')),
  });

  const settings = () => Object.fromEntries(Object.keys(CHOICES).map((k) => [k, store.get(k)]));
  const state = () => ({
    signedIn: Boolean(perch), note, base: perch?.base ?? null, online: perch?.online ?? null, look: perch?.me?.settings ?? null,
    settings: settings(), shortcutWorks, version: app.getVersion(), update,
    webhook: webhook && store.get('webhook')?.name, channelStatus: channel.status, clipsStatus: clips.status,
  });
  let telling;
  function tell() { // many changes at once become one message
    telling ??= setTimeout(() => {
      telling = null;
      const now = state();
      home.tell('state', now);
      picker.tell('state', { ...now, items: files(), used: store.get('used') });
    }, 30);
  }

  function listen() {
    globalShortcut.unregisterAll();
    shortcutWorks = true;
    if (store.get('picker')) try { shortcutWorks = globalShortcut.register(store.get('shortcut'), openPicker); } catch { shortcutWorks = false; }
    tray?.setToolTip(store.get('picker') && shortcutWorks ? `Perch: press ${store.get('shortcut')} for your GIFs` : 'Perch');
    tray?.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Perch', click: () => home.open('library') },
      ...(store.get('picker') ? [{ label: 'GIF picker', click: () => (perch ? picker.open(null) : home.open()) }] : []),
      { label: 'Features', click: () => home.open('features') },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]));
    return shortcutWorks;
  }
  const openPicker = () => { if (perch) picker.toggle(); else home.open(); };
  const startWithWindows = () => { if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: store.get('startup'), args: ['--hidden'] }); };

  async function save({ webhook: typed, ...values }) {
    const before = settings();
    const next = Object.fromEntries(Object.entries(values).filter(([k]) => Object.hasOwn(CHOICES, k)));
    for (const [k, v] of Object.entries(next)) if (!CHOICES[k](v)) throw new Error('That setting doesn’t work');
    const now = { ...before, ...next };
    let hook = null;
    if (now.discord) {
      if (typed) hook = await checkWebhook(fetch, typed);
      if (!hook && !webhook) throw new Error('Paste your channel’s webhook link first');
      if (perch?.me && !isPublic(perch.me.base)) throw new Error('Discord can only show GIFs from a public https:// address');
    }
    if (now.clips && !(now.clipsFolder && existsSync(now.clipsFolder))) throw new Error('Choose a folder for your clips first');
    if (hook) { store.set({ webhook: { name: hook.name, key: await store.vault.seal(hook.link) } }); webhook = hook.link; }
    store.set({
      ...next,
      ...(now.discord && (!before.discord || before.discordSend !== now.discordSend) && { posted: null }), // only what comes from now on
      ...(now.clips && (!before.clips || before.clipsFolder !== now.clipsFolder) && { clipsSince: Date.now() }),
    });
    if (!listen() && (next.shortcut !== before.shortcut || !before.picker)) {
      store.set({ shortcut: before.shortcut, picker: before.picker });
      listen();
      throw new Error('Another program already uses that shortcut. Pick a different one.');
    }
    if (!now.picker) picker.close();
    if (['clips', 'clipsFolder'].some((k) => before[k] !== now[k])) clips.restart();
    if (perch?.me) channel.sync(files());
    startWithWindows();
    tell();
  }

  /* ---------- What the pages can ask for ---------- */
  const updates = watchUpdates({ changed: tell, busy: () => picker.visible || home.visible || sending > 0 || Boolean(clips.busy), beforeRestart: () => { store.set({ quiet: true }); quitting(); } });
  const need = () => { if (!perch?.me) throw new Error('Not connected to your Perch'); return perch; };
  const can = {
    state: () => ({ ...state(), items: files(), used: store.get('used') }),
    hide: () => picker.hide(),
    tab: (tab) => home.go(tab),
    home: (tab) => { picker.hide(); home.open(tab); },
    colors: (c) => home.colors(c),
    retry: () => { home.retry(); perch?.hurry(); },
    signIn: async ({ address, password }) => {
      const account = await signIn(fetch, address, password, `${hostname()} (Windows)`);
      await store.signIn(account.base, account.token);
      note = '';
      home.tab = 'library';
      connect(account);
      home.tell('tab', 'library');
    },
    signOut: async () => {
      const old = perch;
      old?.stop();
      store.signOut();
      note = '';
      connect(null);
      await old?.fetch(`${old.base}/api/devices/me`, { method: 'DELETE', headers: { authorization: `Bearer ${old.token}`, 'x-perch': '1' }, signal: AbortSignal.timeout(5000) }).catch(() => {});
    },
    pick: async ({ id, paste }) => {
      const link = need().link(id, store.get('paste'));
      if (!link) throw new Error('That file is gone');
      clipboard.writeText(link); // stays there, so you can paste it again
      store.use(id);
      const to = picker.from;
      if (!paste || !to) { tell(); return 'copied'; }
      picker.hide();
      if (await pasteInto(to)) { tell(); return 'pasted'; }
      notify('Link copied', 'Perch couldn’t type in that window. Press Ctrl+V to paste the link yourself.');
      return 'copied';
    },
    edit: async ({ id, name, fav }) => { await need().edit(id, { ...(typeof name === 'string' && { name }), ...(typeof fav === 'boolean' && { fav }) }); },
    favAll: async () => {
      for (const m of files() || []) if (m.kind === 'gif' && !m.fav) await perch.edit(m.id, { fav: true });
    },
    toChannel: async (id) => {
      const m = need().items.get(id);
      if (!webhook || !m) throw new Error('Turn on the Discord channel under Features first');
      await channel.send(m);
    },
    show: (id) => { outside(`${need().base}/${encodeURIComponent(id)}`); picker.hide(); },
    help: (what) => outside({ github: 'https://github.com/Imaginairium/perch', webhook: 'https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks' }[what] || ''),
    folder: async () => (await dialog.showOpenDialog(home.win, { title: 'Where are your clips saved?', defaultPath: store.get('clipsFolder') || app.getPath('videos'), properties: ['openDirectory'] })).filePaths[0] || null,
    recording: (on) => { if (on) globalShortcut.unregisterAll(); else listen(); }, // so the keys you try reach the page
    save,
    check: () => updates.check(),
    install: () => updates.install(),
  };
  ipcMain.handle('ask', async (e, what, value) => {
    if (!Object.hasOwn(can, what) || !e.senderFrame?.url.startsWith('file:')) return { error: 'Unknown' };
    try { return { ok: await can[what](value) }; } catch (err) { return { error: err.message }; }
  });
  web.setPermissionRequestHandler((contents, what, done) => done(what === 'clipboard-sanitized-write' || what === 'fullscreen')); // copying links, and full-screen video

  /* ---------- Start ---------- */
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 32, height: 32, quality: 'best' }));
  tray.on('click', () => home.open());
  listen();
  startWithWindows();
  if (store.get('webhook')) webhook = await store.vault.open(store.get('webhook').key).catch(() => null);
  const account = await store.account().catch(() => { note = 'Windows couldn’t open your saved sign-in. Please sign in again.'; return null; });
  connect(account);
  const quitting = () => { picker.close(); home.close(); }; // their windows only hide when closed, which would keep the app from quitting
  app.on('second-instance', () => home.open());
  app.on('before-quit', quitting);
  app.on('window-all-closed', () => {}); // it lives in the tray
  app.on('will-quit', () => globalShortcut.unregisterAll());
  powerMonitor.on('resume', () => { perch?.hurry(); clips.soon(0); });
  const quiet = process.argv.includes('--hidden') || store.get('quiet');
  if (store.get('quiet')) store.set({ quiet: false });
  if (!quiet || !account) home.open();
}
