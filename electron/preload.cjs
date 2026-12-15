const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nca', {
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  restartApp: () => ipcRenderer.send('app:restart'),
  encryptKey: (plain) => ipcRenderer.invoke('nexuskey:encrypt', plain),
  clearKey: () => ipcRenderer.send('nexuskey:clear'),
  isElectron: true,
});
