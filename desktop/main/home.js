/* The main window: your whole Perch under a bar of tabs, with the app's own pages beside it. */
import path from 'node:path';
import { BrowserWindow, dialog, shell, WebContentsView } from 'electron';
import { ICON, page, plain, stay } from './picker.js';

const BAR = 48;
const FOLD_AWAY = 10 * 6e4;
export const outside = (url) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); };

export class Home {
  /* base() is your Perch's address, or null while signed out. busy() is true while the site is uploading. */
  constructor({ store, base, busy }) { Object.assign(this, { store, base, busy, tab: 'library' }); }
  get visible() { return Boolean(this.win?.isVisible()); }
  tell(what, value) { this.win?.webContents.send(what, value); }

  make() {
    const [width, height] = this.store.get('homeSize');
    const win = this.win = new BrowserWindow({
      width, height, minWidth: 560, minHeight: 480, show: false, title: 'Perch', icon: ICON, backgroundColor: plain(),
      titleBarStyle: 'hidden', titleBarOverlay: { color: plain(), symbolColor: '#808085', height: BAR - 1 },
      webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs'), sandbox: true, spellcheck: false },
    });
    stay(win.webContents);
    win.on('resize', () => this.fit());
    win.on('resized', () => { if (!win.isMaximized()) this.store.set({ homeSize: win.getSize() }); });
    win.on('close', (e) => { e.preventDefault(); this.hide(); });
    win.on('closed', () => { this.win = null; this.view = null; });
    win.webContents.on('render-process-gone', () => win.destroy());
    win.loadFile(page('home.html'));
    return new Promise((ready) => win.once('ready-to-show', ready));
  }
  close() { clearTimeout(this.folding); this.dropSite(); this.win?.destroy(); }
  hide() {
    this.win?.hide();
    clearTimeout(this.folding);
    this.folding = setTimeout(() => { if (this.visible) return; if (this.busy()) this.hide(); else this.close(); }, FOLD_AWAY);
  }
  async open(tab) {
    if (tab) this.tab = tab;
    if (this.opening) return;
    this.opening = true;
    try {
      clearTimeout(this.folding);
      if (!this.win) await this.make();
      this.tell('tab', this.tab);
      this.refresh();
      if (this.win.isMinimized()) this.win.restore();
      this.win.show();
      this.win.focus();
    } finally { this.opening = false; }
  }
  colors({ bg, ink }) { this.win?.setTitleBarOverlay?.({ color: bg, symbolColor: ink, height: BAR - 1 }); this.win?.setBackgroundColor(bg); }

  /* ---------- Your site ---------- */
  fit() {
    if (!this.view) return;
    const [width, height] = this.win.getContentSize();
    this.view.setBounds({ x: 0, y: BAR, width, height: Math.max(0, height - BAR) });
  }
  refresh() {
    if (!this.win) return;
    const base = this.base();
    if (!base) return this.dropSite();
    if (!this.view) this.makeSite(base);
    this.view.setVisible(this.tab === 'library' && !this.failed);
    if (this.tab === 'library' && !this.failed) this.view.webContents.focus();
  }
  go(tab) { this.tab = tab; this.refresh(); }
  dropSite() {
    if (!this.view) return;
    this.win?.contentView.removeChildView(this.view);
    this.view.webContents.close();
    this.view = null;
  }
  setFailed(on) { this.failed = on; this.tell('failed', on); }
  retry() { if (this.view && this.failed) this.view.webContents.loadURL(this.base()); }
  makeSite(base) {
    const view = this.view = new WebContentsView({ webPreferences: { sandbox: true, spellcheck: false } });
    const site = view.webContents;
    view.setBackgroundColor(plain());
    this.failed = false;
    site.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; }); // shared pages and other sites belong in your browser
    site.on('will-navigate', (e) => { if (new URL(e.url).origin !== base) { e.preventDefault(); outside(e.url); } });
    site.on('did-fail-load', (e, code, why, url, main) => { if (main && code !== -3) { this.setFailed(true); this.refresh(); } }); // -3: a download, or a newer page took over
    site.on('did-navigate', () => { if (this.failed) { this.setFailed(false); this.refresh(); } });
    site.on('render-process-gone', () => { this.dropSite(); this.refresh(); });
    site.on('will-prevent-unload', (e) => { // an upload is running, or settings aren't saved
      if (!this.visible || dialog.showMessageBoxSync(this.win, { message: 'Leave this page?', detail: 'Uploads that are still running stop, and settings you haven’t saved are lost.', buttons: ['Stay', 'Leave'], defaultId: 0, cancelId: 0 })) e.preventDefault();
    });
    site.on('before-input-event', (e, key) => { if (key.type === 'keyDown' && (key.key === 'F5' || (key.control && key.key.toLowerCase() === 'r'))) { e.preventDefault(); site.reload(); } });
    this.win.contentView.addChildView(view);
    this.fit();
    site.loadURL(base);
  }
}
