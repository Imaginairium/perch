const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('perch', {
  ask: (what, value) => ipcRenderer.invoke('ask', what, value),
  on: (what, use) => ipcRenderer.on(what, (e, value) => use(value)),
});
