import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import { AprsClient } from './aprs';
import { installAppMenu } from './menu';
import { CALL_SIGN_PATTERN, isAprsArea } from '../shared/aprs';

let mainWindow: BrowserWindow | null = null;

const aprs = new AprsClient((stations) => {
  mainWindow?.webContents.send('aprs:stations', stations);
});

function openExternalIfHttps(url: string): void {
  if (url.startsWith('https://')) void shell.openExternal(url);
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'Map',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = win;
  win.on('closed', () => {
    mainWindow = null;
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalIfHttps(url);
    return { action: 'deny' };
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

ipcMain.on('aprs:connect', (_event, callSign: unknown, area: unknown) => {
  if (typeof callSign !== 'string' || !CALL_SIGN_PATTERN.test(callSign) || !isAprsArea(area)) return;
  aprs.start(callSign, area);
});

ipcMain.on('aprs:set-area', (_event, area: unknown) => {
  if (isAprsArea(area)) aprs.setArea(area);
});

void app.whenReady().then(() => {
  installAppMenu((command) => mainWindow?.webContents.send('foxhunt:command', command));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  aprs.stop();
  if (process.platform !== 'darwin') app.quit();
});
