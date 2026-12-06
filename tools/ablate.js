// Measures fps at a fixed view with rendering features switched off one at a time.
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path'); const { pathToFileURL } = require('url');
process.env.HALCYON_LOG_DIR = path.join(__dirname, 'out', 'logs');
const { registerIpc } = require('../electron/ipc');
app.commandLine.appendSwitch('ignore-gpu-blocklist'); app.commandLine.appendSwitch('force_high_performance_gpu'); app.commandLine.appendSwitch('disable-frame-rate-limit');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
let win; const ipc = registerIpc({ ipcMain, app, getWindow: () => win });
app.whenReady().then(async () => {
  protocol.handle('app', (req) => net.fetch(pathToFileURL(path.join(__dirname, '..', 'app', decodeURIComponent(new URL(req.url).pathname))).toString()));
  win = new BrowserWindow({ width: 1920, height: 1080, show: false, x: 0, y: 0, webPreferences: { preload: path.join(__dirname, '..', 'electron', 'preload.js'), backgroundThrottling: false, offscreen: true } });
  win.webContents.setAudioMuted(true);
  win.webContents.setFrameRate(240);   // headless: offscreen, muted
  await win.loadURL('app://halcyon/index.html?test&quality=' + (process.argv[2] || 'high'));
  for (let i = 0; i < 400; i++) { if (await win.webContents.executeJavaScript('!!window.__H').catch(() => false)) break; await new Promise((r) => setTimeout(r, 250)); }
  const res = await win.webContents.executeJavaScript(`(async () => {
    const g = __H.game, w = g.world, sleep = (ms) => new Promise((s) => setTimeout(s, ms));
    g.state = 'play'; g.ui.show(null); g.story.startDay(1); __H.time(10); __H.at(22, 38, 0.55, 0);
    const measure = async () => { await sleep(1200); let n = 0; const t0 = performance.now(); await new Promise((res) => { const f = () => { n++; if (performance.now() - t0 < 2500) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); }); return Math.round(n / ((performance.now() - t0) / 1000)); };
    const out = { base: await measure() };
    const tests = {
      noAO: [() => g.post.ao && (g.post.ao.enabled = false), () => g.post.ao && (g.post.ao.enabled = true)],
      noBloom: [() => g.post.bloom.enabled = false, () => g.post.bloom.enabled = true],
      noShadows: [() => w.csm.lights.forEach((l) => l.castShadow = false), () => w.csm.lights.forEach((l) => l.castShadow = true)],
      noGrass: [() => w.grass.forEach((x) => x.mesh.visible = false), () => w.grass.forEach((x) => x.mesh.visible = true)],
      noFlora: [() => w.flora.group.visible = false, () => w.flora.group.visible = true],
      noStructs: [() => g.scene.children.filter((c) => c.isGroup && !c.name).forEach((c) => c.visible = false), () => g.scene.children.filter((c) => c.isGroup && !c.name).forEach((c) => c.visible = true)],
      noWater: [() => { w.ocean.visible = false; }, () => { w.ocean.visible = true; }],
      noFX: [() => w.fx.group.visible = false, () => w.fx.group.visible = true],
      noFauna: [() => w.fauna.group.visible = false, () => w.fauna.group.visible = true],
      halfRes: [() => { g.renderer.setPixelRatio(0.5); g.resize(); }, () => { g.renderer.setPixelRatio(1); g.resize(); }],
    };
    for (const [k, [a, b]] of Object.entries(tests)) { a(); out[k] = await measure(); b(); }
    return out;
  })()`);
  console.log(JSON.stringify(res));
  await ipc.close(); app.exit(0);
});
