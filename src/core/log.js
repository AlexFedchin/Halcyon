// Structured logging. Every record goes to the session log file (via the Electron main process,
// see electron/ipc.js) and to a ring buffer that F8 reports include. Console errors, uncaught
// exceptions and rejected promises are captured automatically.
const recent = [];
const errors = [];
const t0 = performance.now();
const sink = () => (typeof window !== 'undefined' && window.halcyon && window.halcyon.log) || null;

function push(level, type, msg, data) {
  const rec = { level, type, t: +((performance.now() - t0) / 1000).toFixed(2), msg: String(msg).slice(0, 4000), ...(data || {}) };
  recent.push(rec);
  if (recent.length > 300) recent.shift();
  if (level === 'error' || level === 'fatal') {
    errors.push(rec);
    if (errors.length > 50) errors.shift();
  }
  try { sink()?.(rec); } catch { /* never let logging break the game */ }
  return rec;
}

export const log = {
  info: (type, msg, data) => push('info', type, msg, data),
  warn: (type, msg, data) => push('warn', type, msg, data),
  error: (type, msg, data) => push('error', type, msg, data),
  event: (msg, data) => push('info', 'event', msg, data),
  recent: () => recent.slice(-80),
  errors: () => errors.slice(),
};

let installed = false;
export function installCapture() {
  if (installed) return;
  installed = true;
  const origErr = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  console.error = (...a) => { push('error', 'console', a.map(fmt).join(' ')); origErr(...a); };
  console.warn = (...a) => {
    const m = a.map(fmt).join(' ');
    // three.js repeats some harmless warnings every frame; keep the log readable
    if (!seenWarn.has(m)) { seenWarn.add(m); push('warn', 'console', m); }
    origWarn(...a);
  };
  window.addEventListener('error', (e) => push('error', 'uncaught', e.message, { src: `${e.filename}:${e.lineno}:${e.colno}`, stack: e.error && e.error.stack }));
  window.addEventListener('unhandledrejection', (e) => push('error', 'rejection', (e.reason && (e.reason.stack || e.reason.message)) || String(e.reason)));
}
const seenWarn = new Set();
function fmt(v) {
  if (v instanceof Error) return v.stack || v.message;
  if (typeof v === 'object') { try { return JSON.stringify(v).slice(0, 800); } catch { return String(v); } }
  return String(v);
}
