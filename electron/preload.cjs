/** Gives the page the `edeltacadDesktop` object described in src/desktop.ts. */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const info = ipcRenderer.sendSync('info');
const openListeners = [];
const queued = [];
ipcRenderer.on('open-file', (_e, p) => {
  if (openListeners.length) openListeners.forEach((cb) => cb(p));
  else queued.push(p);
});

contextBridge.exposeInMainWorld('edeltacadDesktop', {
  platform: info.platform,
  homeDir: info.homeDir,
  symbolsDir: info.symbolsDir,
  resolve: (p) => ipcRenderer.sendSync('resolve', String(p)),
  readFile: (p) => {
    const r = ipcRenderer.sendSync('read-file', String(p));
    if (!r.ok) throw new Error(r.error);
    return r.data ? new Uint8Array(r.data) : null;
  },
  writeFile: (p, bytes) => {
    const r = ipcRenderer.sendSync('write-file', String(p), bytes);
    if (!r.ok) throw new Error(r.error);
  },
  exists: (p) => ipcRenderer.sendSync('exists', String(p)),
  listDir: (p) => ipcRenderer.sendSync('list-dir', String(p)),
  execute: (command, wait) => ipcRenderer.invoke('execute', String(command), !!wait),
  showOpenDialog: (opts) => ipcRenderer.invoke('open-dialog', opts ?? {}),
  showSaveDialog: (opts) => ipcRenderer.invoke('save-dialog', opts ?? {}),
  onOpenFile: (cb) => {
    openListeners.push(cb);
    queued.splice(0).forEach((p) => cb(p));
  },
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
});
