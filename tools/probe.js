// Probe: boots the game offscreen like the smoke test, then runs a list of steps from a JSON file:
// [{"js": "code run in the page (its value is printed)"}, {"shot": "name"}, {"wait": ms}, {"size": [w, h]}]
// (size resizes the window, like going fullscreen on another monitor)
//   npx electron tools/probe.js steps.json      screenshots go to tools/out/<name>.png
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '..');
const APP_DIR = path.join(ROOT, 'app');
const OUT = path.join(__dirname, 'out');
process.env.HALCYON_LOG_DIR = path.join(OUT, 'logs');
const { registerIpc } = require('../electron/ipc');

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
fs.mkdirSync(OUT, { recursive: true });
const stepsFile = process.argv.slice(2).find((a) => a.endsWith('.json'));
const STEPS = JSON.parse(fs.readFileSync(stepsFile, 'utf8'));

let win = null;
const ipc = registerIpc({ ipcMain, app, getWindow: () => win });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  protocol.handle('app', (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '');
    return net.fetch(pathToFileURL(path.join(APP_DIR, rel)).toString());
  });
  const [w, h] = (process.env.SMOKE_SIZE || '1600x900').split('x').map(Number);
  win = new BrowserWindow({ width: w, height: h, show: false, webPreferences: { preload: path.join(ROOT, 'electron', 'preload.js'), contextIsolation: true, offscreen: true, backgroundThrottling: false } });
  win.webContents.setAudioMuted(true);
  const errors = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); if (e.level === 'warning' && !/GPU stall|THREE.WebGLRenderer|precision/.test(e.message)) console.log('  warn:', e.message.slice(0, 300)); });
  win.webContents.on('render-process-gone', (_e, d) => errors.push('renderer gone: ' + d.reason));
  const t0 = Date.now();
  await win.loadURL(`app://halcyon/index.html?test&quality=${process.env.SMOKE_QUALITY || 'high'}`);
  let ok = false;
  for (let i = 0; i < 400; i++) { try { if (await win.webContents.executeJavaScript('!!window.__H')) { ok = true; break; } } catch { /* loading */ } await sleep(500); }
  console.log(ok ? `booted in ${((Date.now() - t0) / 1000).toFixed(1)} s` : 'BOOT FAILED');
  if (!ok) { console.log(errors.join('\n')); await ipc.close(); app.exit(1); return; }
  const js = (c) => win.webContents.executeJavaScript(c);
  for (const st of STEPS) {
    if (st.js) { try { const v = await js(st.js); if (v !== undefined) console.log('js:', typeof v === 'string' ? v : JSON.stringify(v)); } catch (e) { console.log('js error:', e.message); errors.push(String(e.message)); } }
    if (st.wait) await sleep(st.wait);
    if (st.size) { win.setSize(st.size[0], st.size[1]); win.webContents.invalidate(); await sleep(800); console.log('resized', st.size.join('x')); }
    if (st.shot) { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(OUT, st.shot + '.png'), img.toPNG()); console.log('shot', st.shot); }
  }
  console.log(errors.length ? `ERRORS (${errors.length}):\n` + [...new Set(errors)].slice(0, 20).join('\n') : 'no console errors');
  await ipc.close();
  app.exit(errors.length ? 1 : 0);
});
