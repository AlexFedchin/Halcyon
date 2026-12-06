const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('halcyon', {
  isElectron: true,
  quit: () => ipcRenderer.send('app:quit'),
  setFullscreen: (v) => ipcRenderer.send('app:fullscreen', v),
  /** One structured log record (object) appended to the session log file. */
  log: (rec) => ipcRenderer.send('log:write', rec),
  /** F8 report: PNG data URL + JSON state -> saved next to the logs; resolves to the saved paths. */
  report: (pngDataUrl, state) => ipcRenderer.invoke('log:report', pngDataUrl, state),
  /** Attach a typed comment to an F8 report (JSON + index.md). */
  reportComment: (id, text) => ipcRenderer.invoke('log:reportComment', id, text),
  logDir: () => ipcRenderer.invoke('log:dir'),
  openLogs: () => ipcRenderer.send('log:open'),
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (s) => ipcRenderer.send('settings:save', s),
});
