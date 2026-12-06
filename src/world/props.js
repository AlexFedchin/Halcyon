// Props from Sketchfab: lamps, benches, deck chairs, potted plants, wind turbines, sailboats and
// the monorail train. Plus the glossy info screens whose messages change as the days go wrong.
import * as THREE from 'three';
import { loadGLB, extractVariants, scaleVariant, normalizeScene } from '../core/assets.js';
import { register, registerTree, glowMaterial } from '../render/materials.js';
import { PATHS, PLACES } from './map.js';
import { polyDist } from './terrainGen.js';
import { rng } from '../core/noise.js';
import { M } from './palette.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { oceanHeight } from './water.js';

function instance(v, items, parent, { cast = true } = {}) {
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3(), p = new THREE.Vector3();
  const made = [];
  for (const part of v.parts) {
    register(part.material);
    const im = new THREE.InstancedMesh(part.geometry, part.material, items.length);
    items.forEach((it, k) => im.setMatrixAt(k, m4.compose(p.set(it.x, it.y, it.z), q.setFromAxisAngle(up, it.ry || 0), s.setScalar(it.s || 1))));
    im.castShadow = cast; im.receiveShadow = true;
    im.computeBoundingSphere();
    parent.add(im);
    made.push(im);
  }
  return made;
}

export async function buildProps(ctx, structs) {
  const { scene, terrain, collision } = ctx;
  const group = new THREE.Group();
  group.name = 'props';
  scene.add(group);
  const r = rng(77);
  const out = { lamps: [], turbines: [], boats: [], train: null, mixers: [], signs: [], terrain };

  const [lightG, benchG, chairG, monsteraG, turbineG, boatG, trainG] = await Promise.all(
    ['streetlight', 'bench', 'deckchair', 'monstera', 'turbine', 'sailboat', 'monorail'].map(loadGLB));

  // ── street lamps + benches along walkways ──
  const lampV = extractVariants(lightG, { whole: true, exclude: ['Sphere_9', 'Plane_2', 'Object_22', 'Object_8'] }).map((v) => scaleVariant(v, 6.2))[0];
  const benchV = extractVariants(benchG, { whole: true }).map((v) => scaleVariant(v, 0.46))[0];
  benchV.parts.forEach((p) => p.geometry.scale(1.35, 1, 1.35)); // the model is a little small for its height
  const lamps = [], benches = [];
  for (const path of PATHS) {
    if (!path.samples) continue;
    for (let i = 3; i < path.samples.length - 2; i += 14) {
      const [x, y, z] = path.samples[i];
      const [x2, , z2] = path.samples[i + 1];
      const dx = x2 - x, dz = z2 - z, l = Math.hypot(dx, dz) || 1;
      const side = (i / 14) % 2 ? 1 : -1;
      const off = path.w / 2 + 0.9;
      const lx = x - dz / l * off * side, lz = z + dx / l * off * side;
      const ly = terrain.height(lx, lz);
      if (ly < 0.5) continue;
      // the lamp head faces the walkway
      lamps.push({ x: lx, y: ly - 0.05, z: lz, ry: Math.atan2(dx, dz) + (side > 0 ? Math.PI / 2 : -Math.PI / 2) });
      const headOff = 1.2;
      out.lamps.push({ x: lx + dz / l * headOff * side * 0.3, y: ly + 6.0, z: lz - dx / l * headOff * side * 0.3, kind: 'street', color: 0xdff4ff, led: lamps.length - 1 });
      collision.addCylinder(lx, ly, lz, 0.12, 5.5, 6);
      if ((i / 14) % 3 === 1) {
        const bx = x + dz / l * (off + 0.2) * side, bz = z - dx / l * (off + 0.2) * side;
        benches.push({ x: bx, y: terrain.height(bx, bz), z: bz, ry: Math.atan2(dx, dz) + (side > 0 ? -Math.PI / 2 : Math.PI / 2) });
      }
    }
  }
  for (const s of structs.plantSpots) if (s.kind === 'bench') benches.push({ x: s.x, y: s.y, z: s.z, ry: s.ry });
  // the lamp head's LED grid is the glowing part at night: its own emissive material, lit per
  // lamp through an instanced glow attribute (FX sets it, with the decay flicker)
  const ledPart = lampV.parts.find((p) => /^yrr47y46/.test(p.material.name || ''));
  if (ledPart) {
    const m = ledPart.material.clone();
    m.name = 'streetLED';
    m.color = new THREE.Color(0.85, 0.9, 0.95);
    m.emissive = new THREE.Color(0xffffff); m.emissiveMap = null; m.emissiveIntensity = 1;
    ledPart.material = glowMaterial(m);
  }
  const lampMeshes = instance(lampV, lamps, group);
  const ledMesh = ledPart ? lampMeshes[lampV.parts.indexOf(ledPart)] : null;
  if (ledMesh) {
    ledMesh.geometry = ledMesh.geometry.clone();
    ledMesh.geometry.setAttribute('aGlow', new THREE.InstancedBufferAttribute(new Float32Array(lamps.length * 3), 3));
    ledMesh.castShadow = false;
    out.streetLED = ledMesh;
  }
  instance(benchV, benches, group);
  for (const b of benches) collision.addBox(b.x, b.y + 0.25, b.z, 1.6, 0.5, 0.6, b.ry);

  // ── deck chairs & parasols ──
  const chairV = extractVariants(chairG, { whole: true, exclude: ['Plane', 'Backdrop'] }).map((v) => scaleVariant(v, 2.4))[0];
  const chairs = structs.plantSpots.filter((s) => s.kind === 'deckchair').map((s) => ({ x: s.x, y: s.y, z: s.z, ry: s.ry ?? r() * 6 }));
  instance(chairV, chairs, group);

  // ── potted monstera ──
  const monV = extractVariants(monsteraG, { whole: true }).map((v) => scaleVariant(v, 1.5))[0];
  instance(monV, structs.plantSpots.filter((s) => s.kind === 'monstera').map((s) => ({ ...s, ry: r() * 6 })), group);

  // ── wind turbines on the meadow hills ──
  const tspots = [[300, -10], [345, 20], [395, 45], [330, 110], [385, 120], [275, 70], [430, 95], [360, -50]];
  const tScene = turbineG.scene;
  tScene.updateMatrixWorld(true);
  for (const [tx, tz] of tspots) {
    const ty = terrain.height(tx, tz);
    if (ty < 1) continue;
    const t = normalizeScene(tScene.clone(true), 46);
    t.position.set(tx, ty - 0.3, tz);
    t.rotation.y = -0.6 + r() * 0.3; // facing the prevailing wind
    t.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    registerTree(t);
    const blades = t.getObjectByName('Blades');
    group.add(t);
    collision.addCylinder(tx, ty, tz, 1.4, 30, 10);
    out.turbines.push({ obj: t, blades, speed: 0.9 + r() * 0.4, x: tx, z: tz, y: ty });
  }
  // Blades turn about their own node origin (the hub), around the axis the model's own animation
  // uses: read it from the clip's rotation track (the blades' bounding-box centre is not the hub
  // of a three-blade rotor, and a world-space axis ignored each turbine's yaw).
  const clip = turbineG.animations?.[0];
  const qt = clip?.tracks.find((k) => k.name.endsWith('.quaternion'));
  const axisP = new THREE.Vector3(0, 0, 1);
  if (qt && qt.values.length >= 8) {
    const q0 = new THREE.Quaternion().fromArray(qt.values, 0);
    const q1 = new THREE.Quaternion().fromArray(qt.values, 4);
    const dq = q1.multiply(q0.invert());   // rotation in the parent's frame between two keys
    const sn = Math.sqrt(1 - Math.min(1, dq.w * dq.w));
    if (sn > 1e-5) axisP.set(dq.x / sn, dq.y / sn, dq.z / sn).normalize();
    if (dq.w < 0) axisP.negate();
  }
  for (const tb of out.turbines) {
    if (!tb.blades) continue;
    tb.pivot = tb.blades;
    tb.axis = axisP.clone();
    tb.q = new THREE.Quaternion();
  }

  // ── sailboats ──
  const boatV = normalizeScene(boatG.scene, 12);
  registerTree(boatV);
  for (const [bx, bz, ry] of [[205, 330, 0.4], [270, 280, 2.2], [345, 410, 1.1], [520, 300, -0.5], [-560, 120, 2.6]]) {
    const b = boatV.clone(true);
    b.position.set(bx, -0.6, bz);
    b.rotation.order = 'YXZ';   // yaw, then pitch and roll on the waves
    b.rotation.y = ry;
    b.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    group.add(b);
    out.boats.push({ obj: b, phase: r() * 10, x: bx, z: bz, ry, h: 0, pitch: 0, roll: 0 });
  }

  // ── the monorail train: two cars ──
  if (structs.monorail) {
    trainG.scene.updateMatrixWorld(true);
    const car = new THREE.Group();
    const src = trainG.scene.clone(true);
    src.updateMatrixWorld(true);
    const keep = [];
    src.traverse((o) => {
      if (!o.isMesh) return;
      const b = new THREE.Box3().setFromObject(o);
      if ((b.min.y + b.max.y) / 2 > 135) keep.push(o);
    });
    for (const o of keep) { const m = o.clone(); m.applyMatrix4(o.matrixWorld); m.matrix.identity(); car.add(m); }
    // bake world transforms
    car.children.forEach((m) => { m.geometry = m.geometry.clone(); m.updateMatrix(); m.geometry.applyMatrix4(m.matrix); m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1); });
    {
      const byMat = new Map();
      for (const m of car.children) { if (!byMat.has(m.material)) byMat.set(m.material, []); const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry; for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); byMat.get(m.material).push(g); }
      car.clear();
      for (const [mat, list] of byMat) { const same = list.filter((g) => Object.keys(g.attributes).length === Object.keys(list[0].attributes).length); const mg = mergeGeometries(same, false); if (mg) car.add(new THREE.Mesh(mg, mat)); }
    }
    const norm = normalizeScene(car, 3.6);
    registerTree(norm);
    norm.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const train = new THREE.Group();
    const c1 = norm, c2 = norm.clone(true);
    train.add(c1, c2);
    group.add(train);
    out.train = { cars: [c1, c2], t: 0.1, speed: 1, curve: structs.monorail.curve, track: structs.monorail.track, len: structs.monorail.length };
  }

  // ── info screens ──
  for (const s of structs.signs) out.signs.push(makeSign(s, group));
  return out;
}

// ── signage ─────────────────────────────────────────────────────────────────
const SIGN_TEXT = {
  welcome: ['Welcome to Halcyon', 'Breathe. You are home.'],
  station: ['Aero Line', 'Next train: 2 min'],
  monitor: ['Good morning', 'Your day is planned.'],
  skywalk: ['Skywalk Gardens', 'Ramp to all levels'],
  biodome: ['Biodome', 'Every season, every day'],
  kiosk: ['Fresh juice', 'Smile!'],
};
const SIGN_DECAY = [
  null,
  { welcome: ['Welcome to Halcyon', 'Breathe. You are home.'] },
  { welcome: ['Welcome back to Halcyon', 'You have always been here.'], station: ['Aero Line', 'Next train: --'], monitor: ['Good morning', 'Your day is planned. Again.'] },
  { welcome: ['WELCOME TO HALCYON', 'do not leave the paths'], station: ['Aero Line', 'SERVICE SUSPENDED'], monitor: ['Good night', 'it sees you when you run'], kiosk: ['Smile!', 'Smile!'], biodome: ['Biodome', 'everything grows back'] },
  { welcome: ['STAY', 'STAY STAY STAY'], station: ['', 'there is no next train'], monitor: ['wake up', 'wake up wake up'], skywalk: ['up', 'it cannot climb'], biodome: ['', 'do not look away from them'], kiosk: ['', 'we were happy here'] },
];

function makeSign(s, parent) {
  const can = document.createElement('canvas');
  can.width = 512; can.height = Math.round(512 * s.h / s.w);
  const tex = new THREE.CanvasTexture(can);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.4, roughness: 0.15, metalness: 0 });
  register(mat);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(s.w + 0.12, s.h + 0.12, 0.08), M.white);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), mat);
  screen.position.z = 0.045;
  const g = new THREE.Group();
  g.add(frame, screen);
  // a free-standing sign gets two posts down to the ground (it used to float)
  if (s.ground !== undefined) {
    const len = s.y - s.h / 2 - s.ground + 0.05;
    for (const sx of [-s.w * 0.36, s.w * 0.36]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, len, 12), M.chrome);
      post.position.set(sx, -s.h / 2 - len / 2 + 0.02, -0.02);
      post.castShadow = true;
      g.add(post);
    }
  }
  g.position.set(s.x, s.y, s.z);
  g.rotation.y = s.ry || 0;
  frame.castShadow = true;
  parent.add(g);
  const sign = { ...s, can, tex, mat, group: g };
  drawSign(sign, 0);
  return sign;
}

export function drawSign(sign, day, glitch = 0) {
  const { can } = sign;
  const c = can.getContext('2d');
  const W = can.width, H = can.height;
  let lines = SIGN_TEXT[sign.kind] || ['Halcyon', ''];
  for (let d = 1; d <= day; d++) if (SIGN_DECAY[d] && SIGN_DECAY[d][sign.kind]) lines = SIGN_DECAY[d][sign.kind];
  const late = day >= 3;
  const g = c.createLinearGradient(0, 0, 0, H);
  if (late) { g.addColorStop(0, '#1a0f12'); g.addColorStop(1, '#050304'); }
  else { g.addColorStop(0, '#5fd3ff'); g.addColorStop(0.55, '#1b8fe0'); g.addColorStop(1, '#0d5aa8'); }
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  if (!late) {
    // glossy highlight and a bubble or two
    const hl = c.createLinearGradient(0, 0, 0, H * 0.5);
    hl.addColorStop(0, 'rgba(255,255,255,0.55)'); hl.addColorStop(1, 'rgba(255,255,255,0.05)');
    c.fillStyle = hl; c.beginPath(); c.ellipse(W / 2, 0, W * 0.75, H * 0.48, 0, 0, Math.PI * 2); c.fill();
    for (let i = 0; i < 6; i++) {
      const bx = (i * 97 % W), by = H * (0.55 + (i * 37 % 40) / 100), br = 6 + (i * 13 % 18);
      c.strokeStyle = 'rgba(255,255,255,0.45)'; c.lineWidth = 2; c.beginPath(); c.arc(bx, by, br, 0, Math.PI * 2); c.stroke();
    }
  }
  c.textAlign = 'center';
  c.fillStyle = late ? '#e8d6d6' : '#ffffff';
  c.shadowColor = late ? 'rgba(255,40,40,0.5)' : 'rgba(0,40,90,0.45)'; c.shadowBlur = 8;
  // each line shrinks until it fits the screen with a margin (the small lodge monitor cut words off)
  const fit = (text, weight, size, y) => {
    let px = Math.round(size);
    c.font = `${weight} ${px}px "Segoe UI", sans-serif`;
    while (px > 8 && c.measureText(text).width > W * 0.86) { px -= 2; c.font = `${weight} ${px}px "Segoe UI", sans-serif`; }
    c.fillText(text, W / 2, y);
  };
  fit(lines[0], 300, H * 0.28, H * 0.47);
  fit(lines[1], 400, H * 0.15, H * 0.75);
  if (glitch > 0) {
    for (let i = 0; i < 12 * glitch; i++) {
      const y = Math.random() * H, h = 2 + Math.random() * 10;
      c.drawImage(can, 0, y, W, h, (Math.random() - 0.5) * 60 * glitch, y, W, h);
    }
  }
  sign.tex.needsUpdate = true;
}

export function updateProps(props, dt, t, decay, day, cam) {
  for (const tb of props.turbines) {
    if (!tb.pivot) continue;
    // turbines slow and stall as Halcyon fails; on the last day they turn backwards
    const target = day >= 5 ? -0.25 : day >= 4 ? 0.05 : 1.2 * tb.speed * (1 - decay * 0.6);
    tb.cur = (tb.cur ?? target) + (target - (tb.cur ?? target)) * Math.min(1, dt * 0.2);
    tb.pivot.quaternion.premultiply(tb.q.setFromAxisAngle(tb.axis, tb.cur * dt));
  }
  // sailboats ride the ocean's waves: heave from the mean of four hull points, pitch and roll from
  // their differences (smoothed: a hull doesn't follow every ripple)
  for (const b of props.boats) {
    if (!cam || !props.terrain) break;
    if (Math.hypot(b.x - cam.x, b.z - cam.z) > 460) continue;
    const c = Math.cos(b.ry), s = Math.sin(b.ry), L = 4.2, W = 1.6;
    const H = (lx, lz) => oceanHeight(b.x + lx * c + lz * s, b.z - lx * s + lz * c, t, props.terrain, cam);
    const fx = H(L, 0), bx = H(-L, 0), fz = H(0, L), bz = H(0, -L);
    const heave = (fx + bx + fz + bz) / 4 + Math.sin(t * 0.5 + b.phase) * 0.04;
    const k = Math.min(1, dt * 3);
    b.h += (heave - b.h) * k;
    b.roll += (Math.atan2(fx - bx, 2 * L) - b.roll) * k;
    b.pitch += (-Math.atan2(fz - bz, 2 * L) - b.pitch) * k;
    b.obj.position.y = -0.6 + b.h;
    b.obj.rotation.z = b.roll + Math.sin(t * 0.6 + b.phase) * 0.012;
    b.obj.rotation.x = b.pitch;
    void W;
  }
  const tr = props.train;
  if (tr) {
    const v = day >= 4 ? 0 : day >= 3 ? 5 : 14; // m/s; stopped from day 4
    tr.speed += (v - tr.speed) * Math.min(1, dt * 0.3);
    tr.t = (tr.t + tr.speed * dt / tr.len) % 1;
    const N = tr.track.length;
    tr.cars.forEach((car, k) => {
      const tt = (tr.t - k * 13.5 / tr.len + 1) % 1;
      const f = tt * N, i = Math.floor(f) % N, j = (i + 1) % N, a = f - Math.floor(f);
      const p = tr.track[i], q = tr.track[j];
      car.position.set(p[0] + (q[0] - p[0]) * a, p[1] + (q[1] - p[1]) * a + 0.25, p[2] + (q[2] - p[2]) * a);
      const ahead = tr.track[(i + 3) % N];
      car.rotation.y = Math.atan2(-(ahead[2] - p[2]), ahead[0] - p[0]);
    });
    tr.pos = tr.cars[0].position;
  }
}

export { PLACES, polyDist };
