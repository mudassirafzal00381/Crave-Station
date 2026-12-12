// Crave Station desktop program: the web app in a window, plus silent printing.
// Nothing else: no database, no server, no access to files. The app itself comes
// from the internet address below, so it is updated without a new installation.
'use strict';
const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const path = require('node:path');
const { appUrl, sameOrigin, printOptions, mayAsk } = require('./rules');

const APP_URL = appUrl(process.env.CRAVE_APP_URL, process.argv);
let win = null;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function createWindow() {
  win = new BrowserWindow({
    width: 1366, height: 820, autoHideMenuBar: true, backgroundColor: '#121212',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: false, // kitchen tickets are printed while the window is behind another one
      autoplayPolicy: 'no-user-gesture-required', // the new-order sound
    },
  });
  // Only the app itself opens here; every other link opens in the normal browser.
  const elsewhere = (event, url) => { if (!sameOrigin(url, APP_URL)) { event.preventDefault(); if (/^https:/.test(url)) void shell.openExternal(url); } };
  win.webContents.on('will-navigate', (event) => elsewhere(event, event.url));
  win.webContents.on('will-redirect', (event) => elsewhere(event, event.url));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  // No internet at the start: try again by itself.
  win.webContents.on('did-fail-load', (_event, code, _text, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) setTimeout(() => { if (win) void win.loadURL(APP_URL).catch(() => {}); }, 5000);
  });
  win.on('closed', () => { win = null; });
  void win.loadURL(APP_URL).catch(() => {});
}

const fromApp = (event) => !!win && event.senderFrame === win.webContents.mainFrame && sameOrigin(event.senderFrame.url, APP_URL);

ipcMain.handle('printers', async (event) => {
  if (!fromApp(event)) return [];
  return (await win.webContents.getPrintersAsync()).map(p => ({ name: p.name }));
});

/** Prints a page without asking. Answers { ok } or { ok: false, error }; never uses another printer than the one asked for. */
ipcMain.handle('print', async (event, html, deviceName) => {
  if (!fromApp(event)) return { ok: false, error: 'Not allowed' };
  if (typeof html !== 'string' || !html || html.length > 2_000_000) return { ok: false, error: 'Nothing to print' };
  const name = typeof deviceName === 'string' ? deviceName : '';
  const printers = await win.webContents.getPrintersAsync();
  if (!printers.length) return { ok: false, error: 'No printer is installed on this PC' };
  if (name && !printers.some(p => p.name === name)) return { ok: false, error: `Printer "${name}" was not found on this PC` };
  // The ticket is plain HTML: no scripts, no access to anything.
  const paper = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, partition: 'print' } });
  try {
    await paper.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(html, 'utf8').toString('base64'));
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, error: 'The printer does not answer' }), 30_000);
      paper.webContents.print(printOptions(name), (ok, reason) => { clearTimeout(timer); resolve(ok ? { ok: true } : { ok: false, error: reason || 'Printing failed' }); });
    });
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    paper.destroy();
  }
});

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, answer) => answer(mayAsk(permission)));
  createWindow();
});
app.on('window-all-closed', () => app.quit());
