// Smoke test + screenshot tour: boots the real game offscreen, visits places at chosen days and
// times through the test hooks (window.__H) and saves screenshots to tools/out/. Fails (exit 1)
// if the game doesn't boot or logs errors.
//   npx electron tools/smoke.js                 all shots
//   npx electron tools/smoke.js plaza dome      only shots whose name contains these
//   SMOKE_SIZE=1920x1080 SMOKE_QUALITY=ultra npx electron tools/smoke.js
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
const filters = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('.js') && a !== '.');

// name, day, hour, x, z, yaw, pitch, [y]
const SHOTS = [
  ['menu', 0],
  ['plaza_morning', 1, 9.2, 22, 38, 0.55, -0.02],
  ['plaza_fountain', 1, 11, -8, 30, -0.25, 0.05],
  ['lodge', 1, 16.5, -48, 66, 0.55, -0.05],
  ['meadow', 1, 10.5, 250, 40, -1.4, 0.02],
  ['skywalk', 1, 13, 40, -195, 0.1, 0.18],
  ['skywalk_bridge', 1, 14, 30, -255, 2.4, -0.05, 'deck'],
  ['dome_outside', 1, 15, 215, -140, -1.1, 0.12],
  ['dome_inside', 1, 12, 258, -178, 0.9, 0.12],
  ['lagoon', 2, 17.2, 190, 245, -0.75, 0.02],
  ['waterfall', 2, 12, 140, 300, 1.6, 0.12],
  ['grove', 4, 11, -250, -15, 1.7, 0.0],
  ['spire', 5, 15.5, -300, -215, 0.0, 0.25],
  ['dusk_plaza', 1, 19.4, 22, 38, 0.55, 0.0],
  ['night1', 1, 23, 20, 50, 0.8, 0.0],
  ['night4_grove', 4, 23, -220, -12, 1.6, 0.0],
  ['day5_storm', 5, 15, 30, 40, 0.3, 0.05],
  ['turbine', 1, 11, 360, 175, 0.05, 0.2],
  ['entity_attendant', 3, 22.5, 20, 50, 0.8, 0.05, null, "{const g=__H.game; const m=g.entities.mannequins[0]; const p=g.player.pos; m.obj.position.set(p.x-Math.sin(0.8)*4, p.y, p.z-Math.cos(0.8)*4); m.obj.visible=true; m.mode='statue'; g.player.flashOn=true;}"],
  ['entity_creature', 4, 22.5, -220, -12, 1.6, 0.1, null, "{const g=__H.game; const c=g.entities.creature; const p=g.player.pos; c.obj.position.set(p.x-Math.sin(1.6)*6, g.world.terrain.height(p.x-Math.sin(1.6)*6,p.z-Math.cos(1.6)*6), p.z-Math.cos(1.6)*6); c.obj.rotation.y=1.6; c.obj.visible=true; c.state='wander'; g.entities.anim(c,'roar',0); c.mixer.update(0.8); g.player.flashOn=true; g.entities.active=false;}"],
  ['pier_beacon', 2, 16, 300, 368, 0.85, 0.05],
  ['fountain_close', 1, 11, 0, 17, 0.0, 0.12],
  ['sun_view', 1, 16.8, 10, 60, 0, 0, null, "{const g=__H.game; const s=g.world.sunDir; g.player.yaw=Math.atan2(-s.x,-s.z); g.player.pitch=Math.asin(s.y)-0.12;}"],
  ['rail_hub', 1, 13, 33, -252, 0.9, -0.12, 'deck'],
  ['rail_pier', 2, 15, 222, 289, -0.75, -0.08],
  ['rail_helix', 1, 13, -14, -276, 2.6, 0.05],
  ['int_lodge', 1, 13, -57.5, 46.5, 1.57, -0.05, null, "{__H.at(-57.5, 46.5, 1.57, -0.05, 14.4);}"],
  ['int_tower', 1, 13, 0, -224.5, 0.0, 0.1, null, "{__H.at(0, -224.5, 0.0, 0.1, 26.1);}"],
  ['int_lodge2', 1, 13, 0, 0, 0, 0, null, "{__H.at(-53.5, 51, 1.35, -0.06, 14.42);}"],
  ['int_tower2', 1, 13, 0, 0, 0, 0, null, "{__H.at(4.27, -222.88, 0.541, -0.02, 26.75);}"],
  ['int_aqualounge', 1, 13, 0, 0, 0, 0, null, "{__H.at(30.01, -281.50, 0.001, -0.02, 26.75);}"],
  ['int_greenroom', 1, 13, 0, 0, 0, 0, null, "{__H.at(61.27, -235.71, 0.971, -0.08, 38.05);}"],
  ['int_skylounge', 1, 13, 0, 0, 0, 0, null, "{__H.at(30.01, -281.50, 0.001, -0.05, 50.05);}"],
  ['tower_door', 1, 13, 0, 0, 0, 0, null, "{__H.at(20, -214, -2.1, 0.05);}"],
  ['decay1', 1, 12, 150, 24, 1.25, 0.04],
  ['decay2', 2, 12, 150, 24, 1.25, 0.04],
  ['decay3', 3, 12, 150, 24, 1.25, 0.04],
  ['decay4', 4, 12, 150, 24, 1.25, 0.04],
  ['decay5', 5, 15.5, 150, 24, 1.25, 0.04],
  ['fix_floor', 2, 8.0, -65.2, 47.2, -1.476, -0.288, null, "{__H.at(-65.2, 47.2, -1.476, -0.288, 14.4);}"],
  ['fix_desk', 2, 8.1, -60, 41.96, 0.816, -0.517, null, "{__H.at(-60, 41.96, 0.816, -0.517, 14.4);}"],
  ['fix_stools', 2, 8.2, -54.7, 44.83, 3.28, -0.994, null, "{__H.at(-54.7, 44.83, 3.28, -0.994, 14.4);}"],
  ['fix_hill', 2, 8.3, -50.06, 75.06, 3.364, 0.066, null, null],
  ['fix_bubbles', 2, 8.4, -47.73, 63.31, 5.036, 0.066, null, null],
  ['fix_rocks', 2, 8.6, 22.88, 143.92, 3.038, 0.218, null, null],
  ['fix_palm', 2, 8.9, 152.9, 146.32, 4.286, 0.376, null, null],
  ['fix_turbine', 2, 9.0, 191.81, 131.15, 5.051, 0.233, null, null],
  ['fix_plants', 2, 9.1, 197.87, 129.57, 4.741, -0.667, null, null],
  ['fix_sandgrass', 2, 9.4, 187.53, 189.7, 2.482, -0.631, null, null],
  ['fix_orb', 2, 9.5, 150.66, 182.45, 0.662, -0.075, null, null],
  ['fix_water', 2, 9.7, 179.81, 238.37, -3.12, -0.343, null, "{__H.at(179.81, 238.37, -3.12, -0.343, 0.06);}"],
  ['fix_pier', 2, 9.95, 179.3, 249.19, -1.648, 0, null, "{__H.at(179.3, 249.19, -1.648, 0, -1.25);}"],
  ['fix_pier_shore', 2, 10, 172, 230, -2.42, -0.1],
  ['fix_falls', 2, 10.15, 122.82, 280.92, 1.945, 0.376, null, null],
  ['fix_falls2', 2, 10.2, 138, 300, 1.36, 0.22],
  ['fix_falls3', 2, 10.3, 76, 304, -1.95, -0.22],
  ['fix_water2', 2, 10, 196, 236, -2.6, -0.12],
  ['fix_water3', 2, 10, 150, 228, -2.0, -0.05],
  ['fix_grassfar', 1, 10.5, 250, 40, -1.4, 0.02, null, null],
  ['fix_grassfar2', 1, 11, -8, 90, 3.3, 0.0, null, null],
  ['fix_lamps', 1, 22.5, 22, 38, 0.55, 0.0],
  ['fix_lamps2', 1, 22.5, 40, -195, 0.1, 0.1],
  ['fix_lamps3', 1, 22.5, 172, 230, -2.42, -0.05],
  ['fix_lamps4', 1, 22.5, 0.57, 20.5, 0.78, 0.5],
  // F8 comment box (keep last: it stays open). Types a comment and presses Enter after the shot.
  ['report_box', 1, 11, -8, 30, -0.25, 0.05, null, "{__H.game.noReportComment=false; __H.game.reportPending=true; setTimeout(()=>{document.getElementById('reportText').value='Railing floats above the step here';}, 1200);}"],
];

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
  for (const s of SHOTS) {
    const [name, day, hour, x, z, yaw, pitch, ymode, extra] = s;
    if (filters.length && !filters.some((f) => name.includes(f))) continue;
    if (day) {
      await js(`__H.freeze(true); __H.start(${day}); __H.time(${hour}); __H.at(${x}, ${z}, ${yaw}, ${pitch}${ymode === 'deck' ? ', null' : ''}); ${extra || ''}; __H.frames(40); __H.freeze(false);`);
    }
    await sleep(day ? 1500 : 4000);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG());
    const st = await js('JSON.stringify(__H.state())');
    console.log(`shot ${name}  ${st}`);
    if (name === 'report_box') {
      const r = await js(`(async()=>{const t=document.getElementById('reportText'); t.value='Railing floats above the step here'; t.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true})); await new Promise(r=>setTimeout(r,500)); return JSON.stringify({open: document.getElementById('reportBox').classList.contains('show'), commenting: !!__H.game.commenting});})()`);
      const idx = fs.readFileSync(path.join(OUT, 'logs', 'reports', 'index.md'), 'utf8').trim().split('\n').slice(-2).join(' || ');
      console.log(`  comment box after Enter ${r}\n  index.md: ${idx}`);
      if (!idx.includes('- comment: Railing floats')) errors.push('F8 comment was not saved');
    }
  }
  console.log(errors.length ? `ERRORS (${errors.length}):\n` + [...new Set(errors)].slice(0, 20).join('\n') : 'no console errors');
  await ipc.close();
  app.exit(errors.length ? 1 : 0);
});
