'use strict';

/*
 * Desktop shell for Night City Mod Audit.
 *
 * The audit engine is the same scanner/server pair used by the CLI, hosted on
 * an ephemeral loopback port. The window is a normal Chromium view with no
 * Node integration; it can only reach 127.0.0.1 and the app's own UI.
 */

const { app, BrowserWindow, Menu, dialog, shell, session, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_NAME = 'Overload';
const APP_ID = 'com.nightcity.modaudit';

app.setName(APP_NAME);
app.setAppUserModelId(APP_ID);

// Rename migration: carry settings/catalog over from the old
// "Night City Mod Audit" app-data folder so upgrades lose nothing.
function migrateUserData() {
  try {
    const oldDir = path.join(app.getPath('appData'), 'Night City Mod Audit');
    const newDir = app.getPath('userData');
    if (path.resolve(oldDir) === path.resolve(newDir)) return;
    if (!fs.existsSync(oldDir)) return;
    if (!fs.existsSync(newDir)) {
      fs.renameSync(oldDir, newDir);
      return;
    }
    for (const f of ['settings.json', 'catalog.json', 'update-cache.json', 'priority-order.json', 'redmod-order.json', 'nexus-meta-user.json']) {
      const src = path.join(oldDir, f);
      const dst = path.join(newDir, f);
      if (fs.existsSync(src) && !fs.existsSync(dst)) fs.copyFileSync(src, dst);
    }
  } catch { /* migration is best-effort */ }
}
migrateUserData();

const USER_DATA = app.getPath('userData');
fs.mkdirSync(USER_DATA, { recursive: true });

// OAuth tokens live in settings.json, encrypted with Electron safeStorage
// (DPAPI on Windows) by server.js when the app runs inside Electron.

// Catalog and settings live in %APPDATA%\Overload. The bundled Nexus snapshot
// is read from the app package.
process.env.CP2077_DATA_DIR = USER_DATA;

let mainWindow = null;
let serverInfo = null;
let quitting = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

function readWindowState() {
  try {
    return JSON.parse(fs.readFileSync(path.join(USER_DATA, 'window.json'), 'utf8'));
  } catch {
    return {};
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed() || win.isMinimized() || win.isMaximized()) return;
  try {
    fs.writeFileSync(path.join(USER_DATA, 'window.json'), JSON.stringify(win.getBounds()), 'utf8');
  } catch { /* non-fatal */ }
}

function isLocal(url) {
  return /^http:\/\/127\.0\.0\.1:\d+(\/|$)/.test(url);
}

function configureDownloads() {
  session.defaultSession.on('will-download', (event, item, webContents) => {
    const owner = BrowserWindow.fromWebContents(webContents) || mainWindow;
    const suggested = item.getFilename() || 'export';
    const target = dialog.showSaveDialogSync(owner, {
      title: 'Save export',
      defaultPath: path.join(app.getPath('downloads'), suggested),
      filters: suggested.endsWith('.json')
        ? [{ name: 'JSON', extensions: ['json'] }]
        : suggested.endsWith('.csv')
          ? [{ name: 'CSV', extensions: ['csv'] }]
          : [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (!target) {
      item.cancel();
      return;
    }
    item.setSavePath(target);
  });
}

function buildMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Launch Cyberpunk 2077',
          click: () => {
            const game = process.env.CP2077_GAME || 'D:\\SteamLibrary\\steamapps\\common\\Cyberpunk 2077';
            shell.openPath(path.join(game, 'bin', 'x64', 'Cyberpunk2077.exe'));
          },
        },
        {
          label: 'Open data folder',
          click: () => shell.openPath(USER_DATA),
        },
        {
          label: 'Open export folder',
          click: () => shell.openPath(app.getPath('downloads')),
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About Night City Mod Audit',
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: `About ${APP_NAME}`,
              message: `${APP_NAME} ${app.getVersion()}`,
              detail: [
                'Read-only audit of the Cyberpunk 2077 Vortex collection.',
                '',
                `Catalog and settings: ${USER_DATA}`,
                serverInfo ? `Local UI: http://${serverInfo.host}:${serverInfo.port}` : '',
                '',
                'The app never edits Vortex, the game folder, or your mods.',
                '',
                'Support development: https://www.buymeacoffee.com/AZzarashi',
              ].join('\n'),
              buttons: ['Close'],
            });
          },
        },
        {
          label: 'Support Overload on Buy Me a Coffee',
          click: () => shell.openExternal('https://www.buymeacoffee.com/AZzarashi'),
        },
        {
          label: 'Game folder',
          click: () => shell.openPath(process.env.CP2077_GAME || 'D:\\SteamLibrary\\steamapps\\common\\Cyberpunk 2077'),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  const { start } = require('../server');
  serverInfo = await start(0, '127.0.0.1');

  const saved = readWindowState();
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.ico')
    : path.join(__dirname, '..', 'build', 'icon.ico');
  const win = new BrowserWindow({
    width: saved.width || 1440,
    height: saved.height || 940,
    x: saved.x,
    y: saved.y,
    minWidth: 960,
    minHeight: 620,
    show: false,
    backgroundColor: '#070910',
    title: APP_NAME,
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
      spellcheck: false,
    },
  });

  mainWindow = win;
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => win.show());
  win.on('close', () => saveWindowState(win));
  win.on('closed', () => { mainWindow = null; });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!isLocal(url)) {
      event.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  await win.loadURL(`http://${serverInfo.host}:${serverInfo.port}/`);
}

ipcMain.handle('shell:openExternal', async (event, url) => {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false, error: 'unsupported URL' };
    await shell.openExternal(parsed.toString());
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});
ipcMain.handle('dialog:pickFolder', async () => {
  const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? '' : (result.filePaths[0] || '');
});
ipcMain.on('app:restart', () => {
  app.relaunch();
  app.quit();
});

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

app.whenReady().then(async () => {
  configureDownloads();
  buildMenu();
  try {
    await createWindow();
  } catch (err) {
    dialog.showErrorBox('Could not start Night City Mod Audit', String(err && err.message ? err.message : err));
    app.quit();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => { quitting = true; });

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

process.on('uncaughtException', (err) => {
  if (!quitting) dialog.showErrorBox('Unexpected error', String(err && err.stack ? err.stack : err));
});
