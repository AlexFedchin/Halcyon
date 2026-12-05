// Halcyon - Electron shell
const { app, BrowserWindow, ipcMain, screen, shell, protocol, net } = require('electron');
const { pathToFileURL } = require('url');
const path = require('path');
const { registerIpc } = require('./ipc');

// Prefer the discrete GPU and never fall back to software rendering because of the blocklist.
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// The game is served from app:// (a standard, secure scheme) so fetch() works for every asset.
const APP_DIR = path.join(__dirname, '..', 'app');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

let win = null;

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const windowed = process.argv.includes('--windowed');
  win = new BrowserWindow({
    width: Math.min(1600, width),
    height: Math.min(900, height),
    minWidth: 960,
    minHeight: 540,
    backgroundColor: '#dff3ff',
    title: 'Halcyon',
    show: false,
    fullscreen: !windowed,
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  win.setMenu(null);
  win.loadURL('app://halcyon/index.html' + (process.argv.includes('--test') ? '?test' : ''));
  win.once('ready-to-show', () => win.show());

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); event.preventDefault(); }
    else if (input.key === 'F12') { win.webContents.toggleDevTools(); event.preventDefault(); }
  });
  win.webContents.on('render-process-gone', (_e, d) => ipc.log({ level: 'fatal', msg: 'renderer gone: ' + d.reason }));
  win.on('closed', () => { win = null; });
}

const ipc = registerIpc({ ipcMain, app, shell, getWindow: () => win });
app.on('before-quit', () => ipc.close());
app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '');
    const full = path.normalize(path.join(APP_DIR, rel));
    if (!full.startsWith(APP_DIR)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(full).toString());
  });
  createWindow();
});
app.on('window-all-closed', () => app.quit());
