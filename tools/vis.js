// Boots the game offscreen and prints the result of __H.diag().
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path'); const { pathToFileURL } = require('url');
process.env.HALCYON_LOG_DIR = path.join(__dirname, 'out', 'logs');
const { registerIpc } = require('../electron/ipc');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
let win; const ipc = registerIpc({ ipcMain, app, getWindow: () => win });
app.whenReady().then(async () => {
  protocol.handle('app', (req) => net.fetch(pathToFileURL(path.join(__dirname, '..', 'app', decodeURIComponent(new URL(req.url).pathname))).toString()));
  win = new BrowserWindow({ width: 1920, height: 1080, show: false, webPreferences: { preload: path.join(__dirname, '..', 'electron', 'preload.js'), backgroundThrottling: false, offscreen: true } });
  win.webContents.setAudioMuted(true);
  await win.loadURL('app://halcyon/index.html?test');
  for (let i = 0; i < 200; i++) { if (await win.webContents.executeJavaScript('!!window.__H')) break; await new Promise((r) => setTimeout(r, 500)); }
  await new Promise((r) => setTimeout(r, 2000));
  console.log(JSON.stringify(await win.webContents.executeJavaScript(process.argv[2] || '__H.diag()'), null, 1));
  await ipc.close(); app.exit(0);
});
