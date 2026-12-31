const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('studio', {
  newAlbum: () => ipcRenderer.invoke('album:new'),
  import: () => ipcRenderer.invoke('album:import'),
  open: () => ipcRenderer.invoke('album:open'),
  save: doc => ipcRenderer.invoke('album:save', doc),
  proof: (bytes, number) => ipcRenderer.invoke('album:proof', bytes, number),
  dirty: state => ipcRenderer.send('album:dirty',state)
});
