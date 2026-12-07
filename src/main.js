// Halcyon - entry point: boot, game loop, state machine, logging and F8 reports.
import * as THREE from 'three';
import { log, installCapture } from './core/log.js';
import { Input } from './core/input.js';
import { setAnisotropy, loadProgress } from './core/assets.js';
import { World } from './world/world.js';
import { Post } from './render/post.js';
import { shared } from './render/materials.js';
import { Audio, SOUND_LIST, MUSIC_LIST } from './audio/audio.js';
import { Player } from './game/player.js';
import { Entities } from './game/entities.js';
import { Story, NOTES, DAY_SET } from './game/story.js';
import { UI } from './ui/ui.js';
import { PLACES, WORLD, CREEK } from './world/map.js';
import { LODGE } from './world/structures.js';
import { clamp, damp, smooth } from './core/noise.js';

installCapture();

const QUALITY = {
  low:    { msaa: 0, ao: 0, grass: 1, shadowMap: 1024, cascades: 2, shadowFar: 260, lights: 4, particles: 1, floraDist: 420, lod: 0.7, aniso: 4 },
  medium: { msaa: 2, ao: 1, grass: 2, shadowMap: 2048, cascades: 3, shadowFar: 340, lights: 6, particles: 2, floraDist: 560, lod: 0.85, aniso: 8 },
  high:   { msaa: 4, ao: 1, grass: 3, shadowMap: 2048, cascades: 3, shadowFar: 320, lights: 8, particles: 2, floraDist: 720, lod: 1, aniso: 8 },
  ultra:  { msaa: 4, ao: 2, grass: 3, shadowMap: 4096, cascades: 4, shadowFar: 520, lights: 10, particles: 2, floraDist: 900, lod: 1.25, aniso: 16 },
};
const DEFAULTS = { quality: 'high', scale: 1, fov: 75, sens: 1, master: 0.8, music: 0.55, bob: true, fps: false };
const params = new URLSearchParams(location.search);
const TEST = params.has('test');

class Game {
  async boot() {
    this.ui = new UI(this);
    const saved = (await window.halcyon?.loadSettings?.().catch(() => null)) || JSON.parse(localStorage.getItem('halcyon.settings') || 'null');
    this.settings = { ...DEFAULTS, ...(saved || {}) };
    if (params.get('quality')) this.settings.quality = params.get('quality');
    const q = this.q = QUALITY[this.settings.quality] || QUALITY.high;
    setAnisotropy(q.aniso);

    // renderer
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
    r.setPixelRatio(Math.min(devicePixelRatio, 2) * this.settings.scale);
    r.setSize(innerWidth, innerHeight);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.NoToneMapping;
    r.outputColorSpace = THREE.SRGBColorSpace;
    document.getElementById('view').appendChild(r.domElement);
    const gl = r.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
    log.info('boot', 'renderer ready', { gpu: this.gpu, quality: this.settings.quality, size: [innerWidth, innerHeight], dpr: devicePixelRatio, settings: this.settings });

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(this.settings.fov, innerWidth / innerHeight, 0.1, 9500);
    this.scene.add(this.camera);
    this.input = new Input(r.domElement);
    this.audio = new Audio();
    this.audio.setVolumes(this.settings.master, this.settings.music);

    // load
    loadProgress.onChange = (p) => { this.assetFrac = p.total ? p.done / p.total : 0; };
    const progress = (f, text) => this.ui.loading(f, text);
    try {
      progress(0.02, 'Tuning the sounds');
      const audioLoad = this.audio.load([...SOUND_LIST, ...MUSIC_LIST]);
      this.world = await new World(r, this.scene, this.camera, q).build(progress);
      this.player = new Player(this.camera, this.world, this.audio);
      Object.assign(this.player.settings, { sens: this.settings.sens, bob: this.settings.bob, fov: this.settings.fov });
      this.entities = new Entities(this.world, this.audio);
      progress(0.95, 'Waking the attendants');
      this.scene.add(await this.entities.load());
      this.story = new Story(this);
      this.scene.add(this.story.build(this.world));
      progress(0.97, 'Tuning the sounds');
      await audioLoad;
      this.post = new Post(r, this.scene, this.camera, q);
      this.setupAmbience();
      progress(1, 'Ready');
    } catch (e) {
      log.error('boot', 'failed to build the world: ' + (e.stack || e));
      this.ui.loading(1, 'Something went wrong. See the log folder (F8 works on the menu).');
      throw e;
    }

    addEventListener('resize', () => this.resize());
    this.input.onLockChange = (locked) => { if (!locked && this.state === 'play' && !this.ui.lockExempt && !this.commenting) this.pause(); };
    this.ui.bindSettings(this.settings, (k) => this.applySetting(k));
    this.ui.fillCredits();
    this.hasSave = !!localStorage.getItem('halcyon.save');
    document.getElementById('btnContinue').hidden = !this.hasSave;

    // compile shaders up front so the first frames don't stutter
    this.story.startDay(1, { fromSave: true });
    this.applyEnv(0.016, true);
    this.ui.loading(1, 'Warming up');
    await this.warmUp();
    this.state = 'menu';
    this.menuT = 0;
    this.ui.show('menu');
    this.audio.playMusic('m_menu', { fade: 3 });
    addEventListener('pointerdown', () => this.audio.resume(), { once: false });
    addEventListener('keydown', (e) => this.onKey(e));
    r.domElement.addEventListener('click', () => { if (this.state === 'play' && this.ui.screen === null) this.input.lock(); });
    this.clock = { last: performance.now(), getDelta() { const n = performance.now(); const d = (n - this.last) / 1000; this.last = n; return d; } };
    this.t = 0; this.frames = 0; this.fpsT = 0; this.fps = 0; this.sampleT = 0;
    this.fear = 0; this.glitch = 0; this.hurt = 0;
    log.info('boot', 'ready', { bootMs: Math.round(performance.now()) });
    window.__H = this.testHooks();
    this.loop();
  }

  /**
   * Compile every shader and upload every texture before play: show everything (hidden LODs,
   * entities, night-only effects), render full frames from a few viewpoints including the
   * shadow and post passes, then restore. Without this the first seconds of play stutter.
   */
  async warmUp() {
    const t0 = performance.now();
    const r = this.renderer;
    const hidden = [];
    this.scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } if (o.isInstancedMesh && o.count === 0) { o.userData.wc = true; o.count = 1; } });
    const p0 = r.info.programs.length;
    // never let warm-up hang the game: every wait has a timeout
    const within = (p, ms, what) => Promise.race([p, new Promise((res) => setTimeout(() => { log.warn('boot', what + ' timed out'); res('timeout'); }, ms))]);
    try { await within(r.compileAsync(this.scene, this.camera), 6000, 'compileAsync'); } catch (e) { log.warn('boot', 'compileAsync failed: ' + e); }
    const views = [[0, 40, 20, 0], [30, 30, -255, 2.4], [-250, 20, -15, 1.7], [270, 25, -170, 0]];
    if (this.world.interiors) this.world.interiors.noCull = true;
    for (const [x, y, z, yaw] of views) {
      this.camera.position.set(x, y, z); this.camera.rotation.set(0, yaw, 0); this.camera.updateMatrixWorld();
      this.world.update(0.016, this.t || 0, { decay: 0, day: 1, night: 0, storm: 0, lampsOn: 1, flicker: 0 });
      this.scene.traverse((o) => { if (o.userData.wc && o.count === 0) o.count = 1; });
      this.post.render(0.016);
      await within(new Promise((res) => requestAnimationFrame(res)), 1000, 'warm-up frame');
    }
    for (const o of hidden) o.visible = false;
    if (this.world.interiors) this.world.interiors.noCull = false;
    this.scene.traverse((o) => { if (o.userData.wc) { delete o.userData.wc; o.count = 0; } });   // an empty instanced mesh left at count 1 draws a stray instance at the origin
    this.world.flora.dirty = true;
    log.info('boot', `warm-up ${Math.round(performance.now() - t0)} ms, ${r.info.programs.length - p0} programs, ${r.info.memory.textures} textures`);
  }

  // ── settings ──
  applySetting(k) {
    const s = this.settings;
    if (k === 'master' || k === 'music') this.audio.setVolumes(s.master, s.music);
    if (k === 'sens' || k === 'bob' || k === 'fov') Object.assign(this.player.settings, { sens: s.sens, bob: s.bob, fov: s.fov });
    if (k === 'scale') { this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * s.scale); this.resize(); }
    if (k === 'quality') this.ui.toast('Quality changes apply after a restart.');
    window.halcyon?.saveSettings?.(s);
    localStorage.setItem('halcyon.settings', JSON.stringify(s));
  }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.post.setSize(innerWidth, innerHeight);
    this.world.csm.updateFrustums();
  }

  // ── ambience ──
  setupAmbience() {
    const A = this.audio;
    for (const s of this.world.structs.sounds) A.emitter(s.name, s, { ref: s.ref, max: s.max, vol: s.vol ?? 1 });
    this.turbineEm = this.world.props.turbines.map((t) => A.emitter('amb_turbine', { x: t.x, y: t.y + 40, z: t.z }, { ref: 12, max: 140, vol: 0.6 }));
    this.trainEm = A.emitter('monorail', { x: 0, y: 30, z: 0 }, { ref: 15, max: 200, vol: 0.8 });
    for (let i = 1; i < CREEK.length - 2; i += 2) { const [x, z] = CREEK[i]; A.emitter('amb_stream', { x, y: this.world.terrain.height(x, z) + 1, z }, { ref: 5, max: 60, vol: 0.7 }); }
  }

  coastal(x, z) {
    let wet = 0;
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; if (this.world.terrain.height(x + Math.cos(a) * 70, z + Math.sin(a) * 70) < 0) wet++; }
    return wet / 8;
  }

  // ── flow ──
  onAction(act) {
    if (['new', 'continue', 'resume'].includes(act)) this.input.lock(); // inside the click: browsers require a user gesture
    if (act === 'new') { localStorage.removeItem('halcyon.save'); this.story.orbsTaken.clear(); this.story.notes.clear(); this.begin(1); }
    if (act === 'continue') this.continueGame();
    if (act === 'resume') this.resume();
    if (act === 'settings') { this.ui.prev.push(this.ui.screen); this.ui.show('settings'); }
    if (act === 'credits') { this.ui.prev.push(this.ui.screen); this.ui.show('credits'); }
    if (act === 'back') this.ui.show(this.ui.prev.pop() || 'menu');
    if (act === 'logs') window.halcyon?.openLogs?.();
    if (act === 'menu') this.toMenu();
    if (act === 'quit') { log.info('app', 'quit'); window.halcyon?.quit?.() ?? window.close(); }
  }

  async begin(day, saved = null) {
    this.audio.resume();
    await this.ui.fade(true, true, 0.8);
    this.state = 'play';
    this.story.startDay(day);
    if (saved && saved.pos) this.player.teleport(saved.pos[0], saved.pos[2], saved.yaw || 0, saved.pos[1]);
    else if (day === 1) this.player.teleport(4, 26, Math.PI, null);
    this.ui.show(null); this.ui.hud(true);
    this.input.lock();
    await this.ui.fade(false, true, 1.6);
    if (day === 1 && !saved) setTimeout(() => this.ui.toast('Welcome to Halcyon.'), 600);
  }

  continueGame() {
    const s = JSON.parse(localStorage.getItem('halcyon.save') || 'null');
    if (!s) return this.begin(1);
    this.story.restore(s);
    this.begin(s.day, s);
  }

  save() {
    const p = this.player.pos;
    localStorage.setItem('halcyon.save', JSON.stringify({ ...this.story.serialize(), pos: [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)], yaw: this.player.yaw, at: Date.now() }));
  }

  onDayStart(day, fromSave) {
    const set = DAY_SET[day - 1];
    this.world.setDay(day, set);
    this.entities.hunting = 0;
    this.entities.setup(day, 'day', this.player);
    if (!fromSave) {
      this.ui.toast(['A perfect morning.', 'Another perfect morning.', 'The same perfect morning.', 'Morning.', 'It is already afternoon.'][day - 1], day >= 4);
      this.player.battery = 1;
    }
    this.chooseMusic(true);
  }

  onPhase(phase, prev) {
    log.event('phase', { phase, day: this.story.day });
    if (phase === 'dusk') {
      this.ui.toast(this.story.day >= 3 ? 'The light is going.' : 'The sun is setting over Halcyon.', this.story.day >= 3);
      if (this.story.day >= 3) this.entities.setup(this.story.day, 'dusk', this.player);   // from day 3 the hunt starts at dusk
    }
    if (phase === 'night') {
      this.entities.setup(this.story.day, 'night', this.player);
      if (this.story.day >= 3) { this.audio.play('static_burst', { vol: 0.6 }); this.glitch = 0.6; }
      if (!this.player.flashOn && this.story.day >= 2) this.ui.toast('F  ·  flashlight', true, 3000);
    }
    if (phase === 'day' && prev !== 'day') this.entities.setup(this.story.day, 'day', this.player);
  }

  chooseMusic(force = false) {
    if (this.state === 'menu') return this.audio.playMusic('m_menu');
    if (this.state === 'end') return;
    const d = this.story.day, ph = this.story.phase;
    let m;
    if (this.chasing) m = 'm_chase';
    else if (ph === 'day') m = `m_day${d}`;
    else if (ph === 'dusk') m = null;
    else m = `m_night${Math.min(4, d)}`;
    if (force || m !== this.audio.music.name) this.audio.playMusic(m, { fade: this.chasing ? 1.5 : 5, vol: ph === 'night' ? 0.8 : 1 });
  }

  async sleep() {
    if (this.busy) return;
    this.busy = true;
    this.player.frozen = true;
    this.audio.playMusic(null, { fade: 2 });
    await this.ui.fade(true, true, 2.5);
    this.entities.setup(this.story.day, 'off', this.player);
    const next = this.story.day + 1;
    this.story.startDay(next);
    this.player.teleport(LODGE.x - 3.2, LODGE.z + 1.2, -Math.PI / 2, LODGE.y + 0.42);
    this.save();
    await new Promise((r) => setTimeout(r, 1200));
    this.player.frozen = false;
    await this.ui.fade(false, true, 2.5);
    this.busy = false;
  }

  async caught(by) {
    if (this.busy) return;
    this.busy = true;
    this.story.caughtCount++;
    log.event('caught', { by, day: this.story.day, pos: this.player.pos.toArray().map((v) => +v.toFixed(1)) });
    this.player.frozen = true;
    this.audio.play(by === 'creature' ? 'scream' : 'glitch', { vol: 1 });
    this.audio.play('impact', { vol: 0.8 });
    this.glitch = 1; this.hurt = 1;
    await new Promise((r) => setTimeout(r, 700));
    await this.ui.fade(true, false, 0.6);
    const d = LODGE;
    this.player.teleport(d.x + 12.5, d.z + 0.8, Math.PI / 2, null);
    this.entities.scatter(this.player);
    this.glitch = 0.4; this.hurt = 0;
    await new Promise((r) => setTimeout(r, 1500));
    this.player.frozen = false;
    await this.ui.fade(false, false, 1.5);
    this.ui.toast(['You wake on the lodge steps.', 'The lodge again.', 'It let you go. This time.'][Math.min(2, this.story.caughtCount - 1)], true);
    this.busy = false;
  }

  async ending() {
    this.state = 'end';
    log.event('ending', { caught: this.story.caughtCount, notes: this.story.notes.size });
    this.player.frozen = true;
    this.audio.playMusic(null, { fade: 1 });
    this.ui.hud(false);
    await this.ui.fade(true, true, 4);
    this.input.unlock();
    localStorage.removeItem('halcyon.save');
    this.audio.playMusic('m_end', { fade: 6 });
    this.ui.ending('Welcome to Halcyon', 'The Spire is lit.\nThe sky is blue again, the water clear, the turbines turning.\nSomewhere, a guest is waking to a perfect morning.\n\nEnjoy your stay.');
    this.ui.fade(false, true, 0.1);
  }

  pause() {
    if (this.state !== 'play') return;
    this.state = 'pause';
    this.ui.show('pause');
    this.audio.duckMusic(0.4);
  }

  resume() {
    this.state = 'play';
    this.ui.show(null);
    this.input.lock();
    this.audio.duckMusic(1);
  }

  toMenu() {
    this.state = 'menu';
    this.input.unlock();
    this.ui.hud(false);
    this.ui.show('menu');
    this.hasSave = !!localStorage.getItem('halcyon.save');
    document.getElementById('btnContinue').hidden = !this.hasSave;
    this.audio.playMusic('m_menu');
  }

  onKey(e) {
    if (this.commenting) return;   // the comment box handles its own keys
    if (e.code === 'F8') { e.preventDefault(); this.reportPending = true; return; }
    if (this.state === 'play') {
      if (e.code === 'Escape' && this.ui.screen === 'note') { this.closeOverlay(); return; }
      if (e.code === 'Tab') {
        if (this.ui.screen === 'journal') this.closeOverlay();
        else { this.ui.fillJournal(this.story, NOTES); this.ui.show('journal'); this.ui.lockExempt = true; this.input.unlock(); setTimeout(() => { this.ui.lockExempt = false; }, 200); }
        return;
      }
      if (e.code === 'KeyE' && this.ui.screen === 'note') { this.closeOverlay(); return; }
    } else if (this.state === 'pause' && e.code === 'Escape') this.resume();
  }

  closeOverlay() { this.ui.show(null); this.input.lock(); this.overlayClosedAt = performance.now(); }

  // ── F8: screenshot + state, written next to the session log ──
  async report() {
    const canvas = this.renderer.domElement;
    const png = canvas.toDataURL('image/png');
    const p = this.player.pos;
    const info = this.renderer.info;
    const state = {
      game: 'Halcyon', state: this.state, day: this.story.day, clock: this.story.clock(), phase: this.story.phase,
      zone: this.zoneName(), fps: this.fps, quality: this.settings.quality, gpu: this.gpu,
      player: { pos: [p.x, p.y, p.z].map((v) => +v.toFixed(2)), yaw: +this.player.yaw.toFixed(3), pitch: +this.player.pitch.toFixed(3), grounded: this.player.grounded, onStructure: this.player.onStructure, swimming: this.player.swimming, stamina: +this.player.stamina.toFixed(2), flashlight: this.player.flashOn, battery: +this.player.battery.toFixed(2), surface: this.player.surface() },
      objective: this.story.objective().text, orbsLeftToday: this.story.orbsLeft(), beaconDone: this.story.beaconDone,
      threats: { fear: +this.fear.toFixed(2), creature: this.entities.creature?.state, creaturePos: this.entities.creature?.obj.visible ? this.entities.creature.obj.position.toArray().map((v) => +v.toFixed(1)) : null, attendants: this.entities.mannequins.filter((m) => m.mode !== 'off').map((m) => m.mode) },
      render: { calls: info.render.calls, triangles: info.render.triangles, geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length, size: [innerWidth, innerHeight], pixelRatio: this.renderer.getPixelRatio() },
      settings: this.settings,
      recentErrors: log.errors(), recentLog: log.recent(),
    };
    let res = null;
    try {
      res = await window.halcyon?.report?.(png, state);
      log.info('report', 'F8 report', { id: res?.id });
    } catch (e) { log.error('report', 'F8 failed: ' + e); }
    this.ui.flash(0.35);
    this.audio.play('click', { bus: 'ui', vol: 0.6 });
    if (res && !this.noReportComment) this.askReportComment(res.id);
    else this.ui.toast(res ? `Report saved · ${res.id}` : 'Report captured (no file access in browser)');
  }

  /** After F8: a small text box for "what's wrong here". The game is frozen while it is open. */
  askReportComment(id) {
    const box = document.getElementById('reportBox');
    const ta = document.getElementById('reportText');
    document.getElementById('reportId').textContent = id;
    this.commenting = true;
    const relock = this.state === 'play' && this.input.locked;
    this.input.unlock();
    ta.value = '';
    box.classList.add('show');
    setTimeout(() => ta.focus(), 0);
    const done = async (save) => {
      ta.removeEventListener('keydown', onKey);
      box.classList.remove('show');
      ta.blur();
      const text = ta.value.trim();
      if (save && text) {
        try { await window.halcyon?.reportComment?.(id, text); log.info('report', 'F8 comment', { id, text }); this.ui.toast(`Report saved with comment · ${id}`); }
        catch (e) { log.error('report', 'F8 comment failed: ' + e); }
      } else this.ui.toast(`Report saved · ${id}`);
      if (relock && this.state === 'play' && this.ui.screen === null) this.input.lock();   // keydown counts as a user gesture
      setTimeout(() => { this.commenting = false; }, 100);   // let the pointer-lock change settle first
    };
    const onKey = (e) => {
      e.stopPropagation();
      if (e.code === 'Escape') { e.preventDefault(); done(false); }
      else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(true); }
    };
    ta.addEventListener('keydown', onKey);
  }

  zoneName() {
    const p = this.player.pos;
    let best = 'Halcyon', bd = 1e9;
    for (const pl of Object.values(PLACES)) { const d = Math.hypot(pl.x - p.x, pl.z - p.z); if (d < bd) { bd = d; best = pl.name; } }
    return bd < 160 ? best : 'Halcyon';
  }

  // ── per-frame ──
  applyEnv(dt, force = false) {
    const st = this.story;
    const set = st.set;
    const env = this.world.applyTime(st.hour, set, dt, this.t, { stormBoost: 1 });
    this.env = env;
    const u = this.post?.u;
    if (u) {
      u.uTime.value = this.t;
      u.uDecay.value = set.decay;
      u.uNight.value = env.night;
      const clear = Math.max(0, 1 - set.decay * 1.6) * (1 - env.night);   // how "perfect" the moment is
      u.uDream.value = clear * 0.4;
      u.uExposure.value = (0.88 + clear * 0.04 + env.night * 0.62) * (1 - set.decay * 0.1);   // night: a little lift, not daylight
      u.uSat.value = 1.12 + clear * 0.12 - set.decay * 0.25;
      u.uVibrance.value = 0.4 * clear;
      u.uContrast.value = 1.05 + set.decay * 0.08;
      u.uWarm.value = env.golden * 0.6 + clear * 0.22;
      u.uVignette.value = 0.06 + env.night * 0.3 + set.decay * 0.25;
      u.uGrain.value = set.decay * 0.02;   // no film grain on the calm nights (it read as hard noise)
      u.uCA.value = 0.0008 + set.decay * 0.0015;
      // sun on screen for the starburst / lens flare
      const sp = this._sunP || (this._sunP = new THREE.Vector3());
      sp.copy(env.sun).multiplyScalar(1000).add(this.camera.position).project(this.camera);
      const inView = sp.z < 1 ? smooth(1.25, 1.0, Math.max(Math.abs(sp.x), Math.abs(sp.y))) : 0;
      u.uSunUV.value.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5);
      u.uSunOn.value = inView * smooth(0.0, 0.12, env.sun.y) * (1 - env.storm) * Math.max(0, 1 - set.decay * 1.2) * (1 - set.cover * 0.5);
      u.uFear.value = this.fear;
      u.uGlitch.value = Math.max(this.glitch, set.decay > 0.5 ? (Math.sin(this.t * 0.37) > 0.995 ? 0.4 : 0) : 0);
      u.uHurt.value = this.hurt;
      u.uUnderwater.value = this.camera.position.y < WORLD.sea ? 1 : 0;
    }
    if (force) this.world.sky.updateEnv(this.renderer, this.scene, true, this.t);
  }

  ambience(dt) {
    const A = this.audio, st = this.story, set = st.set, env = this.env, p = this.player.pos;
    const night = env.night, decay = set.decay;
    const coast = this.coastal(p.x, p.z);
    const height = clamp((p.y - 10) / 60, 0, 1);
    A.setLoop('amb_birds', (1 - night) * Math.max(0, 1 - decay * 1.4) * (1 - coast * 0.5) * 0.7);
    A.setLoop('amb_wind', 0.18 + height * 0.5 + env.storm * 0.4 + decay * 0.2);
    A.setLoop('amb_ocean', coast * 0.9);
    A.setLoop('amb_crickets', night * Math.max(0, 1 - decay * 1.6) * (1 - coast * 0.5) * 0.6);
    A.setLoop('amb_drone', night * smooth(0.2, 0.6, decay) * 0.6 + this.fear * 0.25);
    A.setLoop('amb_terror', night * (st.day >= 4 ? 0.5 : 0) + (this.chasing ? 0.3 : 0));
    A.setLoop('amb_tonalwind', smooth(0.25, 0.9, decay) * 0.45);
    A.setLoop('amb_hum', smooth(0.45, 0.9, decay) * 0.3);
    A.setLoop('amb_rain', env.storm * 0.85);
    A.setLoop('whispers', smooth(0.5, 1, this.fear) * smooth(0.3, 0.8, decay) * 0.5);
    this.world.props.turbines.forEach((t, i) => { if (this.turbineEm[i]) this.turbineEm[i].mul = clamp(Math.abs(t.cur ?? 1), 0, 1); });
    const tr = this.world.props.train;
    if (tr && tr.pos && this.trainEm) { A.moveEmitter(this.trainEm, tr.pos.x, tr.pos.y, tr.pos.z); this.trainEm.mul = clamp(tr.speed / 14, 0, 1); }
    A.musicDecay(decay, this.t);
    A.updateListener(this.camera);
    // lightning on stormy days
    if (env.storm > 0.5) {
      this.thunderT = (this.thunderT ?? 8) - dt;
      if (this.thunderT < 0) { this.thunderT = 12 + Math.random() * 20; this.ui.flash(0.15 + Math.random() * 0.2); A.play('thunder', { vol: 0.8, delay: 0.6 + Math.random() * 2.5, rate: 0.85 + Math.random() * 0.2 }); }
    }
  }

  menuCamera(dt) {
    this.menuT += dt;
    const a = this.menuT * 0.03 + 0.6;
    const c = this.camera;
    c.position.set(Math.cos(a) * 95, 48 + Math.sin(this.menuT * 0.1) * 4, Math.sin(a) * 95 - 20);
    c.lookAt(10, 16, -40);
  }

  loop() {
    requestAnimationFrame(() => this.loop());
    if (this.frozenForTest) return;
    const rdt = Math.min(this.clock.getDelta(), 0.1);
    this.frame(rdt);
  }

  frame(rdt) {
    const dt = this.state === 'pause' || this.commenting ? 0 : rdt;
    this.t += dt;
    shared.uTime.value = this.t;
    const st = this.story;
    if (this.state === 'menu') {
      st.hour = 9.3;
      this.menuCamera(rdt);
    } else if ((this.state === 'play' && !this.commenting) || this.state === 'end') {   // frozen while the F8 comment box is open
      if (this.state === 'play' && this.input.locked && this.ui.screen === null) {
        const m = this.input.consumeMouse();
        this.player.look(m.x, m.y);
      } else this.input.consumeMouse();
      const blocked = this.ui.screen !== null;
      this.player.frozen = this.player.frozen && (this.busy || this.state === 'end');
      if (blocked && !this.busy) this.input.enabled = false; else this.input.enabled = true;
      this.player.update(dt, this.input, this.t);
      st.update(dt, this.t);
      shared.uPlayer.value.copy(this.player.pos);
      // the world holds still while a note or the journal is open: nothing can reach you while you read
      const threat = this.entities.update(blocked ? 0 : dt, this.t, this.player, this.camera, { night: this.env?.night ?? 0, glitch: (g) => { this.glitch = Math.max(this.glitch, g); } });
      this.fear = damp(this.fear, threat.fear, threat.fear > this.fear ? 4 : 0.5, dt);
      this.player.fear = this.fear;
      if (threat.caught && this.state === 'play') this.caught(threat.caught);
      if (threat.chasing !== this.chasing) { this.chasing = threat.chasing; this.chooseMusic(); }
      if (!this.chasing) this.chooseMusic();
      this.glitch = damp(this.glitch, 0, 1.5, dt);
      this.hurt = damp(this.hurt, 0, 1, dt);
      // hud
      const obj = st.objective();
      this.ui.setClock(st.day, st.clock());
      this.ui.setObjective(obj);
      const prompt = this.ui.screen === null ? st.interaction() : null;
      this.ui.setPrompt(prompt);
      if (prompt?.act && this.input.pressed('KeyE') && !this.busy && performance.now() - (this.overlayClosedAt || 0) > 250) prompt.act();
      this.ui.setStamina(this.player.stamina, this.player.exhausted);
      this.ui.setBattery(this.player.battery, this.player.flashOn || this.env?.night > 0.5);
      if (obj.target) {
        const d = obj.target.distanceTo(this.player.pos);
        this.ui.setMarker(this.camera, obj.target, d > 8 ? `${Math.round(d)} m` : '', st.day >= 4 && this.env.night > 0.5 ? (Math.sin(this.t * 13) > 0.6 ? 0.2 : 0.8) : 1);
      } else this.ui.setMarker(this.camera, null);
      if (this.input.pressed('Escape')) this.pause();
      this.ambience(dt);
    }
    this.applyEnv(dt);
    this.world.update(dt, this.t, { decay: st.set.decay, day: st.day, night: this.env.night, storm: this.env.storm, lampsOn: smooth(0.25, 0.6, this.env.night) * (this.state === 'menu' ? 0 : 1), flicker: st.phase === 'day' ? 0 : st.set.flicker,
      onPop: (b, touched) => this.audio.play(Math.random() < 0.5 ? 'pop1' : 'pop2', { pos: b, ref: 2, max: 14, vol: touched ? 0.85 : 0.4, rate: (touched ? 1.0 : 1.2) + Math.random() * 0.5 - b.r * 0.3 }) });
    if (this.state === 'menu') this.audio.updateListener(this.camera);
    this.post.render(rdt);
    if (this.reportPending) { this.reportPending = false; this.report(); }
    this.input.endFrame();

    // fps + periodic perf sample in the log
    this.frames++; this.fpsT += rdt;
    if (this.fpsT >= 1) { this.fps = Math.round(this.frames / this.fpsT); this.frames = 0; this.fpsT = 0; this.ui.setFps(this.settings.fps ? `${this.fps} fps · ${this.renderer.info.render.calls} calls · ${(this.renderer.info.render.triangles / 1e6).toFixed(1)}M tris` : ''); }
    this.sampleT += rdt;
    if (this.sampleT > 30 && this.state === 'play') {
      this.sampleT = 0;
      log.info('sample', 'perf', { fps: this.fps, day: st.day, clock: st.clock(), pos: this.player.pos.toArray().map((v) => Math.round(v)), calls: this.renderer.info.render.calls, tris: this.renderer.info.render.triangles });
      if (this.fps && this.fps < 30) log.warn('perf', 'low fps', { fps: this.fps, zone: this.zoneName() });
    }
  }

  // ── hooks for the smoke test / screenshots ──
  testHooks() {
    const g = this;
    return {
      game: g,
      start(day = 1) { g.state = 'play'; g.ui.show(null); g.ui.hud(true); g.story.startDay(day); return true; },
      at(x, z, yaw = 0, pitch = 0, y = null) { g.player.teleport(x, z, yaw, y); g.player.pitch = pitch; g.player.update(0.016, g.input, g.t); return g.player.pos.toArray(); },
      time(h) { g.story.hour = h; g.story.timeLapse = null; g.story.update(0, g.t); g.applyEnv(0.016, true); return g.story.phase; },
      day(d) { g.story.startDay(d); return d; },
      frames(n = 30) { for (let i = 0; i < n; i++) g.frame(1 / 30); return g.fps; },
      freeze(v) { g.frozenForTest = v; },
      state() { return { day: g.story.day, clock: g.story.clock(), pos: g.player.pos.toArray(), errors: log.errors().length, calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles }; },
      report() { g.noReportComment = true; g.reportPending = true; },
      diag() {
        const bad = [];
        g.scene.traverse((o) => {
          if (!o.material) return;
          for (const m of [].concat(o.material)) {
            const pr = g.renderer.properties.get(m);
            if (pr.uniforms && !m.isShaderMaterial && !pr.uniforms.opacity) bad.push({ obj: o.name || o.type, parent: o.parent?.name, mat: m.name, type: m.type, keys: Object.keys(pr.uniforms).slice(0, 12) });
          }
        });
        return bad.slice(0, 10);
      },
    };
  }
}

new Game().boot().catch((e) => { log.error('boot', String(e && e.stack || e)); console.error(e); });
