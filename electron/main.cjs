/**
 * eDeltaCAD for Windows: the web app in an Electron window, with real file
 * paths, Windows commands for macros, and .DC files opening from Explorer.
 *
 * The app is served from the app:// scheme (not file://) so that it can load
 * its bundled samples, symbols and macros with fetch().
 */
const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, net, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const DIST = path.join(__dirname, '..', 'dist');
const HOME = path.join(app.getPath('documents'), 'eDeltaCAD');
const SYMBOLS = path.join(HOME, 'Symbols');

/** First run: make Documents\eDeltaCAD and copy DeltaCad's symbol libraries into it. */
function setUpFolders() {
  fs.mkdirSync(SYMBOLS, { recursive: true });
  const bundled = path.join(DIST, 'symbols');
  if (!fs.existsSync(bundled)) return;
  for (const f of fs.readdirSync(bundled)) {
    const to = path.join(SYMBOLS, f);
    if (!fs.existsSync(to)) fs.copyFileSync(path.join(bundled, f), to);
  }
}

const resolvePath = (p) => path.resolve(HOME, p);
const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
const filesToOpen = (argv) => argv.slice(1).filter((a) => !a.startsWith('-') && isFile(a)).map((a) => path.resolve(a));

let win = null;
let pending = filesToOpen(process.argv);

function sendFiles(paths) {
  if (!win) {
    pending.push(...paths);
    return;
  }
  for (const p of paths) win.webContents.send('open-file', p);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    title: 'eDeltaCAD',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: false },
  });
  win.maximize();
  // Links (the GitHub page in Help > About) open in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('did-finish-load', () => {
    const p = pending;
    pending = [];
    sendFiles(p);
  });
  win.on('closed', () => (win = null));
  void win.loadURL('app://edeltacad/index.html');
}

// ---- Calls from the page (see src/desktop.ts) ----

ipcMain.on('info', (e) => {
  e.returnValue = { platform: process.platform, homeDir: HOME, symbolsDir: SYMBOLS };
});
ipcMain.on('resolve', (e, p) => {
  e.returnValue = resolvePath(p);
});
ipcMain.on('read-file', (e, p) => {
  try {
    e.returnValue = { ok: true, data: fs.readFileSync(resolvePath(p)) };
  } catch (err) {
    e.returnValue = { ok: err.code === 'ENOENT' || err.code === 'EISDIR', data: null, error: err.message };
  }
});
ipcMain.on('write-file', (e, p, data) => {
  try {
    fs.writeFileSync(resolvePath(p), Buffer.from(data));
    e.returnValue = { ok: true };
  } catch (err) {
    e.returnValue = { ok: false, error: err.message };
  }
});
ipcMain.on('exists', (e, p) => {
  e.returnValue = fs.existsSync(resolvePath(p));
});
ipcMain.on('list-dir', (e, p) => {
  try {
    e.returnValue = fs.readdirSync(resolvePath(p), { withFileTypes: true }).map((d) => ({ name: d.name, dir: d.isDirectory() }));
  } catch {
    e.returnValue = [];
  }
});
ipcMain.handle('execute', (_e, command, wait) =>
  new Promise((resolve, reject) => {
    // Like WinExec: the command line runs as typed, from the eDeltaCAD folder.
    const child = spawn(command, { shell: true, cwd: HOME, windowsHide: false, detached: !wait, stdio: 'ignore' });
    child.on('error', (err) => reject(err));
    if (wait) child.on('exit', () => resolve());
    else {
      child.unref();
      resolve();
    }
  }),
);
ipcMain.handle('open-dialog', async (_e, opts) => {
  const r = await dialog.showOpenDialog(win, {
    title: opts.title,
    defaultPath: HOME,
    filters: [...(opts.filters ?? []), { name: 'All Files', extensions: ['*'] }],
    properties: opts.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
  });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('save-dialog', async (_e, opts) => {
  const r = await dialog.showSaveDialog(win, { title: opts.title, defaultPath: opts.defaultPath, filters: opts.filters });
  return r.canceled || !r.filePath ? null : r.filePath;
});

// ---- Start ----

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // A second launch (double-clicking another .DC file) opens it in this window.
  app.on('second-instance', (_e, argv) => {
    sendFiles(filesToOpen(argv));
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    // The app draws DeltaCad's own menu bar.
    Menu.setApplicationMenu(null);
    setUpFolders();
    protocol.handle('app', (req) => {
      const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '') || 'index.html';
      const file = path.normalize(path.join(DIST, rel));
      if (!file.startsWith(DIST)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
