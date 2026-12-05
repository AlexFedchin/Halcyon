// Web Audio engine: buses, HRTF positional emitters, a weighted ambience mixer, a crossfading
// music player (which detunes, warbles and muffles as Halcyon decays), footsteps and breathing.
import * as THREE from 'three';
import { log } from '../core/log.js';

const STEPS = 8;

export class Audio {
  constructor() {
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const c = this.ctx;
    this.master = c.createGain();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.25;
    this.master.connect(comp).connect(c.destination);
    this.bus = {};
    for (const b of ['music', 'sfx', 'amb', 'ui', 'body']) { this.bus[b] = c.createGain(); this.bus[b].connect(this.master); }
    // music runs through a low-pass + warble so decay can muffle and bend it
    this.musicLP = c.createBiquadFilter(); this.musicLP.type = 'lowpass'; this.musicLP.frequency.value = 20000;
    this.musicLP.connect(this.bus.music);
    this.buffers = new Map();
    this.loops = new Map();
    this.emitters = [];
    this.music = { cur: null, name: null };
    this.settings = { master: 0.8, music: 0.6 };
    this.unlocked = false;
    this.stepI = 0;
  }

  setVolumes(master, music) {
    this.settings.master = master; this.settings.music = music;
    this.master.gain.setTargetAtTime(master, this.ctx.currentTime, 0.05);
    this.bus.music.gain.setTargetAtTime(music, this.ctx.currentTime, 0.05);
  }

  resume() { if (this.ctx.state !== 'running') this.ctx.resume(); this.unlocked = true; }

  async load(names) {
    await Promise.all(names.map(async (n) => {
      if (this.buffers.has(n)) return;
      try {
        const r = await fetch(`audio/${n}.ogg`);
        if (!r.ok) throw new Error(r.status);
        this.buffers.set(n, await this.ctx.decodeAudioData(await r.arrayBuffer()));
      } catch (e) { log.warn('audio', 'missing sound ' + n, { err: String(e) }); }
    }));
  }

  /** One-shot. o: { bus, vol, rate, pos:{x,y,z}, ref, max, delay } */
  play(name, o = {}) {
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = o.rate || 1;
    const g = c.createGain();
    g.gain.value = o.vol ?? 1;
    let node = src.connect(g);
    if (o.pos) {
      const p = this.panner(o.pos, o.ref ?? 4, o.max ?? 80);
      node = node.connect(p);
    }
    node.connect(this.bus[o.bus || 'sfx']);
    src.start(c.currentTime + (o.delay || 0));
    return { src, g };
  }

  panner(pos, ref, max) {
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF'; p.distanceModel = 'inverse';
    p.refDistance = ref; p.maxDistance = max; p.rolloffFactor = 1.2;
    p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
    return p;
  }

  /** A named looping layer (non-positional) whose gain is driven every frame by setLoop(). */
  loop(name, bus = 'amb') {
    if (this.loops.has(name)) return this.loops.get(name);
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf; src.loop = true;
    const g = c.createGain(); g.gain.value = 0;
    src.connect(g).connect(this.bus[bus]);
    src.start(c.currentTime, Math.random() * buf.duration);
    const L = { src, g, target: 0 };
    this.loops.set(name, L);
    return L;
  }

  setLoop(name, vol, rate = null, bus = 'amb') {
    let L = this.loops.get(name);
    if (!L) { if (vol < 0.002) return; L = this.loop(name, bus); if (!L) return; }
    if (Math.abs(L.target - vol) > 0.002) { L.target = vol; L.g.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.4); }
    if (rate !== null) L.src.playbackRate.setTargetAtTime(rate, this.ctx.currentTime, 0.3);
  }

  /** A positional looping emitter (fountain, waterfall, turbine...). */
  emitter(name, pos, { ref = 6, max = 120, vol = 1 } = {}) {
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf; src.loop = true;
    const g = c.createGain(); g.gain.value = 0;
    const p = this.panner(pos, ref, max);
    src.connect(g).connect(p).connect(this.bus.amb);
    src.start(c.currentTime, Math.random() * buf.duration);
    const e = { name, src, g, p, pos: { ...pos }, max, vol, active: true, mul: 1 };
    this.emitters.push(e);
    return e;
  }

  moveEmitter(e, x, y, z) {
    if (!e) return;
    e.pos.x = x; e.pos.y = y; e.pos.z = z;
    const t = this.ctx.currentTime;
    e.p.positionX.setTargetAtTime(x, t, 0.05); e.p.positionY.setTargetAtTime(y, t, 0.05); e.p.positionZ.setTargetAtTime(z, t, 0.05);
  }

  updateListener(cam) {
    const L = this.ctx.listener, t = this.ctx.currentTime;
    const f = cam.getWorldDirection(_v);
    if (L.positionX) {
      L.positionX.setTargetAtTime(cam.position.x, t, 0.02); L.positionY.setTargetAtTime(cam.position.y, t, 0.02); L.positionZ.setTargetAtTime(cam.position.z, t, 0.02);
      L.forwardX.setTargetAtTime(f.x, t, 0.02); L.forwardY.setTargetAtTime(f.y, t, 0.02); L.forwardZ.setTargetAtTime(f.z, t, 0.02);
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    }
    // emitters far away are muted (saves the HRTF cost)
    for (const e of this.emitters) {
      const d = Math.hypot(e.pos.x - cam.position.x, e.pos.y - cam.position.y, e.pos.z - cam.position.z);
      const want = d < e.max ? e.vol * e.mul : 0;
      if (Math.abs((e.cur ?? -1) - want) > 0.01) { e.g.gain.setTargetAtTime(want, t, 0.5); e.cur = want; }
    }
  }

  // ── music ──
  playMusic(name, { fade = 4, vol = 1 } = {}) {
    if (this.music.name === name) return;
    const c = this.ctx, t = c.currentTime;
    if (this.music.cur) {
      const old = this.music.cur;
      old.g.gain.cancelScheduledValues(t);
      old.g.gain.setValueAtTime(old.g.gain.value, t);
      old.g.gain.linearRampToValueAtTime(0, t + fade);
      setTimeout(() => { try { old.src.stop(); } catch { /* already stopped */ } }, fade * 1000 + 200);
    }
    this.music.name = name;
    this.music.cur = null;
    if (!name) return;
    const buf = this.buffers.get(name);
    if (!buf) return;
    const src = c.createBufferSource();
    src.buffer = buf; src.loop = true;
    const g = c.createGain(); g.gain.value = 0;
    src.connect(g).connect(this.musicLP);
    src.start(t);
    g.gain.linearRampToValueAtTime(vol, t + fade);
    this.music.cur = { src, g, vol };
    log.info('audio', 'music ' + name);
  }

  /** Decay bends the music: slower, flatter, wobbling, muffled. */
  musicDecay(decay, time) {
    const cur = this.music.cur;
    if (!cur) return;
    const warble = decay > 0.25 ? Math.sin(time * 0.9) * 0.006 * decay + Math.sin(time * 5.3) * 0.002 * decay : 0;
    cur.src.playbackRate.setTargetAtTime(1 - decay * 0.07 + warble, this.ctx.currentTime, 0.1);
    this.musicLP.frequency.setTargetAtTime(20000 - decay * 17500, this.ctx.currentTime, 0.5);
  }

  duckMusic(v) { if (this.music.cur) this.music.cur.g.gain.setTargetAtTime(this.music.cur.vol * v, this.ctx.currentTime, 0.6); }

  // ── the body ──
  footstep(surface, intensity = 1) {
    const n = 1 + Math.floor(Math.random() * STEPS);
    let k = n;
    if (k === this.lastStep) k = (k % STEPS) + 1;
    this.lastStep = k;
    this.play(`steps_${surface}_${k}`, { bus: 'body', vol: 0.32 * intensity * (0.85 + Math.random() * 0.3), rate: 0.92 + Math.random() * 0.16 });
  }
}

const _v = new THREE.Vector3();

export const SOUND_LIST = [
  ...['grass', 'concrete', 'wood', 'metal', 'water', 'sand'].flatMap((s) => Array.from({ length: STEPS }, (_, i) => `steps_${s}_${i + 1}`)),
  'amb_birds', 'amb_jungle', 'amb_ocean', 'amb_wind', 'amb_fountain', 'amb_waterfall', 'amb_crickets', 'amb_stream', 'amb_seagulls',
  'amb_turbine', 'amb_drone', 'amb_terror', 'amb_tonalwind', 'amb_hum', 'amb_rain', 'amb_underwater', 'amb_neon',
  'breath_run', 'breath_tired', 'breath_scared', 'heartbeat', 'whispers', 'static_loop', 'monorail',
  'land_soft', 'land_hard', 'jump', 'click', 'blip', 'bell', 'littlebell', 'chimes', 'pop1', 'pop2', 'flashlight', 'paper', 'door_slide',
  'roar', 'roar_far', 'growl', 'scream', 'glitch', 'static_burst', 'creak', 'thunder', 'splash', 'flicker', 'impact',
];
export const MUSIC_LIST = ['m_menu', 'm_day1', 'm_day2', 'm_day3', 'm_day4', 'm_day5', 'm_night1', 'm_night2', 'm_night3', 'm_night4', 'm_chase', 'm_end'];
