/* Stands in for Discord in try.mjs: Discord is an Electron window with a text box, too. */
const { app, BrowserWindow } = require('electron');

app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 1000, height: 700, x: 10, y: 10, title: 'Chat' });
  win.loadURL(`data:text/html,${encodeURIComponent('<title>Chat</title><body style="margin:0;height:100vh;display:flex;background:#313338"><textarea autofocus style="margin:auto 20px 20px;flex:1;height:44px;border:0;border-radius:8px;background:#383a40;color:#fff;font:16px sans-serif;padding:11px"></textarea>')}`);
});
