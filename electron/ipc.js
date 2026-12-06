// IPC between the game page and the main process: session log, F8 reports, settings.
// Shared by the app (electron/main.js) and the smoke test (tools/smoke.js).
//
// Logs live in one predictable place:
//   development:      <repo>/logs/
//   portable .exe:    <folder of the .exe>/HalcyonLogs/
//   anything else:    <userData>/logs/
// session-<stamp>.log   one JSON record per line (boot, settings, warnings, errors, events)
// reports/<stamp>.png   F8 screenshot
// reports/<stamp>.json  F8 game state at that moment
// reports/index.md      one line per report, newest last (easy to skim), plus the F8 comment if one was typed
const path = require('path');
const fs = require('fs');

function logRoot(app) {
  if (process.env.HALCYON_LOG_DIR) return process.env.HALCYON_LOG_DIR;
  if (process.env.PORTABLE_EXECUTABLE_DIR) return path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'HalcyonLogs');
  if (!app.isPackaged) return path.join(__dirname, '..', 'logs');
  return path.join(app.getPath('userData'), 'logs');
}

function registerIpc({ ipcMain, app, shell, getWindow }) {
  const root = logRoot(app);
  const reports = path.join(root, 'reports');
  fs.mkdirSync(reports, { recursive: true });
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const sessionFile = path.join(root, `session-${stamp()}.log`);
  const stream = fs.createWriteStream(sessionFile, { flags: 'a' });

  const log = (rec) => {
    try {
      const line = JSON.stringify({ at: new Date().toISOString(), ...rec });
      stream.write(line.slice(0, 200000) + '\n');
    } catch { /* logging must never break the game */ }
  };
  log({ level: 'info', type: 'process', msg: 'main process started', version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, platform: process.platform, packaged: app.isPackaged });

  // keep the folder tidy: at most 30 session logs
  try {
    const old = fs.readdirSync(root).filter((f) => f.startsWith('session-')).sort();
    for (const f of old.slice(0, Math.max(0, old.length - 30))) fs.rmSync(path.join(root, f), { force: true });
  } catch { /* ignore */ }

  ipcMain.on('app:quit', () => app.quit());
  ipcMain.on('app:fullscreen', (_e, v) => {
    const w = getWindow();
    if (w) w.setFullScreen(typeof v === 'boolean' ? v : !w.isFullScreen());
  });
  ipcMain.on('log:write', (_e, rec) => { if (rec && typeof rec === 'object') log(rec); });
  ipcMain.handle('log:dir', () => root);
  ipcMain.on('log:open', () => { if (shell) shell.openPath(root); });

  ipcMain.handle('log:report', async (_e, dataUrl, state) => {
    const id = stamp();
    const png = path.join(reports, id + '.png');
    const json = path.join(reports, id + '.json');
    if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/png;base64,')) {
      await fs.promises.writeFile(png, Buffer.from(dataUrl.slice(22), 'base64'));
    }
    await fs.promises.writeFile(json, JSON.stringify({ id, session: path.basename(sessionFile), ...state }, null, 2));
    const s = state || {};
    const summary = `- ${id} | day ${s.day ?? '?'} ${s.clock ?? ''} | pos ${(s.player && s.player.pos || []).join(', ')} | ${s.fps ?? '?'} fps | ${s.zone ?? ''} | errors ${(s.recentErrors || []).length} | ${png}`;
    await fs.promises.appendFile(path.join(reports, 'index.md'), summary + '\n');
    log({ level: 'info', type: 'report', id, png, json });
    return { png, json, id };
  });

  ipcMain.handle('log:reportComment', async (_e, id, text) => {
    if (typeof id !== 'string' || !/^[\w-]+$/.test(id) || typeof text !== 'string') return false;
    const comment = text.slice(0, 2000);
    const json = path.join(reports, id + '.json');
    try {
      const { comment: _old, ...data } = JSON.parse(await fs.promises.readFile(json, 'utf8'));
      await fs.promises.writeFile(json, JSON.stringify({ id: data.id, comment, ...data }, null, 2));
    } catch { return false; }
    await fs.promises.appendFile(path.join(reports, 'index.md'), `  - comment: ${comment.replace(/\s*\n\s*/g, ' / ')}\n`);
    log({ level: 'info', type: 'report-comment', id, comment });
    return true;
  });

  const settingsFile = path.join(app.getPath('userData'), 'settings.json');
  ipcMain.handle('settings:load', () => { try { return JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch { return null; } });
  ipcMain.on('settings:save', (_e, s) => { try { fs.mkdirSync(path.dirname(settingsFile), { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(s, null, 1)); } catch { /* ignore */ } });

  return {
    root, sessionFile, log,
    close: () => new Promise((r) => stream.end(r)),
  };
}

module.exports = { registerIpc };
