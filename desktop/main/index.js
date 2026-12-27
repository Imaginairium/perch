import { hostname } from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, net, powerMonitor, safeStorage, screen, session, shell, Tray } from 'electron';
import { Perch, signIn } from './perch.js';
import { DEFAULTS, Store } from './store.js';
import { update, watchUpdates } from './update.js';
import { activeWindow, boundsOf, pasteInto } from './windows.js';

const ICON = path.join(import.meta.dirname, '../build/icon.png');
const PAGE = path.join(import.meta.dirname, '../ui/index.html');
const FOLD_AWAY = 10 * 6e4; // hidden this long, the window closes to give its memory back
const CHOICES = { shortcut: (v) => typeof v === 'string' && v.length < 60, autoFav: Boolean, startup: Boolean, paste: ['file', 'page'], play: ['auto', 'hover', 'all'] };

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(run);

async function run() {
  app.setAppUserModelId('app.perch.desktop');
  Menu.setApplicationMenu(null);
  session.defaultSession.setSpellCheckerEnabled(false); // it would download a dictionary
  const store = new Store(path.join(app.getPath('userData'), 'perch.json'), {
    seal: async (text) => (await safeStorage.encryptStringAsync(text)).toString('base64'),
    open: async (text) => (await safeStorage.decryptStringAsync(Buffer.from(text, 'base64'))).result,
  });
  const fetch = (url, options) => net.fetch(url, { credentials: 'omit', ...options });
  let win, perch, tray, cameFrom = null, pinned = false, folding, note = '', shortcutWorks = true;

  /* ---------- Your Perch ---------- */
  function connect(account) {
    perch?.stop();
    perch = null;
    session.defaultSession.webRequest.onBeforeSendHeaders(null);
    if (account) {
      // Lets the picker load pictures as you, so watching a GIF here doesn't count as someone opening it.
      session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${account.base}/*`] }, (d, done) => done({
        requestHeaders: new URL(d.url).origin === account.base ? { ...d.requestHeaders, Authorization: `Bearer ${account.token}` } : d.requestHeaders,
      }));
      perch = new Perch({ fetch, ...account, autoFav: () => store.get('autoFav'), since: () => store.get('since'), setSince: (since) => store.set({ since }) });
      perch.on('change', tell);
      perch.on('out', () => { note = 'This PC was signed out. Sign in again to carry on.'; store.signOut(); connect(null); });
      perch.start();
    }
    tell();
  }
  const settings = () => Object.fromEntries(Object.keys(CHOICES).map((k) => [k, store.get(k)]));
  const state = () => ({
    signedIn: Boolean(perch), note, base: perch?.base ?? null, online: perch?.online ?? null, look: perch?.me?.settings ?? null,
    items: perch?.me ? [...perch.items.values()] : null, used: store.get('used'),
    settings: settings(), defaults: DEFAULTS, shortcutWorks, version: app.getVersion(), update,
  });
  let telling;
  function tell() { // many changes at once become one message
    telling ??= setTimeout(() => { telling = null; if (win && !win.isDestroyed()) win.webContents.send('state', state()); }, 30);
  }

  /* ---------- The window ---------- */
  function makeWindow() {
    const [width, height] = store.get('size');
    win = new BrowserWindow({
      width, height, minWidth: 380, minHeight: 420, show: false, frame: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      title: 'Perch', icon: ICON, backgroundColor: nativeTheme.shouldUseDarkColors ? '#121213' : '#f4f4f2',
      webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs'), sandbox: true, spellcheck: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.on('render-process-gone', () => win?.destroy());
    win.on('blur', () => { if (!pinned) hide(); });
    win.on('resized', () => store.set({ size: win.getSize() }));
    win.on('close', (e) => { if (!app.quitting) { e.preventDefault(); hide(); } });
    win.on('closed', () => { win = null; });
    win.loadFile(PAGE);
    return new Promise((ready) => win.once('ready-to-show', ready));
  }
  function hide() {
    if (!win?.isVisible()) return;
    win.hide();
    win.webContents.send('hidden');
    clearTimeout(folding);
    folding = setTimeout(() => { if (win && !win.isVisible()) win.destroy(); }, FOLD_AWAY);
  }
  /* In the corner of the window you're in, just above where Discord has its message box. */
  function place() {
    const [width, height] = win.getSize();
    const at = boundsOf(cameFrom);
    const from = at ? screen.screenToDipRect(null, at) : screen.getPrimaryDisplay().workArea;
    const room = at ? screen.getDisplayMatching(from).workArea : from;
    const keep = (v, low, high) => Math.round(Math.max(low, Math.min(v, high)));
    win.setBounds({
      x: keep(from.x + from.width - width - 24, room.x + 12, room.x + room.width - width - 12),
      y: keep(from.y + from.height - height - (at ? 84 : 24), room.y + 12, room.y + room.height - height - 12), width, height,
    });
  }
  let opening = false;
  async function open(from, page = 'pick') {
    if (opening) return;
    opening = true;
    try {
      cameFrom = from;
      clearTimeout(folding);
      if (!win) await makeWindow();
      place();
      win.webContents.send('open', page);
      win.show();
      win.focus();
      perch?.hurry();
    } finally { opening = false; }
  }
  const toggle = () => { if (win?.isVisible() && win.isFocused()) hide(); else open(win?.isVisible() ? cameFrom : activeWindow()); };

  /* ---------- Settings ---------- */
  function listen() {
    globalShortcut.unregisterAll();
    try { shortcutWorks = globalShortcut.register(store.get('shortcut'), toggle); } catch { shortcutWorks = false; }
    tray?.setToolTip(shortcutWorks ? `Perch: press ${store.get('shortcut')} for your GIFs` : 'Perch');
    return shortcutWorks;
  }
  const startWithWindows = () => { if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: store.get('startup'), args: ['--hidden'] }); };
  function save(values) {
    const before = settings();
    const next = Object.fromEntries(Object.entries(CHOICES).filter(([k]) => k in values).map(([k, ok]) => [k, ok === Boolean ? Boolean(values[k]) : values[k]]));
    for (const [k, ok] of Object.entries(CHOICES)) if (k in next && !(Array.isArray(ok) ? ok.includes(next[k]) : ok === Boolean || ok(next[k]))) throw new Error('That setting doesn’t work');
    store.set(next);
    if (!listen() && next.shortcut !== before.shortcut) {
      store.set({ shortcut: before.shortcut });
      listen();
      throw new Error('Another program already uses that shortcut. Pick a different one.');
    }
    startWithWindows();
    tell();
  }

  /* ---------- What the page can ask for ---------- */
  const updates = watchUpdates({ changed: tell, busy: () => Boolean(win?.isVisible()), beforeRestart: () => { app.quitting = true; store.set({ quiet: true }); } });
  const need = () => { if (!perch?.me) throw new Error('Not connected to your Perch'); return perch; };
  const can = {
    state: () => state(),
    hide: () => hide(),
    pin: (on) => { pinned = Boolean(on); win?.setAlwaysOnTop(!pinned); },
    signIn: async ({ address, password }) => {
      const account = await signIn(fetch, address, password, `${hostname()} (Windows)`);
      await store.signIn(account.base, account.token);
      note = '';
      connect(account);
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
      const to = cameFrom;
      if (!paste || !to) { tell(); return 'copied'; }
      hide();
      if (await pasteInto(to)) { tell(); return 'pasted'; }
      tray.displayBalloon?.({ title: 'Link copied', content: 'Perch couldn’t type in that window. Press Ctrl+V to paste the link yourself.', iconType: 'info' });
      return 'copied';
    },
    edit: async ({ id, name, fav }) => { await need().edit(id, { ...(typeof name === 'string' && { name }), ...(typeof fav === 'boolean' && { fav }) }); },
    favAll: async () => {
      for (const m of [...need().items.values()]) if (m.kind === 'gif' && !m.fav) await perch.edit(m.id, { fav: true });
    },
    show: (id) => { shell.openExternal(`${need().base}/${id ? encodeURIComponent(id) : ''}`); hide(); },
    github: () => { shell.openExternal('https://github.com/Imaginairium/perch'); },
    recording: (on) => { if (on) globalShortcut.unregisterAll(); else listen(); }, // so the keys you try reach the page
    save,
    check: () => updates.check(),
    install: () => updates.install(),
  };
  ipcMain.handle('ask', async (e, what, value) => {
    if (!Object.hasOwn(can, what)) return { error: 'Unknown' };
    try { return { ok: await can[what](value) }; } catch (err) { return { error: err.message }; }
  });

  /* ---------- Start ---------- */
  const picture = nativeImage.createFromPath(ICON);
  tray = new Tray(picture.resize({ width: 32, height: 32, quality: 'best' }));
  tray.on('click', () => open(null));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show GIFs', click: () => open(null) },
    { label: 'Open Perch in the browser', click: () => (perch ? shell.openExternal(perch.base) : open(null)) },
    { label: 'Settings', click: () => open(null, 'settings') },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
  listen();
  startWithWindows();
  const account = await store.account().catch(() => { note = 'Windows couldn’t open your saved sign-in. Please sign in again.'; return null; });
  connect(account);
  app.on('second-instance', () => open(null));
  app.on('before-quit', () => { app.quitting = true; });
  app.on('window-all-closed', () => {}); // it lives in the tray
  app.on('will-quit', () => globalShortcut.unregisterAll());
  powerMonitor.on('resume', () => perch?.hurry());
  const quiet = process.argv.includes('--hidden') || store.get('quiet');
  if (store.get('quiet')) store.set({ quiet: false });
  if (!quiet || !account) open(null);
}
