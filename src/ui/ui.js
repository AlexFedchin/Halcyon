// UI: screens (loader, menu, pause, settings, credits, journal, note, ending) and the minimal HUD.
import * as THREE from 'three';
import { liquidGlass } from './glass.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor(game) {
    this.g = game;
    this.screen = 'loader';
    this.prev = [];
    document.querySelectorAll('#ui button[data-act]').forEach((b) => b.addEventListener('click', () => {
      this.g.audio?.play('click', { bus: 'ui', vol: 0.5 });
      this.g.onAction(b.dataset.act);
    }));
    document.querySelectorAll('#ui button').forEach((b) => b.addEventListener('mouseenter', () => this.g.audio?.play('pop1', { bus: 'ui', vol: 0.15, rate: 1.4 })));
    liquidGlass('.menu-card, .report-card');
    this.marker = $('marker');
    this.markerLabel = this.marker.querySelector('span');
    this._v = new THREE.Vector3();
  }

  show(id) {
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('show', s.id === id);
    this.screen = id;
  }

  hud(on) { $('hud').classList.toggle('show', on); }
  loading(frac, text) { $('loadBar').style.width = `${Math.round(frac * 100)}%`; if (text) $('loadText').textContent = text; }

  toast(text, dark = false, ms = 3800) {
    const el = document.createElement('div');
    el.className = 'toast' + (dark ? ' dark' : '');
    el.textContent = text;
    $('toasts').appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 600); }, ms);
  }

  flash(a = 0.6) {
    const f = $('flash');
    f.style.transition = 'none'; f.style.opacity = a;
    requestAnimationFrame(() => { f.style.transition = 'opacity .8s ease-out'; f.style.opacity = 0; });
  }

  fade(on, white = false, secs = 1.2) {
    const f = $('fade');
    f.classList.toggle('white', white);
    f.style.transition = `opacity ${secs}s ease`;
    f.style.opacity = on ? 1 : 0;
    return new Promise((r) => setTimeout(r, secs * 1000));
  }

  setClock(day, clock) { $('dayLabel').textContent = `Day ${day}`; $('timeLabel').textContent = clock; }
  setObjective(o) { $('objText').textContent = o.text || ''; $('objSub').textContent = o.sub || ''; }

  setPrompt(p) {
    const el = $('prompt');
    if (!p) { el.classList.remove('show'); $('crosshair').classList.remove('active'); return; }
    el.innerHTML = p.act ? `<kbd>E</kbd>${p.text}` : p.text;
    el.classList.add('show');
    $('crosshair').classList.toggle('active', !!p.act);
  }

  setStamina(v, exhausted) {
    const el = $('stamina');
    el.classList.toggle('show', v < 0.98);
    el.classList.toggle('low', exhausted);
    $('staminaArc').style.strokeDashoffset = String(106.8 * (1 - v));
  }

  setBattery(v, show) { $('battery').classList.toggle('show', show); $('batteryFill').style.width = `${v * 100}%`; }
  setFps(text) { $('fps').textContent = text; }
  setVignette(a) { $('vignette').style.opacity = a; }

  /** Place the objective marker on screen (clamped to the edges when off-screen). */
  setMarker(cam, target, label, alpha = 1) {
    const m = this.marker;
    if (!target) { m.classList.remove('show'); return; }
    const v = this._v.copy(target);
    v.project(cam);
    const behind = v.z > 1;
    let x = v.x, y = v.y;
    if (behind) { x = -x; y = -y; }
    const off = behind || Math.abs(x) > 0.92 || Math.abs(y) > 0.86;
    if (off) { const k = 0.92 / Math.max(Math.abs(x) / 0.92 * 0.92, Math.abs(y) / 0.86 * 0.92, 1e-3); x *= Math.min(1, k); y *= Math.min(1, k); if (behind) y = -0.86; }
    const W = innerWidth, H = innerHeight;
    m.style.transform = `translate(${(x * 0.5 + 0.5) * W - 20}px, ${(-y * 0.5 + 0.5) * H - 10}px)`;
    this.markerLabel.textContent = label;
    m.style.opacity = String(alpha * 0.9);
    m.classList.add('show');
  }

  showNote(title, text, corrupt) {
    $('noteTitle').textContent = title;
    $('noteText').textContent = text;
    document.querySelector('#note .paper').classList.toggle('corrupt', !!corrupt);
    this.show('note');
  }

  fillJournal(story, notes) {
    const el = $('journalBody');
    const found = notes.filter((n, i) => story.notes.has(i));
    el.innerHTML = `<h4>Day ${story.day} · ${story.clock()}</h4><p>${story.orbsTaken.size} light orbs gathered in total. ${found.length} of ${notes.length} notes found.</p>` +
      (found.length ? found.map((n) => `<div class="entry"><b>${n.title}</b>${n.text.replace(/\n/g, '<br>')}</div>`).join('') : '<p class="hint">Notes you find on the island will be kept here.</p>');
  }

  async fillCredits() {
    const el = $('creditsBody');
    let html = '<p>Halcyon. Made with three.js, Electron and three-mesh-bvh.</p>';
    for (const f of ['CREDITS-models.md', 'CREDITS-audio.md', 'CREDITS-textures.md']) {
      try {
        const t = await (await fetch(f)).text();
        html += t.split('\n').map((l) => {
          if (l.startsWith('## ')) return `<h4>${esc(l.slice(3))}</h4>`;
          if (l.startsWith('# ')) return `<h4>${esc(l.slice(2))}</h4>`;
          if (l.startsWith('- ')) return `<div>${esc(l.slice(2)).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[(.+?)\]\((.+?)\)/g, '$1')}</div>`;
          return l.trim() ? `<p>${esc(l)}</p>` : '';
        }).join('');
      } catch { /* missing file */ }
    }
    el.innerHTML = html;
  }

  bindSettings(s, onChange) {
    const bind = (id, key, fmt = (v) => v) => {
      const el = $(id);
      const out = el.parentElement.querySelector('output');
      if (el.type === 'checkbox') el.checked = !!s[key]; else el.value = s[key];
      const upd = () => { s[key] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value; if (out) out.textContent = fmt(s[key]); onChange(key); };
      el.addEventListener('input', upd);
      if (out) out.textContent = fmt(s[key]);
    };
    bind('setQuality', 'quality');
    bind('setScale', 'scale', (v) => `${Math.round(v * 100)}%`);
    bind('setFov', 'fov', (v) => `${v}°`);
    bind('setSens', 'sens', (v) => v.toFixed(2));
    bind('setVol', 'master', (v) => `${Math.round(v * 100)}`);
    bind('setMusic', 'music', (v) => `${Math.round(v * 100)}`);
    bind('setBob', 'bob');
    bind('setFps', 'fps');
  }

  ending(title, text) { $('endTitle').textContent = title; $('endText').textContent = text; this.show('ending'); }
}

function esc(s) { return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
