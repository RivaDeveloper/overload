const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nca', {
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  restartApp: () => ipcRenderer.send('app:restart'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  isElectron: true,
});
