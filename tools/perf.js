// Performance probe in a real (visible) window: boots the game, starts day 1 and walks/sprints a
// route through the island with simulated keys while recording every frame time, shader
// compiles, texture uploads and long frames (hitches). Prints a summary and writes
// tools/out/perf.json.
//   npx electron tools/perf.js [quality]
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
process.env.HALCYON_LOG_DIR = path.join(__dirname, 'out', 'logs');
const { registerIpc } = require('../electron/ipc');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('disable-frame-rate-limit');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
let win; const ipc = registerIpc({ ipcMain, app, getWindow: () => win });
const quality = process.argv.find((a) => /^(low|medium|high|ultra)$/.test(a)) || 'high';

app.whenReady().then(async () => {
  protocol.handle('app', (req) => net.fetch(pathToFileURL(path.join(__dirname, '..', 'app', decodeURIComponent(new URL(req.url).pathname))).toString()));
  const off = !process.env.PERF_WINDOW;   // headless by default (offscreen, muted); PERF_WINDOW=1 for a visible window
  win = new BrowserWindow({ width: 1920, height: 1080, show: !off, x: 0, y: 0, webPreferences: { preload: path.join(__dirname, '..', 'electron', 'preload.js'), backgroundThrottling: false, offscreen: off } });
  if (off) win.webContents.setFrameRate(240);
  win.webContents.setAudioMuted(true);
  const t0 = Date.now();
  await win.loadURL(`app://halcyon/index.html?test&quality=${quality}`);
  for (let i = 0; i < 400; i++) { if (await win.webContents.executeJavaScript('!!window.__H').catch(() => false)) break; await new Promise((r) => setTimeout(r, 250)); }
  const boot = (Date.now() - t0) / 1000;
  const res = await win.webContents.executeJavaScript(`(async () => {
    const g = __H.game, r = g.renderer;
    const sleep = (ms) => new Promise((s) => setTimeout(s, ms));
    // a route: [x, z, yaw, seconds, sprint]
    await sleep(3000);
    const route = [[4, 26, Math.PI, 6, 0], [20, -60, 0.0, 6, 1], [40, -200, 0.1, 6, 1], [150, 20, -1.5, 6, 1], [300, 40, -1.4, 6, 1], [215, -140, -1.0, 5, 0], [190, 245, -0.7, 5, 1], [-250, -15, 1.7, 6, 1], [-300, -215, 0, 5, 1]];
    g.state = 'play'; g.ui.show(null); g.ui.hud(true); g.story.startDay(1); __H.time(10);
    const frames = []; const hitches = [];
    let last = performance.now(), progs = r.info.programs.length, tex = r.info.memory.textures, label = 'start';
    let running = true;
    const tick = () => {
      if (!running) return;
      const now = performance.now(); const dt = now - last; last = now;
      frames.push(dt);
      const p = r.info.programs.length, t = r.info.memory.textures;
      if (dt > 34) hitches.push({ ms: +dt.toFixed(1), at: label, newPrograms: p - progs, newTextures: t - tex });
      progs = p; tex = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    const perLeg = [];
    for (const [x, z, yaw, secs, sprint] of route) {
      label = x + ',' + z;
      __H.at(x, z, yaw, 0);
      g.input.keys.clear(); g.input.keys.add('KeyW'); if (sprint) g.input.keys.add('ShiftLeft');
      const n0 = frames.length;
      await sleep(secs * 1000);
      const leg = frames.slice(n0).sort((a, b) => a - b);
      perLeg.push({ at: label, fps: Math.round(1000 / (leg.reduce((a, b) => a + b, 0) / leg.length)), p95ms: +leg[Math.floor(leg.length * 0.95)].toFixed(1), calls: r.info.render.calls, tris: r.info.render.triangles });
    }
    // night
    __H.time(23); label = 'night'; await sleep(4000);
    running = false; g.input.keys.clear();
    const s = frames.slice(30).sort((a, b) => a - b);
    return { frames: s.length, avgFps: Math.round(1000 / (s.reduce((a, b) => a + b, 0) / s.length)), p50: +s[s.length >> 1].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), max: +s[s.length - 1].toFixed(1),
      hitches: hitches.length, worst: hitches.sort((a, b) => b.ms - a.ms).slice(0, 12), perLeg, programs: r.info.programs.length, textures: r.info.memory.textures, geometries: r.info.memory.geometries,
      heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6), errors: __H.state().errors };
  })()`);
  res.boot = boot; res.quality = quality;
  fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'out', 'perf.json'), JSON.stringify(res, null, 1));
  console.log(JSON.stringify(res, null, 1));
  await ipc.close(); app.exit(0);
});
