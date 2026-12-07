// Progression. Five days on Halcyon. Each day: gather the four light orbs, wake that day's beacon,
// then get back to the lodge and sleep. Each day the island is a little less perfect: the sky
// drains, the water greens, music bends, lamps fail, things start standing where they shouldn't.
// Night 1 is beautiful. Night 5 is not.
import * as THREE from 'three';
import { DAYS, PLACES } from '../world/map.js';
import { register, shared } from '../render/materials.js';
import { log } from '../core/log.js';
import { OrbFX } from '../world/orbfx.js';

// per-day world settings (index 0 = day 1)
export const DAY_SET = [
  { decay: 0.0, cover: 0.15, storm: 0, start: 8.0, flicker: 0, wind: 0.55, fog: 1.0 },
  { decay: 0.12, cover: 0.3, storm: 0, start: 8.0, flicker: 0.15, wind: 0.65, fog: 1.1 },
  { decay: 0.32, cover: 0.55, storm: 0, start: 8.5, flicker: 0.4, wind: 0.8, fog: 1.4 },
  { decay: 0.6, cover: 0.85, storm: 0.25, start: 9.0, flicker: 0.7, wind: 1.1, fog: 2.2 },
  { decay: 0.88, cover: 1.0, storm: 1.0, start: 14.5, flicker: 0.95, wind: 1.5, fog: 3.2 },
];

export const NOTES = [
  { x: 6, z: 36, title: 'Welcome card', day: 1, text: 'Welcome to Halcyon.\n\nEverything here has been designed around you: the breeze, the water, the light. There is nothing to do and all the time to do it.\n\nCollect the little lights if you like. They help the island remember you.' },
  { x: -58, z: 52, title: 'Lodge guide', day: 1, text: 'Your lodge is always yours. Rest whenever you wish. The bed is very comfortable.\n\nPlease be back before dark. The paths are lit, but the island likes to sleep when you do.' },
  { x: 262, z: 80, title: 'Turbine plaque', day: 1, text: 'TURBINE MEADOW\nEight turbines give Halcyon all the power it will ever need. Clean. Silent. Forever.\n\nSomeone has scratched underneath: "how long is forever"' },
  { x: 175, z: 238, title: 'Beach kiosk menu', day: 2, text: 'Today\'s juices: Mango Dream, Blue Lagoon, Morning Dew.\n\nAll complimentary. All fresh. Always fresh.\n\n(The date on the menu is the same as yesterday\'s.)' },
  { x: 100, z: 286, title: 'Wet postcard', day: 2, text: 'Dear M.,\nThe waterfall is unreal. I have taken a hundred pictures and every single one is the same picture.\nI keep meaning to go home. Tomorrow, probably.\n- J.' },
  { x: 30, z: -232, title: 'Skywalk notice', day: 3, text: 'SKYWALK GARDENS\nAll levels are reached by the ramp around the west tower.\nGuests are reminded that the Attendants are here to help. Please do not stare at them. They are shy.' },
  { x: 236, z: -150, title: 'Biodome log', day: 3, text: 'Biodome humidity 82%. Koi fed. Butterflies counted: 41.\nButterflies counted again: 41.\nThey are always 41. I removed three this morning. 41.' },
  { x: -150, z: 4, title: 'Grove trail map', day: 4, text: 'WHISPERING GROVE  ~ 2.1 km loop\n\nStay on the lit path.\nDo not run in the grove after dark. It can hear running.\nIf you hear it, find somewhere high. It does not climb.' },
  { x: -300, z: 104, title: 'Torn page', day: 4, text: 'the attendants only move when you are not looking\nso I stopped blinking\nI stopped blinking for a very long time' },
  { x: -282, z: 268, title: 'Amphitheatre programme', day: 4, text: 'TONIGHT: "The Happiest Place"\nA performance in one act, repeated.\n\nCast: You.\nAudience: Everyone who ever stayed.' },
  { x: -40, z: 300, title: 'Staff memo', day: 5, text: 'TO ALL STAFF\nThe Spire must stay lit. As long as the Spire is lit, Halcyon resets every morning and the guests are happy.\nIf a guest reaches the top on the last night, do not stop them.\nThey always choose to stay.' },
  { x: -305, z: -205, title: 'Your handwriting', day: 5, text: 'I have done this before.\nI know I have done this before because I recognise my own handwriting.\nIf you are reading this: the beacon at the top does not let you out.\nIt lets you start again.\nIt is so beautiful at the start.' },
];

function hourToClock(h) {
  const hh = Math.floor(h) % 24, mm = Math.floor((h % 1) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export class Story {
  constructor(game) {
    this.g = game;
    this.day = 1;
    this.hour = 8;
    this.orbsTaken = new Set();   // "day:index"
    this.beaconDone = false;
    this.notes = new Set();
    this.phase = 'day';
    this.timeLapse = null;
    this.group = new THREE.Group(); this.group.name = 'objectives';
    this.orbs = []; this.beacons = []; this.noteObjs = [];
    this.caughtCount = 0;
  }

  get set() { return DAY_SET[this.day - 1]; }
  clock() { return hourToClock(this.hour); }

  build(world) {
    this.w = world;
    // orb visual: glossy bubble with a glowing core and a ring
    const shell = new THREE.MeshPhysicalMaterial({ color: 0xdff8ff, roughness: 0.02, metalness: 0, transparent: true, opacity: 0.35, iridescence: 1, iridescenceIOR: 1.35, clearcoat: 1, envMapIntensity: 2.5, depthWrite: false });
    const core = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x5ff0ff, emissiveIntensity: 6 });
    const ringM = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xbff8ff, emissiveIntensity: 2, metalness: 0.5, roughness: 0.2 });
    register(shell); register(core); register(ringM);
    this.orbMats = { shell, core, ringM };
    this.orbfx = new OrbFX(this.group);
    DAYS.forEach((D, di) => {
      D.orbs.forEach(([x, z, flag], oi) => {
        const g = new THREE.Group();
        const s = new THREE.Mesh(new THREE.SphereGeometry(0.42, 32, 16), shell);
        const c = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 8), core);
        const r = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.025, 8, 48), ringM);
        s.userData.noAO = true; s.renderOrder = 5;
        g.add(s, c, r);
        const ty = world.terrain.height(x, z);
        const hitY = world.collision.groundAt(x, z, 300, ty - 1);
        let y = ty;
        if (hitY !== null && (flag === 'high' || hitY < ty + 3 || (ty < 0 && hitY < 4))) y = Math.max(ty, hitY);
        g.position.set(x, y + 1.25, z);
        g.visible = false;
        this.group.add(g);
        this.orbs.push({ day: di + 1, i: oi, g, ring: r, base: y + 1.25, key: `${di + 1}:${oi}` });
      });
      // beacon
      const b = D.beacon;
      let by = world.terrain.height(b.x, b.z);
      if (b.y === 'dome') by = world.structs.domeTopY;
      if (b.y === 'spire') by = world.structs.spireTop.y;
      else if (b.y !== 'dome') { const s = world.collision.groundAt(b.x, b.z, Math.max(by, 0) + 10, by - 1); if (s !== null && (s < by + 3 || (by < 0 && s < 4))) by = Math.max(by, s); }
      const st = b.y === 'spire' ? world.structs.spireTop : null;
      this.beacons.push(this.makeBeacon(st ? st.bx : b.x, by, st ? st.bz : b.z, di + 1, b.label));
    });
    // notes
    const paperM = register(new THREE.MeshStandardMaterial({ color: 0xf6fbff, roughness: 0.7, emissive: 0x9fdfff, emissiveIntensity: 0.25 }));
    NOTES.forEach((n, i) => {
      const ty = world.terrain.height(n.x, n.z);
      const s = world.collision.groundAt(n.x, n.z, ty + 30, ty - 1);
      const y = s !== null && s < ty + 4 ? Math.max(ty, s) : ty;
      const stand = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.0, 8), world.M.chrome);
      post.position.y = 0.5;
      const card = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.3, 0.015), paperM);
      card.position.set(0, 1.05, 0); card.rotation.x = -0.6;
      post.castShadow = card.castShadow = true;
      stand.add(post, card);
      stand.position.set(n.x, y, n.z);
      stand.rotation.y = i * 1.7;
      stand.visible = false;
      this.group.add(stand);
      this.noteObjs.push({ n, i, obj: stand, pos: new THREE.Vector3(n.x, y + 1, n.z) });
    });
    return this.group;
  }

  makeBeacon(x, y, z, day, label) {
    const W = this.w;
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.2, 0.5, 32), W.M.white); base.position.y = 0.25;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.26, 4.2, 24), W.M.white); pole.position.y = 2.6;
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.22, 0.5, 32, 1, true), W.M.chrome); cup.position.y = 4.85;
    const glowM = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x7ff4ff, emissiveIntensity: 0.3 });
    register(glowM);
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.55, 32, 16), glowM); orb.position.y = 5.4;
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.8, 32, 16), this.orbMats.shell); shell.position.y = 5.4; shell.userData.noAO = true;
    for (const m of [base, pole, cup]) { m.castShadow = true; m.receiveShadow = true; }
    const beam = makeBeam();
    beam.group.position.y = 5.4;
    const beamM = beam.u;   // .opacity is set every frame, like the old material's
    g.add(base, pole, cup, orb, shell, beam.group);
    g.position.set(x, y, z);
    this.group.add(g);
    W.collision.addCylinder(x, y, z, 0.5, 5, 10);
    return { g, glowM, beamM, day, label, pos: new THREE.Vector3(x, y + 1.2, z), lit: false };
  }

  // ── state ──
  startDay(day, { fromSave = false } = {}) {
    this.day = day;
    this.hour = this.set.start;
    this.beaconDone = false;
    this.phase = 'day';
    this.timeLapse = null;
    this.refreshVisibility();
    this.g.onDayStart(day, fromSave);
    log.event('day start', { day, orbs: this.orbsLeft() });
  }

  orbsLeft() { return this.orbs.filter((o) => o.day === this.day && !this.orbsTaken.has(o.key)).length; }

  refreshVisibility() {
    for (const o of this.orbs) o.g.visible = o.day === this.day && !this.orbsTaken.has(o.key);
    this.beacons.forEach((b) => {
      b.lit = b.day < this.day || (b.day === this.day && this.beaconDone);
      b.g.visible = b.day <= this.day;
    });
    for (const n of this.noteObjs) n.obj.visible = n.n.day <= this.day;
  }

  objective() {
    const left = this.orbsLeft();
    const night = this.phase === 'night' || this.phase === 'dusk';
    if (!this.beaconDone && left > 0) return { text: `Gather the light orbs`, sub: `${4 - left} / 4${night ? ' · night has fallen' : ''}`, target: this.nearestOrb() };
    if (!this.beaconDone) { const b = this.beacons[this.day - 1]; return { text: `Wake ${the(b.label)}`, sub: this.day === 5 ? 'climb the Spire' : '', target: b.pos }; }
    if (this.day === 5) return { text: '', sub: '', target: null };
    return { text: 'Return to the lodge and rest', sub: night ? 'stay on the lit paths' : '', target: new THREE.Vector3(PLACES.lodge.x - 4.2, PLACES.lodge.h + 1, PLACES.lodge.z - 1.6) };
  }

  nearestOrb() {
    const p = this.g.player.pos;
    let best = null, bd = 1e9;
    for (const o of this.orbs) if (o.g.visible) { const d = o.g.position.distanceToSquared(p); if (d < bd) { bd = d; best = o.g.position; } }
    return best;
  }

  update(dt, t) {
    const g = this.g;
    // the clock: ~100 s per hour of daylight; the night slows and stops at 3am (it waits for you)
    let rate = 1 / 100;
    if (this.timeLapse) {
      const tl = this.timeLapse;
      tl.t += dt;
      const k = Math.min(1, tl.t / tl.dur);
      this.hour = tl.from + (tl.to - tl.from) * (k * k * (3 - 2 * k));
      if (k >= 1) this.timeLapse = null;
    } else {
      if (this.hour > 20.5 || this.hour < 6) rate = 1 / 160;
      if (this.hour >= 26.95) rate = 0;
      this.hour = Math.min(26.95, this.hour + dt * rate);
    }
    const h = this.hour;
    const prev = this.phase;
    this.phase = h < 18.6 ? 'day' : h < 20.3 ? 'dusk' : 'night';
    if (prev !== this.phase) g.onPhase(this.phase, prev);

    // orbs bob and spin; pick up on touch
    const p = g.player.pos;
    this._chest = this._chest || new THREE.Vector3();
    this.orbfx?.update(dt, this._chest.set(p.x, p.y + 1.1, p.z));
    for (const o of this.orbs) {
      if (!o.g.visible || this.orbsTaken.has(o.key)) continue;   // (a taken orb is still dissolving)
      o.g.position.y = o.base + Math.sin(t * 1.6 + o.i) * 0.15;
      o.ring.rotation.x = t * 0.9 + o.i; o.ring.rotation.y = t * 1.3;
      const d = Math.hypot(o.g.position.x - p.x, o.g.position.y - (p.y + 1.1), o.g.position.z - p.z);
      if (d < 1.6) this.takeOrb(o);
    }
    this.orbMats.core.emissiveIntensity = 5 + Math.sin(t * 3) * 1.5;
    // beacons
    for (const b of this.beacons) {
      if (!b.g.visible) continue;
      const ready = b.day === this.day && !this.beaconDone && this.orbsLeft() === 0;
      b.glowM.emissiveIntensity = b.lit ? 8 : ready ? 2 + Math.sin(t * 4) * 1.5 : 0.25;
      b.beamM.opacity = b.lit ? 1 : 0;
      b.g.children[5].visible = b.lit;
      if (b.lit) { b.glowM.emissive.setHex(this.day >= 4 ? 0xff9a8a : 0x7ff4ff); b.beamM.color.setHex(this.day >= 4 ? 0xff8a7a : 0x8ff2ff); }
    }
  }

  takeOrb(o) {
    this.orbsTaken.add(o.key);
    this.orbfx.start(o);   // it disintegrates into glowing motes, some streaming into the player
    const left = this.orbsLeft();
    this.g.audio.play('chimes', { vol: 0.7 });
    this.g.audio.play('blip', { vol: 0.35, rate: 1 + (4 - left) * 0.08 });
    this.g.ui.toast(left ? `Light orb  ·  ${4 - left} / 4` : `All four orbs. ${cap(the(this.beacons[this.day - 1].label))} is waiting.`);
    this.g.ui.flash(0.12);
    log.event('orb', { key: o.key, left });
    this.g.save();
  }

  /** Interactions near the player: beacon, bed, notes. Returns a prompt or null. */
  interaction() {
    const p = this.g.player.pos;
    const near = (v, r) => Math.hypot(v.x - p.x, v.z - p.z) < r && Math.abs(v.y - (p.y + 1)) < 3;
    const b = this.beacons[this.day - 1];
    if (!this.beaconDone && near(b.pos, 3.2)) {
      if (this.orbsLeft() === 0) return { text: `Wake ${the(b.label)}`, act: () => this.activateBeacon() };
      return { text: `The beacon is dark  ·  ${this.orbsLeft()} orbs remain`, act: null };
    }
    const bed = this.g.world.structs.interact.find((i) => i.kind === 'bed');
    if (bed && near(bed, bed.r)) {
      if (this.beaconDone && this.day < 5) return { text: 'Sleep', act: () => this.g.sleep() };
      return { text: 'Not yet. The beacon is still dark.', act: null };
    }
    for (const n of this.noteObjs) {
      if (n.obj.visible && near(n.pos, 1.8)) return { text: `Read: ${n.n.title}`, act: () => this.readNote(n) };
    }
    return null;
  }

  readNote(n) {
    this.notes.add(n.i);
    this.g.audio.play('paper', { vol: 0.6 });
    this.g.ui.showNote(n.n.title, n.n.text, n.n.day >= 4);
    log.event('note', { i: n.i });
    this.g.save();
  }

  activateBeacon() {
    this.beaconDone = true;
    const b = this.beacons[this.day - 1];
    b.lit = true;
    this.g.audio.play('bell', { vol: 0.9 });
    this.g.audio.play('impact', { vol: 0.3 });
    this.g.ui.flash(0.8);
    log.event('beacon', { day: this.day });
    if (this.day === 5) { this.g.ending(); return; }
    this.g.ui.toast(`${cap(the(b.label))} is awake. The day is ending.`);
    // from day 3 the walk home is in the dark: lighting the beacon brings the night on
    const to = this.day >= 3 ? 20.6 : 19.6;
    if (this.hour < to - 0.4) this.timeLapse = { from: this.hour, to, t: 0, dur: 9 };
    this.g.save();
  }

  serialize() {
    return { day: this.day, orbs: [...this.orbsTaken], notes: [...this.notes], beaconDone: this.beaconDone, hour: this.hour, caught: this.caughtCount };
  }

  restore(s) {
    this.orbsTaken = new Set(s.orbs || []);
    this.notes = new Set(s.notes || []);
    this.caughtCount = s.caught || 0;
  }
}

// ── the beacon's beam ───────────────────────────────────────────────────────
// A thin bright core with a soft halo (both fade at their silhouette, so it reads as light, not a
// tube), energy pulses racing up it, two spiral strands winding around it and sparks rising.
const BEAM_VS = `
  varying vec3 vN; varying vec3 vV; varying float vH; varying float vA;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz);
    vH = position.y; vA = atan(position.z, position.x);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const BEAM_FS = `
  uniform float uTime; uniform float uOpacity; uniform vec3 uColor; uniform float uKind;
  varying vec3 vN; varying vec3 vV; varying float vH; varying float vA;
  float h1(float x) { return fract(sin(x * 127.1) * 43758.5453); }
  float n1(float x) { float i = floor(x), f = fract(x); return mix(h1(i), h1(i + 1.0), f * f * (3.0 - 2.0 * f)); }
  void main() {
    float facing = abs(dot(normalize(vN), normalize(vV)));
    float fade = smoothstep(0.0, 2.5, vH) * exp(-vH * 0.006);
    float pulse = pow(0.5 + 0.5 * sin(vH * 0.22 - uTime * 7.0), 6.0) + pow(0.5 + 0.5 * sin(vH * 0.07 - uTime * 3.1 + 1.7), 10.0) * 0.8;
    float shimmer = 0.75 + 0.25 * n1(vH * 0.6 - uTime * 9.0 + vA * 2.0);
    float a;
    vec3 c;
    if (uKind < 0.5) {          // core
      a = pow(facing, 2.2) * (1.0 + pulse * 1.2) * shimmer;
      c = mix(uColor, vec3(1.0), 0.65);
    } else if (uKind < 1.5) {   // halo
      a = pow(facing, 4.0) * 0.35 * (0.8 + pulse * 0.6);
      c = uColor;
    } else {                    // spiral strands
      a = (0.55 + pulse) * shimmer * smoothstep(0.0, 0.4, facing);
      c = mix(uColor, vec3(1.0), 0.3);
    }
    gl_FragColor = vec4(c * a * fade * uOpacity, 1.0);
  }`;

function makeBeam() {
  const u = { uTime: shared.uTime, uOpacity: { value: 0 }, uColor: { value: new THREE.Color(0x8ff2ff) } };
  const mat = (kind) => new THREE.ShaderMaterial({ uniforms: { ...u, uKind: { value: kind } }, vertexShader: BEAM_VS, fragmentShader: BEAM_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const group = new THREE.Group();
  const H = 320;
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, H, 16, 1, true).translate(0, H / 2, 0), mat(0));
  const halo = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.5, H, 24, 1, true).translate(0, H / 2, 0), mat(1));
  group.add(core, halo);
  // two strands winding up the first 60 m, turning slowly
  const strands = new THREE.Group();
  for (const ph of [0, Math.PI]) {
    const pts = [];
    for (let i = 0; i <= 240; i++) { const y = i * 0.25, a = ph + y * 0.55, r = 0.42 + y * 0.004; pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)); }
    strands.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 480, 0.025, 5, false), mat(2)));
  }
  group.add(strands);
  // sparks rising along the beam
  const n = 90, pos = new Float32Array(n * 3), seed = new Float32Array(n);
  for (let i = 0; i < n; i++) seed[i] = Math.random();
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const sparks = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xcffaff, size: 0.12, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  sparks.frustumCulled = false;
  group.add(sparks);
  for (const m of [core, halo, ...strands.children]) { m.frustumCulled = false; m.userData.noAO = true; m.renderOrder = 6; }
  sparks.userData.noAO = true;
  group.onBeforeRender = () => {};
  // animate strands and sparks from the shared clock (called by the renderer through the core mesh)
  core.onBeforeRender = () => {
    const t = shared.uTime.value;
    strands.rotation.y = t * 0.9;
    for (let i = 0; i < n; i++) {
      const k = (t * (0.08 + seed[i] * 0.06) + seed[i]) % 1, a = seed[i] * 40 + t * (1 + seed[i]);
      const r = 0.25 + seed[i] * 0.5;
      pos[i * 3] = Math.cos(a) * r; pos[i * 3 + 1] = k * k * 70; pos[i * 3 + 2] = Math.sin(a) * r;
    }
    pg.attributes.position.needsUpdate = true;
    sparks.material.opacity = u.uOpacity.value;
    sparks.material.color.copy(u.uColor.value).lerp(new THREE.Color(1, 1, 1), 0.5);
  };
  // the old beam material's interface: .opacity and .color
  const iface = { get opacity() { return u.uOpacity.value; }, set opacity(v) { u.uOpacity.value = v; }, color: u.uColor.value };
  return { group, u: iface };
}

// "the Meadow Beacon", but "The Spire" (not "the The Spire")
function the(label) { return /^the /i.test(label) ? label : 'the ' + label; }
function cap(s) { return s[0].toUpperCase() + s.slice(1); }
