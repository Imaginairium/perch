/* Looks for a new version now and then, downloads it quietly, and installs it while nobody is at the PC. */
import electron, { app, powerMonitor } from 'electron';
import updater from 'electron-updater';

const { autoUpdater } = updater;
export const update = { state: app.isPackaged ? 'idle' : 'off', version: null };

export function watchUpdates({ changed, beforeRestart, busy }) {
  const set = (values) => { Object.assign(update, values); changed(); };
  const check = () => (update.state === 'ready' ? null : autoUpdater.checkForUpdates().catch(() => {}));
  const install = () => { beforeRestart(); autoUpdater.quitAndInstall(true, true); };
  if (!app.isPackaged) return { check: () => {}, install: () => {} };
  autoUpdater.logger = null;
  autoUpdater.on('checking-for-update', () => set({ state: 'checking' }));
  autoUpdater.on('update-available', (i) => set({ state: 'loading', version: i.version }));
  autoUpdater.on('update-not-available', () => set({ state: 'newest' }));
  autoUpdater.on('error', () => set({ state: 'failed' }));
  autoUpdater.on('update-downloaded', (i) => set({ state: 'ready', version: i.version }));
  electron.net.isOnline() && check();
  setInterval(check, 6 * 36e5);
  setInterval(() => { if (update.state === 'ready' && !busy() && powerMonitor.getSystemIdleTime() > 300) install(); }, 6e4);
  return { check, install };
}
