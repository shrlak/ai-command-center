// The few things the page may ask the Mac app to do. Nothing else of Electron is reachable from it.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  openMain: (to) => ipcRenderer.send('open-main', String(to)),
  onOpen: (fn) => { ipcRenderer.on('go', (_e, to) => fn(to)); },
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  getLogin: () => ipcRenderer.invoke('get-login'),
  setLogin: (on) => ipcRenderer.invoke('set-login', !!on),
  testNotice: () => ipcRenderer.invoke('test-notice'),
  getQuick: () => ipcRenderer.invoke('get-quick'),
  setQuick: (key) => ipcRenderer.invoke('set-quick', String(key)),
  quickSize: (height) => ipcRenderer.send('quick-size', +height),
  quickClose: () => ipcRenderer.send('quick-close'),
  quickHold: () => ipcRenderer.send('quick-hold'),
  onQuick: (fn) => { ipcRenderer.on('quick', () => fn()); },
  saveFile: (name, text) => ipcRenderer.invoke('save-file', String(name), String(text)),
  moveHome: () => ipcRenderer.send('move-home'),
  widgetHit: (on) => ipcRenderer.send('widget-hit', !!on),
  widgetDrag: (on) => ipcRenderer.send('widget-drag', !!on),
  onWidgetPlace: (fn) => { ipcRenderer.on('widget-place', (_e, at) => fn(at)); },
  widgetSize: (s) => ipcRenderer.send('widget-size', { width: +s.width, height: +s.height }),
});
