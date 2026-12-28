/* The small GIF picker that opens over whatever you're doing. */
import path from 'node:path';
import { BrowserWindow, nativeTheme, screen } from 'electron';
import { activeWindow, boundsOf } from './windows.js';

const FOLD_AWAY = 10 * 6e4; // hidden this long, a window closes to give its memory back
export const page = (name) => path.join(import.meta.dirname, '../ui', name);
export const ICON = path.join(import.meta.dirname, '../build/icon.png');
export const plain = () => (nativeTheme.shouldUseDarkColors ? '#121213' : '#f4f4f2');
/* Our own pages never go anywhere else. */
export function stay(contents) {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (e) => e.preventDefault());
}

export class Picker {
  constructor({ store, opened }) { Object.assign(this, { store, opened, from: null }); }
  get visible() { return Boolean(this.win?.isVisible()); }
  tell(what, value) { this.win?.webContents.send(what, value); }

  make() {
    const [width, height] = this.store.get('size');
    const win = this.win = new BrowserWindow({
      width, height, minWidth: 380, minHeight: 420, show: false, frame: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      title: 'Perch GIFs', icon: ICON, backgroundColor: plain(),
      webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs'), sandbox: true, spellcheck: false },
    });
    stay(win.webContents);
    win.webContents.on('render-process-gone', () => win.destroy());
    win.on('blur', () => this.hide());
    win.on('resized', () => this.store.set({ size: win.getSize() }));
    win.on('close', (e) => { e.preventDefault(); this.hide(); });
    win.on('closed', () => { this.win = null; });
    win.loadFile(page('picker.html'));
    return new Promise((ready) => win.once('ready-to-show', ready));
  }
  close() { clearTimeout(this.folding); this.win?.destroy(); }
  hide() {
    if (!this.visible) return;
    this.win.hide();
    this.tell('hidden');
    clearTimeout(this.folding);
    this.folding = setTimeout(() => { if (!this.visible) this.close(); }, FOLD_AWAY);
  }
  /* In the corner of the window you're in, just above where Discord has its message box. */
  place() {
    const [width, height] = this.win.getSize();
    const at = boundsOf(this.from);
    const from = at ? screen.screenToDipRect(null, at) : screen.getPrimaryDisplay().workArea;
    const room = at ? screen.getDisplayMatching(from).workArea : from;
    const keep = (v, low, high) => Math.round(Math.max(low, Math.min(v, high)));
    this.win.setBounds({
      x: keep(from.x + from.width - width - 24, room.x + 12, room.x + room.width - width - 12),
      y: keep(from.y + from.height - height - (at ? 84 : 24), room.y + 12, room.y + room.height - height - 12), width, height,
    });
  }
  async open(from) {
    if (this.opening) return;
    this.opening = true;
    try {
      this.from = from;
      clearTimeout(this.folding);
      if (!this.win) await this.make();
      this.place();
      this.tell('open');
      this.win.show();
      this.win.focus();
      this.opened();
    } finally { this.opening = false; }
  }
  toggle() { if (this.visible && this.win.isFocused()) this.hide(); else this.open(this.visible ? this.from : activeWindow()); }
}
