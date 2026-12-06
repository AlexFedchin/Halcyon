// Halcyon's architecture. All procedural (with ambientCG PBR materials from palette.js), merged
// per material by the Builder, and solid for the player via the collision BVH.
import * as THREE from 'three';
import { PLACES, MONORAIL, FALLS } from './map.js';
import { Builder, angDiff, setChrome } from './builder.js';
import { M } from './palette.js';
import { register } from '../render/materials.js';

const P = PLACES;
const TAU = Math.PI * 2;

// ── layouts shared with terrain pads and gameplay ───────────────────────────
export const SKY = {
  base: 26,
  towers: [
    { x: 0, z: -230, r: 10, h: 62 },
    { x: 55, z: -240, r: 9, h: 48 },
    { x: 30, z: -292, r: 12, h: 86 },
    { x: -22, z: -282, r: 8, h: 40 },   // the helix wraps this one
    { x: 76, z: -300, r: 10, h: 56 },
  ],
  hub: { x: 30, z: -255, r: 7 },
  L1: 12, L2: 24,
  bridges1: [[0, 1], [1, 4], [4, 2], [2, 3], [3, 0]],
  bridges2: [['hub', 0], ['hub', 1], ['hub', 2], [2, 3]],
};
export const DOME = { x: 270, z: -170, y: 18, R: 34, sink: 8, door: Math.atan2(-148 + 170, 228 - 270), platformY: 14 };
export const SPIRE = { x: -300, z: -300, y: 70, h: 120, rampTop: 30 };
export const LODGE = { x: -62, z: 46, y: 14 };
export const AMPHI = { x: -285, z: 295, y: 9, face: Math.atan2(320 - 295, -320 + 285) };

export function getPads() {
  const pads = [];
  pads.push({ x: P.plaza.x, z: P.plaza.z, r: 46, h: P.plaza.h, fall: 14, noGrass: true });
  pads.push({ x: LODGE.x, z: LODGE.z + 2, w: 13, d: 12, h: LODGE.y, fall: 10, noGrass: true });
  pads.push({ x: 28, z: -265, w: 62, d: 48, h: SKY.base, fall: 16 });
  // the helix tower stands west of the gardens' pad: level ground for the whole ramp (its foot and
  // its sign hung in the air over the falling hillside)
  pads.push({ x: SKY.towers[3].x, z: SKY.towers[3].z, r: SKY.towers[3].r + 8, h: SKY.base, fall: 10 });
  for (const t of SKY.towers) pads.push({ x: t.x, z: t.z, r: t.r + 1.5, h: SKY.base, fall: 4, noGrass: true });
  pads.push({ x: DOME.x, z: DOME.z, r: 36, h: DOME.y, fall: 14 });
  pads.push({ x: SPIRE.x, z: SPIRE.z, r: 22, h: SPIRE.y, fall: 16, noGrass: true });
  pads.push({ x: AMPHI.x, z: AMPHI.z, r: 34, h: AMPHI.y, fall: 14 });
  pads.push({ x: 352, z: 74, r: 6, h: undefined }); // beacon spots get small pads later
  return pads.filter((p) => p.h !== undefined);
}

// ── the build ───────────────────────────────────────────────────────────────
export function buildStructures(ctx) {
  const { scene, collision, terrain } = ctx;
  const B = new Builder(collision);
  setChrome(M.chrome);
  const out = { rooms: [], lamps: [], lights: [], interact: [], anim: [], sounds: [], treeSpots: [], plantSpots: [], signs: [], fountains: [], waterfalls: [], monorail: null, extras: new THREE.Group() };
  scene.add(out.extras);
  M.white.userData.uvScale = 3; M.marble.userData.uvScale = 3; M.tiles.userData.uvScale = 2; M.wood.userData.uvScale = 2.5;
  M.concrete.userData.uvScale = 3; M.pool.userData.uvScale = 1.2; M.paving.userData.uvScale = 3; M.chrome.userData.uvScale = 2;

  plaza(B, out, terrain);
  lodge(B, out);
  skywalk(B, out);
  dome(B, out, ctx);
  spire(B, out);
  amphitheatre(B, out);
  pier(B, out, terrain);
  highlands(B, out, terrain, ctx);
  bridges(B, out, terrain);
  monorail(B, out, terrain, ctx);
  B.build(scene);
  return out;
}

// ── plaza ───────────────────────────────────────────────────────────────────
function plaza(B, out, terrain) {
  const { x, z } = P.plaza, y = P.plaza.h;
  B.cyl(M.marble, x, y - 0.6, z, 44, 44.6, 0.9, { seg: 128 });
  // inlaid aqua ring and a tiled inner circle
  B.add(new THREE.RingGeometry(30.5, 31.3, 128).rotateX(-Math.PI / 2).translate(x, y + 0.305, z), M.aqua, null, { collide: false });
  B.add(new THREE.RingGeometry(16, 30.5, 128).rotateX(-Math.PI / 2).translate(x, y + 0.302, z), M.tiles, null, { collide: false });

  // fountain: lathe basins
  const basin = (r, h) => {
    const pts = [new THREE.Vector2(0, 0.0), new THREE.Vector2(r - 0.6, 0.0), new THREE.Vector2(r - 0.6, h - 0.15), new THREE.Vector2(r - 0.45, h),
      new THREE.Vector2(r, h + 0.05), new THREE.Vector2(r + 0.15, h - 0.1), new THREE.Vector2(r + 0.05, 0)];
    return new THREE.LatheGeometry(pts, 96);
  };
  B.geo(basin(9.5, 0.75), M.white, x, y + 0.3, z);
  B.cyl(M.white, x, y + 0.3, z, 1.1, 1.4, 2.6, { seg: 32 });
  B.geo(basin(3.8, 0.45), M.white, x, y + 2.9, z, { collide: false });
  B.cyl(M.white, x, y + 3.3, z, 0.4, 0.6, 1.2, { seg: 24, collide: false });
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.9, 48, 24), M.mirror);
  orb.position.set(x, y + 5.1, z); orb.castShadow = true;
  out.extras.add(orb);
  out.fountains.push({ x, z, y0: y + 0.3 + 0.62, r0: 8.9, y1: y + 2.9 + 0.38, r1: 3.2, top: y + 5.1 });
  out.sounds.push({ name: 'amb_fountain', x, y: y + 1, z, ref: 6, max: 70 });

  // wave canopy ring on chrome columns
  const seg = 160, rIn = 19, rOut = 29;
  const pos = [];
  const Y = (a, r) => y + 8.2 + Math.sin(a * 3) * 1.1 + (r - rIn) * 0.08;
  for (let i = 0; i < seg; i++) {
    const a0 = i / seg * TAU, a1 = (i + 1) / seg * TAU;
    const p = (a, r, dy) => [x + Math.cos(a) * r, Y(a, r) + dy, z + Math.sin(a) * r];
    const q = (A, Bv, C, D) => pos.push(...A, ...Bv, ...C, ...A, ...C, ...D);
    q(p(a0, rIn, 0), p(a0, rOut, 0), p(a1, rOut, 0), p(a1, rIn, 0)); // top (wound to face up)
    q(p(a0, rIn, -0.35), p(a1, rIn, -0.35), p(a1, rOut, -0.35), p(a0, rOut, -0.35));
    q(p(a0, rOut, -0.35), p(a1, rOut, -0.35), p(a1, rOut, 0), p(a0, rOut, 0));
    q(p(a0, rIn, 0), p(a1, rIn, 0), p(a1, rIn, -0.35), p(a0, rIn, -0.35));
  }
  const cg = new THREE.BufferGeometry();
  cg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  cg.computeVertexNormals();
  // make the top face upward (flip winding if needed)
  if (cg.attributes.normal.getY(0) < 0) { const a = cg.attributes.position.array; for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) { const t = a[i + 3 + k]; a[i + 3 + k] = a[i + 6 + k]; a[i + 6 + k] = t; } cg.computeVertexNormals(); }
  B.add(cg, M.white, null, { collide: false });
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * TAU + 0.13;
    const cx = x + Math.cos(a) * 24, cz = z + Math.sin(a) * 24;
    B.cyl(M.chrome, cx, y + 0.3, cz, 0.22, 0.3, Y(a, 24) - y - 0.55, { seg: 16 });
    out.lamps.push({ x: cx, y: Y(a, 24) - 0.6, z: cz, kind: 'canopy', color: 0xbfefff });
  }
  // glass info pavilion with screens
  const kx = x + 34, kz = z - 12;
  B.cyl(M.white, kx, y + 0.3, kz, 4.2, 4.2, 0.3, { seg: 48 });
  B.glassRing(M.glass, kx, kz, 4, y + 0.6, y + 4.0, [[Math.PI, 0.3]]);
  out.rooms.push({ kind: 'pavilion', x: kx, z: kz, y: y + 0.6 });
  B.cyl(M.white, kx, y + 4.0, kz, 4.6, 4.2, 0.5, { seg: 48 });
  out.signs.push({ x: kx, y: y + 2.1, z: kz, ry: Math.PI / 2, w: 2.2, h: 1.25, kind: 'welcome' });
  // planters ring with palms
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU + 0.4;
    const r = 38;
    const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
    if (Math.abs(angDiff(a, Math.atan2(-30, 0))) < 0.25) continue;
    B.add(new THREE.CylinderGeometry(2.4, 2.1, 0.9, 32).translate(px, y + 0.75, pz), M.white, null);
    out.treeSpots.push({ x: px, z: pz, y: y + 1.15, kind: 'palm', s: 1 });
  }
  // benches and lamps around
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * TAU;
    out.plantSpots.push({ kind: 'bench', x: x + Math.cos(a) * 34, z: z + Math.sin(a) * 34, y: y + 0.3, ry: -a + Math.PI / 2 });
  }
  // monorail station platform at the plaza
  station(B, out, 70, -40, terrain);
}

function station(B, out, sx, sz, terrain) {
  // a raised glass platform beside the track, stairs down to the ground
  const deckY = Math.max(terrain.height(sx, sz) + 9, 24) - 1.2;
  const g = terrain.height(sx - 12, sz + 6);
  B.box(M.white, sx - 7, deckY - 0.2, sz + 4, 10, 0.4, 5);
  for (const dx of [-11, -3]) for (const dz of [2, 6]) B.cyl(M.white, sx + dx, terrain.height(sx + dx, sz + dz), sz + dz, 0.35, 0.45, deckY - terrain.height(sx + dx, sz + dz) - 0.4, { seg: 16 });
  B.box(M.glassTint, sx - 7, deckY + 2.6, sz + 4, 10.4, 0.15, 5.4, { collide: false, uv: false });
  // stairs down
  const steps = Math.ceil((deckY - g) / 0.3);
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    B.box(M.white, sx - 12 - 0.5 - i * 0.4, deckY - 0.15 - (i + 1) * (deckY - g) / steps, sz + 4, 0.45, 0.3, 2.2);
  }
  const p0 = [sx - 12, deckY, sz + 5.1], p1 = [sx - 12 - steps * 0.4, g, sz + 5.1];
  B.railing([p0, p1], 0, M);
  B.railing([[p0[0], p0[1], sz + 2.9], [p1[0], p1[1], sz + 2.9]], 0, M);
  B.railing([[sx - 2, deckY, sz + 6.5], [sx - 12, deckY, sz + 6.5]], 0, M);
  out.signs.push({ x: sx - 7, y: deckY + 1.6, z: sz + 6.4, ry: Math.PI, w: 2.4, h: 0.6, kind: 'station' });
}

// ── lodge ───────────────────────────────────────────────────────────────────
function lodge(B, out) {
  const { x, z, y } = LODGE;
  const W = 20, D = 13, H = 3.6;
  const fy = y + 0.4;              // finished floor height
  // slab + glossy white floor
  // (the slab's top sits 5 cm under the floor: both tops at the same height z-fought and flickered)
  B.box(M.white, x, y + 0.1, z, W + 1, 0.5, D + 1);
  B.box(M.floorGloss, x, fy - 0.02, z, W - 0.3, 0.04, D - 0.3, { uv: false });
  // walls: north solid, west solid, east solid with a doorway, south all glass with an opening
  B.box(M.white, x, fy + H / 2, z - D / 2, W, H, 0.3);
  B.box(M.white, x - W / 2, fy + H / 2, z, 0.3, H, D);
  B.box(M.white, x + W / 2, fy + H / 2, z - 3.6, 0.3, H, D - 7.2);
  B.box(M.white, x + W / 2, fy + H / 2, z + 4.6, 0.3, H, D - 9.2);
  B.box(M.white, x + W / 2, fy + H - 0.4, z + 0.8, 0.3, 0.8, 2.8);
  B.box(M.glass, x - 3, fy + H / 2, z + D / 2, W - 6, H, 0.06, { uv: false, shadow: false });
  B.box(M.glass, x + 8.5, fy + H / 2, z + D / 2, 3, H, 0.06, { uv: false, shadow: false });
  for (let i = -9; i <= 9; i += 2.5) if (i < 5 || i > 7.5) B.box(M.chrome, x + i, fy + H / 2, z + D / 2, 0.06, H, 0.1, { collide: false });
  // roof: thick white slab with a soft overhang and aqua fascia
  B.box(M.white, x, fy + H + 0.25, z + 0.5, W + 3, 0.5, D + 3);
  B.box(M.aqua, x, fy + H + 0.25, z + 0.5 + (D + 3) / 2, W + 3, 0.52, 0.08, { collide: false });
  // a rounded upper pod
  B.cyl(M.white, x - 4, fy + H + 0.5, z - 1.5, 4.2, 4.6, 2.6, { seg: 48 });
  B.add(new THREE.CylinderGeometry(4.25, 4.25, 1.2, 48, 1, true).translate(x - 4, fy + H + 1.8, z - 1.5), M.glassTint, null, { collide: false, uv: false });
  // deck and pool in front
  B.box(M.wood, x, y + 0.2, z + D / 2 + 3.5, W + 1, 0.3, 6, { uv: 2.5 });
  B.box(M.pool, x - 3, y - 0.6, z + D / 2 + 3.6, 8, 0.2, 3.6, { collide: false });
  out.pools = out.pools || [];
  out.pools.push({ x: x - 3, y: y + 0.22, z: z + D / 2 + 3.6, w: 8, d: 3.6 });
  for (const dx of [-4, 0]) out.plantSpots.push({ kind: 'deckchair', x: x + dx + 6, z: z + D / 2 + 5.4, y: y + 0.35, ry: Math.PI });
  out.lamps.push({ x: x + W / 2 + 0.8, y: fy + 3.2, z: z + 0.8, kind: 'porch', color: 0xffe2b8, always: true });
  out.signs.push({ x: x + 0.8, y: fy + 1.25, z: z - D / 2 + 0.45, ry: 0, w: 1.0, h: 0.6, kind: 'monitor' });
  out.lodgeDoor = { x: x + W / 2 + 2, z: z + 0.8, y };
  out.lodgeRoom = { x, z, y: fy, h: H, w: W, d: D };
  // steps up to the doorway
  B.box(M.white, x + W / 2 + 0.9, y + 0.12, z + 0.8, 1.6, 0.24, 2.6);
}

// ── skywalk gardens ─────────────────────────────────────────────────────────
function skywalk(B, out) {
  const b = SKY.base;
  const T = SKY.towers;
  const L1 = b + SKY.L1, L2 = b + SKY.L2;
  const ringOut = (t) => t.r + 3;
  const node = (k) => (k === 'hub' ? { ...SKY.hub, r: 0 } : T[k]);
  const gaps1 = T.map(() => []), gaps2 = T.map(() => []), hubGaps = [];

  const bridge = (a, c, y, gapsA, gapsC) => {
    const A = node(a), C = node(c);
    const ang = Math.atan2(C.z - A.z, C.x - A.x);
    const ra = a === 'hub' ? SKY.hub.r - 0.2 : ringOut(A) - 0.2, rc = c === 'hub' ? SKY.hub.r - 0.2 : ringOut(C) - 0.2;
    const p0 = [A.x + Math.cos(ang) * ra, y, A.z + Math.sin(ang) * ra];
    const p1 = [C.x - Math.cos(ang) * rc, y, C.z - Math.sin(ang) * rc];
    const n = Math.max(2, Math.ceil(Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) / 3));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push([p0[0] + (p1[0] - p0[0]) * t, y + Math.sin(t * Math.PI) * 0.6, p0[2] + (p1[2] - p0[2]) * t]);
    }
    B.deck(M.deck, pts, 3, 0.35);
    // glass floor strip down the middle
    B.railing(pts, 1.42, M);
    B.railing(pts, -1.42, M);
    // a slim arch underneath
    const half = Math.atan2(1.6, ra);
    if (gapsA) gapsA.push([ang, half + 0.06]);
    if (gapsC) gapsC.push([ang + Math.PI, Math.atan2(1.6, rc) + 0.06]);
    return pts;
  };
  for (const [a, c] of SKY.bridges1) bridge(a, c, L1, gaps1[a], gaps1[c]);
  for (const [a, c] of SKY.bridges2) bridge(a, c, L2, a === 'hub' ? hubGaps : gaps2[a], c === 'hub' ? hubGaps : gaps2[c]);

  // helix around tower 3: from the ground up to L2 in two turns; meets L1 halfway
  const H = T[3];
  const rIn = ringOut(H) + 0.1, rOut = rIn + 3;
  // start angle: chosen so that the first turn passes under the two L1 bridges (at ~67 and ~349
  // degrees) with head room; from 135 degrees the ramp met the tower 0 bridge's underside at
  // head height and knocked the player down
  const a0 = Math.PI * 0.86;
  const aL1 = a0 + Math.PI * 2;  // after one turn: L1
  const aL2 = a0 + Math.PI * 4;  // after two: L2
  gaps1[3].push([aL1 % TAU, 0.32]);
  gaps2[3].push([(aL2 + 0.12) % TAU, 0.44]);   // also opens onto the landing beyond the ramp's top
  const turnAngle = (i, n) => a0 + (i / n) * 2 * TAU;
  const helixPts = B.helix(M, M.deck, H.x, H.z, rIn, rOut, a0, b + 0.05, L2, 2, {
    skipInner: (i, p) => {
      const ang = Math.atan2(p[2] - H.z, p[0] - H.x);
      const nearL1 = Math.abs(p[1] - L1) < 1.2 && Math.abs(angDiff(ang, aL1)) < 0.3;
      const nearL2 = Math.abs(p[1] - L2) < 1.2 && Math.abs(angDiff(ang, aL2)) < 0.3;
      return nearL1 || nearL2;
    },
  });
  out.helixStart = { x: helixPts[0][0], z: helixPts[0][2] };
  // a landing at the top: the ramp used to stop dead in the air beside the ring deck
  B.landing(M, M.deck, H.x, H.z, rIn - 0.1, rOut, aL2, aL2 + 0.42, L2);
  // ramp supports
  for (let i = 8; i < helixPts.length; i += 16) {
    const p = helixPts[i];
    B.cyl(M.white, p[0], b, p[2], 0.18, 0.22, p[1] - b - 0.3, { seg: 10, collide: false });
  }

  // towers, ring decks. Some floors are open interiors (doors, slabs, furnished in interiors.js)
  const OPEN = {
    0: { ground: 'atrium', doors: [Math.atan2(-190 + 230, 24), Math.atan2(-190 + 230, 24) + Math.PI] },
    1: { L1: 'greenroom' },
    2: { ground: 'aqualounge', L2: 'skylounge', doors: [Math.PI / 2, Math.PI / 2 + Math.PI * 0.75] },
  };
  T.forEach((t, k) => {
    const o = OPEN[k] || {};
    const top = b + 0.7 + t.h;
    B.cyl(M.white, t.x, b - 0.5, t.z, t.r + 1.2, t.r + 1.5, 1.2, { seg: 48 });
    // vertical bands of the tower: [y0, y1, open room kind, door gaps]
    const doorGaps = (o.doors || []).map((a) => [a, 0.16]);
    const bands = [
      [b + 0.7, L1 - 0.35, o.ground, doorGaps],
      [L1, L1 + 4.4, o.L1, gaps1[k].map(([a, h]) => [a, Math.min(h, 0.18)])],
      [L1 + 4.4, L2 - 0.35, null, []],
      [L2, L2 + 4.4, o.L2, gaps2[k].map(([a, h]) => [a, Math.min(h, 0.18)])],
      [L2 + 4.4, top, null, []],
    ].filter(([y0, y1]) => y1 > y0 + 0.1 && y0 < top);
    for (const [y0, y1, kind, gaps] of bands) {
      const yy1 = Math.min(y1, top);
      if (kind) {
        B.glassRing(M.glassTint, t.x, t.z, t.r, y0, yy1, gaps);
        out.rooms.push({ kind, x: t.x, z: t.z, y: y0 + (y0 === b + 0.7 ? 0.02 : 0), r: t.r - 0.4, h: yy1 - y0 - 0.05, door: (gaps[0] || [0])[0] });
        // slabs: floor (ground floors sit on the plinth) and ceiling
        if (y0 > b + 1) B.cyl(M.floorGloss, t.x, y0 - 0.35, t.z, t.r - 0.05, t.r - 0.05, 0.35, { seg: 48, uv: false });
        else B.cyl(M.floorGloss, t.x, y0 - 0.02, t.z, t.r - 0.1, t.r - 0.1, 0.04, { seg: 48, uv: false, collide: false });
        B.cyl(M.white, t.x, yy1, t.z, t.r - 0.05, t.r - 0.05, 0.35, { seg: 48 });
        if (y0 < b + 1) for (const [a] of gaps) {
          // steps up from the ground to the plinth
          for (let st = 0; st < 4; st++) {
            const topY = b + 0.7 * (1 - (st + 1) / 5);
            const rr = t.r + 1.15 + st * 0.42 + 0.21;
            B.box(M.white, t.x + Math.cos(a) * rr, (b - 0.3 + topY) / 2, t.z + Math.sin(a) * rr, 0.44, topY - b + 0.3, 2.8, { ry: -a });
          }
        }
      } else {
        B.cyl(M.glassTint, t.x, y0, t.z, t.r, t.r, yy1 - y0, { seg: 48, open: true, uv: false, shadow: false, collide: false });
        B.cyl(M.pearl, t.x, y0, t.z, t.r * 0.42, t.r * 0.42, yy1 - y0, { seg: 24, collide: false });
        collisionCylinder(B, t.x, y0, t.z, t.r, yy1 - y0 + 0.1);
      }
    }
    // decorative bands every 4 m; open where they cross a doorway (one ran across the sky lounge's
    // entrance at knee height)
    for (let y = 4; y < t.h; y += 4) {
      const yb = b + 0.7 + y - 0.18;
      const room = bands.find(([y0, y1, kind]) => kind && yb + 0.36 > y0 && yb < y1);
      B.band(M.white, t.x, t.z, t.r + 0.12, yb, yb + 0.36, room ? room[3].map(([a, h]) => [a, h + 0.04]) : [], { seg: 48 });
    }
    // vertical aqua fins (none across a doorway)
    const allGaps = bands.flatMap(([, , kind, gaps]) => (kind ? gaps : []));
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU + k;
      if (allGaps.some(([g]) => Math.abs(angDiff(a, g)) < 0.32)) continue;
      B.box(M.aqua, t.x + Math.cos(a) * (t.r + 0.1), b + 0.7 + t.h / 2, t.z + Math.sin(a) * (t.r + 0.1), 0.25, t.h, 0.6, { ry: -a, collide: false });
    }
    // crown + roof garden rim
    B.cyl(M.white, t.x, top, t.z, t.r + 0.8, t.r + 0.1, 1.4, { seg: 48, collide: false });
    B.add(new THREE.TorusGeometry(t.r + 0.9, 0.18, 8, 64).rotateX(Math.PI / 2).translate(t.x, top + 1.5, t.z), M.aqua, null, { collide: false });
    out.treeSpots.push({ x: t.x, z: t.z, y: top + 1.4, kind: 'roof', s: t.r / 10 });
    B.ringDeck(M, M.deck, t.x, t.z, t.r, ringOut(t), L1, { gaps: gaps1[k] });
    B.ringDeck(M, M.deck, t.x, t.z, t.r, ringOut(t), L2, { gaps: gaps2[k] });
    // lamps: glass globes on the handrail (pendants used to hang over the deck from nothing)
    for (const [L, gaps, a] of [[L1, gaps1[k], 0], [L2, gaps2[k], Math.PI]]) {
      let la = a;
      for (let tries = 0; tries < 12 && gaps.some(([g, h]) => Math.abs(angDiff(la, g)) < h + 0.12); tries++) la += 0.3;
      out.lamps.push({ x: t.x + Math.cos(la) * (ringOut(t) - 0.1), y: L + 1.15, z: t.z + Math.sin(la) * (ringOut(t) - 0.1), kind: 'ring', color: 0x9fe8ff, small: true, fixture: 'post' });
    }
  });
  // the hub: a round glass-floored platform on a single white column
  const hb = SKY.hub;
  B.ringDeck(M, M.deck, hb.x, hb.z, 2.2, hb.r, L2, { gaps: hubGaps });
  B.add(new THREE.CircleGeometry(2.2, 32).rotateX(-Math.PI / 2).translate(hb.x, L2 + 0.01, hb.z), M.glassTint, null, { uv: false });
  B.cyl(M.white, hb.x, b, hb.z, 0.9, 1.3, L2 - b - 0.3, { seg: 24 });
  out.plantSpots.push({ kind: 'bench', x: hb.x + 3.5, z: hb.z, y: L2, ry: Math.PI / 2 });
  out.plantSpots.push({ kind: 'bench', x: hb.x - 3.5, z: hb.z, y: L2, ry: -Math.PI / 2 });
  {
    // the sign stands on two posts beside the ramp's foot, facing the way in
    const ha = Math.atan2(out.helixStart.z - H.z, out.helixStart.x - H.x) - 0.25, hr = rOut + 1.6;
    out.signs.push({ x: H.x + Math.cos(ha) * hr, y: b + 1.5, z: H.z + Math.sin(ha) * hr, ry: -ha + Math.PI / 2, w: 1.4, h: 0.8, kind: 'skywalk', ground: b });
  }
}

function collisionCylinder(B, x, y, z, r, h) {
  if (B.col) B.col.addCylinder(x, y, z, r, h, 24);
}

// ── biodome ─────────────────────────────────────────────────────────────────
function dome(B, out, ctx) {
  const { x, z, y, R, sink, door } = DOME;
  const cy = y - sink;
  const ico = new THREE.IcosahedronGeometry(R, 4).toNonIndexed();
  const p = ico.attributes.position;
  const glass = [], edges = new Map();
  const groundR = Math.sqrt(R * R - sink * sink);
  const doorHalf = 0.2, doorTop = 6.5;
  for (let i = 0; i < p.count; i += 3) {
    const v = [0, 1, 2].map((k) => new THREE.Vector3(p.getX(i + k), p.getY(i + k), p.getZ(i + k)));
    const c = v[0].clone().add(v[1]).add(v[2]).divideScalar(3);
    if (c.y < sink + 0.6) continue;  // below ground (relative to the sphere centre)
    const ang = Math.atan2(c.z, c.x);
    if (Math.abs(angDiff(ang, door)) < doorHalf && c.y - sink < doorTop) continue; // the doorway
    glass.push(...v.map((q) => [q.x + x, q.y + cy, q.z + z]).flat());
    for (let e = 0; e < 3; e++) {
      const a = v[e], b2 = v[(e + 1) % 3];
      const key = [a, b2].map((q) => `${q.x.toFixed(2)},${q.y.toFixed(2)},${q.z.toFixed(2)}`).sort().join('|');
      if (!edges.has(key)) edges.set(key, [a.clone(), b2.clone()]);
    }
  }
  const gg = new THREE.BufferGeometry();
  gg.setAttribute('position', new THREE.Float32BufferAttribute(glass, 3));
  gg.computeVertexNormals();
  B.add(gg, M.glass, null, { uv: false, shadow: false });
  // struts (instanced)
  const strut = new THREE.CylinderGeometry(0.09, 0.09, 1, 6, 1);
  strut.translate(0, 0.5, 0);
  const inst = new THREE.InstancedMesh(strut, M.white, edges.size);
  let k = 0;
  const m4 = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion();
  for (const [a, b2] of edges.values()) {
    if (a.y < sink - 0.2 && b2.y < sink - 0.2) continue;
    const d = b2.clone().sub(a);
    q.setFromUnitVectors(up, d.clone().normalize());
    m4.compose(new THREE.Vector3(a.x + x, a.y + cy, a.z + z), q, new THREE.Vector3(1, d.length(), 1));
    inst.setMatrixAt(k++, m4);
  }
  inst.count = k;
  inst.castShadow = true; inst.receiveShadow = true;
  out.extras.add(inst);
  // base ring wall (with the door gap)
  const seg = 96;
  for (let i = 0; i < seg; i++) {
    const a = (i + 0.5) / seg * TAU;
    if (Math.abs(angDiff(a, door)) < doorHalf + 0.03) continue;
    const r = groundR - 0.2;
    B.box(M.white, x + Math.cos(a) * r, y + 0.6, z + Math.sin(a) * r, 0.5, 1.6, (TAU * r) / seg + 0.05, { ry: -a });
  }
  // glass vestibule at the door
  const dx = Math.cos(door), dz = Math.sin(door);
  const vx = x + dx * (groundR + 2), vz = z + dz * (groundR + 2);
  const ry = -door;
  B.box(M.white, vx, y + 0.05, vz, 7, 0.3, 4.6, { ry });
  B.box(M.white, vx, y + 4.2, vz, 7.4, 0.35, 5.0, { ry, collide: false });
  for (const s of [-1, 1]) {
    const ox = -dz * 2.25 * s, oz = dx * 2.25 * s;
    B.box(M.glass, vx + ox, y + 2.1, vz + oz, 7, 4, 0.06, { ry, uv: false, shadow: false });
    for (const t of [-3.4, 0, 3.4]) B.box(M.chrome, vx + ox + dx * t, y + 2.1, vz + oz + dz * t, 0.12, 4, 0.12, { ry, collide: false });
  }
  out.signs.push({ x: vx + dx * 3.6, y: y + 4.7, z: vz + dz * 3.6, ry: -door + Math.PI / 2, w: 3, h: 0.7, kind: 'biodome' });

  // inside: central column with a helical ramp to the beacon platform
  const top = y + DOME.platformY;
  B.cyl(M.white, x, y, z, 2.2, 2.6, DOME.platformY - 0.3, { seg: 32 });
  // the ramp arrives on a landing that opens onto the platform (it used to stop short beside it,
  // a cut-off slab next to a gap in the platform's railing)
  const aTop = door + Math.PI * 0.5, land = 0.6;
  B.ringDeck(M, M.deck, x, z, 2.2, 7.5, top, { gaps: [[aTop + land / 2, land / 2 + 0.02]] });
  B.add(new THREE.CircleGeometry(2.2, 32).rotateX(-Math.PI / 2).translate(x, top + 0.005, z), M.white, null, {});
  B.helix(M, M.deck, x, z, 7.6, 10.6, aTop - TAU * 1.75, y + 0.05, top, 1.75, {});
  B.landing(M, M.deck, x, z, 7.45, 10.6, aTop, aTop + land, top);
  // pond with koi
  const px = x - dz * 16 + dx * -4, pz = z + dx * 16 + dz * -4;
  const pond = new THREE.LatheGeometry([new THREE.Vector2(0, -0.8), new THREE.Vector2(6.2, -0.8), new THREE.Vector2(6.6, 0.25), new THREE.Vector2(7.2, 0.35), new THREE.Vector2(7.2, 0.0)], 64);
  B.geo(pond, M.pool, px, y, pz, { collide: false });
  out.pools = out.pools || [];
  out.pools.push({ x: px, y: y + 0.12, z: pz, r: 6.6, koi: true });
  out.domeInside = { x, z, y, r: groundR - 4, pond: { x: px, z: pz } };
  out.domeTopY = top;
  out.sounds.push({ name: 'amb_jungle', x, y: y + 4, z, ref: 10, max: 55 });
  out.sounds.push({ name: 'amb_fountain', x: px, y: y + 1, z: pz, ref: 3, max: 25, vol: 0.5 });
  // misting nozzles ring: lamps for the night
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU;
    out.lamps.push({ x: x + Math.cos(a) * (groundR - 3), y: y + 1.2, z: z + Math.sin(a) * (groundR - 3), kind: 'dome', color: 0x9fffd8 });
  }
}

// ── the spire ───────────────────────────────────────────────────────────────
function spire(B, out) {
  const { x, z, y, h } = SPIRE;
  B.cyl(M.marble, x, y - 0.6, z, 18, 18.5, 0.9, { seg: 96 });
  B.add(new THREE.RingGeometry(16.6, 17.2, 96).rotateX(-Math.PI / 2).translate(x, y + 0.305, z), M.aqua, null, { collide: false });
  const rAt = (yy) => 5 - 3.8 * (yy / h);
  // the needle: stacked tapered segments, glass bands between white
  for (let s = 0; s < 24; s++) {
    const y0 = s * 5, y1 = y0 + 5;
    const mat = s % 2 === 0 ? M.white : M.glassTint;
    B.cyl(mat, x, y + 0.3 + y0, z, rAt(y1), rAt(y0), 5, { seg: 40, collide: s < 8, uv: mat === M.glassTint ? false : 3, shadow: mat !== M.glassTint });
  }
  // halos
  const halo = (yy, r, th) => B.add(new THREE.TorusGeometry(r, th, 12, 96).rotateX(Math.PI / 2).translate(x, y + yy, z), M.emissiveCool, null, { collide: false });
  halo(SPIRE.rampTop + 6, 7.5, 0.2); halo(70, 5.5, 0.15); halo(108, 3.2, 0.12);
  out.spireHalos = [SPIRE.rampTop + 6, 70, 108];
  // helix ramp up to the beacon platform
  const top = y + SPIRE.rampTop;
  const a0 = Math.PI * 0.5;
  B.helix(M, M.deck, x, z, 6.2, 9.4, a0 - TAU * 2.5, y + 0.3, top, 2.5, {
    skipInner: (i, pt) => Math.abs(pt[1] - top) < 1.4,
  });
  B.ringDeck(M, M.deck, x, z, rAt(SPIRE.rampTop), 6.1, top, { rail: false });
  B.ringDeck(M, M.deck, x, z, 9.5, 12, top, {});
  // the platform's glass ring lies right over the ramp's band: leave it open above the ramp's last
  // 80 degrees, where the ramp climbs the final 2.7 m (the ring was a solid ceiling there, and the
  // player hit it and was thrown off the ramp)
  const open = 1.4;
  // the glass ring and its under-structure, minus the opening (ring angles: geometry theta = -world angle)
  B.add(new THREE.RingGeometry(6.1, 9.5, 64, 1, -(a0 + TAU - open), TAU - open).rotateX(-Math.PI / 2).translate(x, top + 0.002, z), M.glassTint, null, { uv: false });
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * TAU;
    if (angDiff(a, a0) < 0.25 && angDiff(a, a0) > -open - 0.25) continue;   // nothing hangs into the opening
    B.box(M.white, x + Math.cos(a) * 7.8, top - 0.17, z + Math.sin(a) * 7.8, 3.6, 0.34, 1.4, { ry: -a });
  }
  // a rail along the opening's far edge (where the ramp comes up under the floor)
  B.railing([[x + Math.cos(a0 - open) * 6.2, top, z + Math.sin(a0 - open) * 6.2], [x + Math.cos(a0 - open) * 9.4, top, z + Math.sin(a0 - open) * 9.4]], 0, M);
  const arcPts = (rr, from, to) => { const p = []; for (let i = 0; i <= 16; i++) { const a = from + (to - from) * i / 16; p.push([x + Math.cos(a) * rr, top, z + Math.sin(a) * rr]); } return p; };
  B.railing(arcPts(6.15, a0 - open, a0), 0, M);          // inner edge (it doubles as the ramp's inner rail at the top)
  B.railing(arcPts(9.45, a0 - open, a0 - 0.4), 0, M);    // outer edge, until the ramp's own rail reaches the floor
  // the beacon stands on the platform's glass ring, opposite the ramp's arrival (it was at the
  // centre, inside the needle's wall, where nobody could reach it)
  const ba = a0 + Math.PI;
  out.spireTop = { x, z, y: top, bx: x + Math.cos(ba) * 7.8, bz: z + Math.sin(ba) * 7.8 };
  // waymarker lamps up the ramp
  for (let i = 0; i < 10; i++) {
    const t = i / 10;
    const a = a0 - TAU * 2.5 + t * TAU * 2.5;
    out.lamps.push({ x: x + Math.cos(a) * 9.2, y: y + 0.3 + t * SPIRE.rampTop + 1.2, z: z + Math.sin(a) * 9.2, kind: 'spire', color: 0x9fe8ff });
  }
}

// ── amphitheatre ────────────────────────────────────────────────────────────
function amphitheatre(B, out) {
  const { x, z, y, face } = AMPHI;
  // stage toward the sea, seats rising inland
  const sx = x + Math.cos(face) * 10, sz = z + Math.sin(face) * 10;
  B.cyl(M.white, sx, y - 0.4, sz, 8, 8.4, 1.4, { seg: 64 });
  // shell canopy (quarter sphere) behind the stage
  const shell = new THREE.SphereGeometry(9, 48, 24, 0, Math.PI, 0, Math.PI / 2);
  B.geo(shell, M.white, sx + Math.cos(face) * 4, y + 0.9, sz + Math.sin(face) * 4, { ry: -face - Math.PI / 2, collide: true });
  // seating tiers: solid curved blocks with closed ends (they were open-ended cylinder wedges: seen
  // from the side, a row of paper-thin standing planes)
  for (let tier = 0; tier < 9; tier++) {
    const r0 = 12 + tier * 2.1, hgt = 0.45 * (tier + 1);
    const start = face + Math.PI - 1.2, len = 2.4;
    const sh = new THREE.Shape();
    const n = 40;
    for (let i = 0; i <= n; i++) { const a = start + len * i / n; const px = Math.cos(a) * (r0 + 2.1), pz = Math.sin(a) * (r0 + 2.1); if (i === 0) sh.moveTo(px, -pz); else sh.lineTo(px, -pz); }
    for (let i = n; i >= 0; i--) { const a = start + len * i / n; sh.lineTo(Math.cos(a) * r0, -Math.sin(a) * r0); }
    const g = new THREE.ExtrudeGeometry(sh, { depth: hgt, bevelEnabled: false, curveSegments: 1 });
    g.rotateX(-Math.PI / 2);   // shape (x, -z) -> world (x, z), extruded up
    B.geo(g, tier % 2 ? M.marble : M.white, x, y - 0.05, z, { uv: 3 });
  }
  out.amphiStage = { x: sx, z: sz, y: y + 1.0 };
  out.lamps.push({ x: sx, y: y + 6, z: sz, kind: 'stage', color: 0xffe9c4 });
}

// ── lagoon pier ─────────────────────────────────────────────────────────────
function pier(B, out, terrain) {
  const deckY = 1.35;
  const route = [[188, 250], [211, 276], [232, 300], [254, 323], [275, 345], [297, 365], [318, 384]];
  // reach back to dry sand: walk from the first post away from the sea until the beach is above
  // the deck, so the pier can be walked onto (it used to start in the water)
  {
    const [ax, az] = route[0], [bx, bz] = route[1];
    const l = Math.hypot(ax - bx, az - bz), dx = (ax - bx) / l, dz = (az - bz) / l;
    let d = 0;
    while (d < 80 && terrain.height(ax + dx * d, az + dz * d) < deckY + 0.15) d += 1;
    if (d > 0) route.unshift([ax + dx * (d + 3), az + dz * (d + 3)]);
  }
  const pts = [];
  for (let i = 0; i < route.length - 1; i++) {
    const [ax, az] = route[i], [bx, bz] = route[i + 1];
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 2.5);
    for (let s = 0; s < n; s++) pts.push([ax + (bx - ax) * s / n, Math.max(deckY, terrain.height(ax + (bx - ax) * s / n, az + (bz - az) * s / n) + 0.25), az + (bz - az) * s / n]);
  }
  pts.push([318, deckY, 384]);
  B.deck(M.wood, pts, 3.4, 0.25, { uv: 2.5 });
  const PLAT = [[232, 300, 7], [318, 384, 8]];
  const nearPlatform = (p) => Math.hypot(p[0] - 232, p[2] - 300) < 7.5 || Math.hypot(p[0] - 318, p[2] - 384) < 8.5;
  // railings run right up to the platforms' ring railings (they stopped 0.5-1 m short, leaving open
  // corners over the water): a finer path, cut only where the rail itself would be on a platform
  const fine = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.5));
    for (let k = 0; k < n; k++) fine.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, a[2] + (b[2] - a[2]) * k / n]);
  }
  fine.push(pts[pts.length - 1]);
  const onPlatform = (p) => PLAT.some(([cx, cz, r]) => Math.hypot(p[0] - cx, p[2] - cz) < Math.sqrt((r - 0.12) ** 2 - 1.6 ** 2));
  const startD = Math.hypot(pts[2][0] - pts[0][0], pts[2][2] - pts[0][2]);
  const fromStart = (p) => Math.hypot(p[0] - pts[0][0], p[2] - pts[0][2]);
  B.railing(fine, 1.6, M, { skip: (i, p) => onPlatform(p) || fromStart(p) < startD });
  B.railing(fine, -1.6, M, { skip: (i, p) => onPlatform(p) || fromStart(p) < startD });
  for (let i = 0; i < pts.length; i += 2) {
    const p = pts[i];
    for (const s of [-1.5, 1.5]) {
      const a = pts[Math.min(i + 1, pts.length - 1)], b = pts[Math.max(i - 1, 0)];
      const dx = a[0] - b[0], dz = a[2] - b[2], l = Math.hypot(dx, dz) || 1;
      const px = p[0] - dz / l * s, pz = p[2] + dx / l * s;
      const g = terrain.height(px, pz);
      if (g < deckY - 0.3) B.cyl(M.white, px, g - 0.5, pz, 0.16, 0.18, deckY - g + 0.25, { seg: 10, collide: false });
    }
  }
  // round platforms: mid (deck chairs) and the end (beacon)
  for (const [cx, cz, r] of [[232, 300, 7], [318, 384, 8]]) {
    B.cyl(M.wood, cx, deckY - 0.25, cz, r, r, 0.25, { seg: 48, uv: 2.5 });
    const ang = Math.atan2(cz - 345, cx - 275);
    const angIn = Math.atan2(276 - cz, 211 - cx);
    // openings exactly as wide as the pier (its railings meet the ring), plus two swim ladders
    const ph = Math.asin(1.62 / (r - 0.1));
    const conns = cx === 232 ? [Math.atan2(276 - 300, 211 - 232), Math.atan2(323 - 300, 254 - 232)] : [Math.atan2(365 - 384, 297 - 318)];
    const gaps = conns.map((a) => [a, ph]);
    const ladderAt = [conns[0] + Math.PI / 2, conns[0] - Math.PI / 2];
    const lh = Math.asin(0.42 / (r - 0.1));
    for (const a of ladderAt) { gaps.push([a, lh]); ladder(B, out, cx, cz, r, a, deckY); }
    const NR = 192, ring = [];
    for (let i = 0; i <= NR; i++) { const a = i / NR * TAU; ring.push([cx + Math.cos(a) * (r - 0.1), deckY, cz + Math.sin(a) * (r - 0.1)]); }
    B.railing(ring, 0, M, { skip: (i) => gaps.some(([g, h]) => Math.abs(angDiff((i + 0.5) / NR * TAU, g)) < h) });
    for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; B.cyl(M.white, cx + Math.cos(a) * (r - 0.6), -6, cz + Math.sin(a) * (r - 0.6), 0.2, 0.22, deckY + 6 - 0.25, { seg: 10, collide: false }); }
    void ang; void angIn;
  }
  out.plantSpots.push({ kind: 'deckchair', x: 229, z: 297, y: deckY, ry: 0.8 });
  out.plantSpots.push({ kind: 'deckchair', x: 235, z: 303, y: deckY, ry: 0.8 + Math.PI });
  // beach: chairs, parasols, a kiosk
  for (let i = 0; i < 7; i++) {
    const bx = 150 + i * 7 + (i % 2) * 2, bz = 222 + i * 4.5;
    const g = terrain.height(bx, bz);
    const clear = pts.every((p) => Math.hypot(p[0] - bx, p[2] - bz) > 5);   // keep the pier's walk-on clear
    if (g > 0.6 && clear) out.plantSpots.push({ kind: 'deckchair', x: bx, z: bz, y: g, ry: 0.9 + (i % 3) * 0.2 });
  }
  const kx = 158, kz = 214, kg = terrain.height(kx, kz);
  B.cyl(M.white, kx, kg - 0.3, kz, 3.2, 3.4, 0.6, { seg: 40 });
  B.cyl(M.white, kx, kg + 0.3, kz, 2.6, 2.6, 1.1, { seg: 40 });
  B.cyl(M.aqua, kx, kg + 3.0, kz, 0.4, 4.2, 0.9, { seg: 40, collide: false });
  for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; B.cyl(M.chrome, kx + Math.cos(a) * 2.9, kg + 0.3, kz + Math.sin(a) * 2.9, 0.06, 0.06, 2.7, { seg: 8, collide: false }); }
  out.signs.push({ x: kx + 2.7, y: kg + 1.0, z: kz + 0.2, ry: Math.PI / 2, w: 1.2, h: 0.5, kind: 'kiosk' });
  out.lamps.push({ x: kx, y: kg + 2.7, z: kz, kind: 'kiosk', color: 0xfff0d0 });
  // lamps: glass globes on the handrail, alternating sides (they used to hang over the walkway)
  for (let i = 1, k = 0; i < pts.length - 1; i += 6, k++) {
    const a = pts[i - 1], c = pts[i + 1], dx = c[0] - a[0], dz = c[2] - a[2], l = Math.hypot(dx, dz) || 1, sd = k % 2 ? 1.6 : -1.6;
    if (nearPlatform(pts[i])) continue;
    out.lamps.push({ x: pts[i][0] - dz / l * sd, y: pts[i][1] + 1.1, z: pts[i][2] + dx / l * sd, kind: 'pier', color: 0xffe0b0, small: true, fixture: 'post' });
  }
  out.pier = { pts, deckY };
  out.sounds.push({ name: 'amb_seagulls', x: 260, y: 8, z: 330, ref: 30, max: 160 });
}

/** A chrome swim ladder over the edge of a round deck (centre cx, cz, radius r) at angle a. */
function ladder(B, out, cx, cz, r, a, deckY) {
  const ox = Math.cos(a), oz = Math.sin(a), tx = -oz, tz = ox;
  const P = (rr, y, side) => new THREE.Vector3(cx + ox * rr + tx * side, y, cz + oz * rr + tz * side);
  for (const side of [-0.32, 0.32]) {
    // a handle that rises from the deck, arches over the edge and runs down into the water
    const c = new THREE.CatmullRomCurve3([P(r - 0.45, deckY, side), P(r - 0.42, deckY + 0.75, side), P(r - 0.15, deckY + 1.0, side), P(r + 0.12, deckY + 0.7, side), P(r + 0.18, deckY - 0.3, side), P(r + 0.18, -1.8, side)], false, 'centripetal');
    B.add(new THREE.TubeGeometry(c, 40, 0.028, 8, false), M.chrome, null, { collide: false, uv: false });
  }
  for (let y = deckY - 0.45; y > -1.7; y -= 0.32) {
    const g = new THREE.CylinderGeometry(0.02, 0.02, 0.64, 8).rotateZ(Math.PI / 2).rotateY(-a + Math.PI / 2);
    B.geo(g, M.chrome, cx + ox * (r + 0.18), y, cz + oz * (r + 0.18), { collide: false, uv: false });
  }
  out.ladders = out.ladders || [];
  out.ladders.push({ x: cx + ox * (r + 0.55), z: cz + oz * (r + 0.55), nx: ox, nz: oz, y0: -2.0, y1: deckY });
}

// ── highlands: cliff-top spa and the waterfall ──────────────────────────────
function highlands(B, out, terrain, ctx) {
  const zc = 290;
  // find the cliff edge: walk east from the plateau until the ground drops away
  let ex = 40;
  while (ex < 140 && terrain.height(ex, zc) > P.highlands.h - 3) ex += 0.5;
  const topY = P.highlands.h;
  let bx = ex;
  while (bx < 160 && terrain.height(bx, zc) > 3) bx += 0.5;
  const botY = FALLS.surface;   // the falls land in their plunge pool (carved in terrainGen)
  out.waterfalls.push({ x: ex - 0.5, z: zc, top: topY + 0.4, bottom: botY, w: 12, out: Math.max(4, Math.min(FALLS.x - ex - 1, bx - ex)) });
  out.sounds.push({ name: 'amb_waterfall', x: ex + 4, y: (topY + botY) / 2, z: zc, ref: 14, max: 160 });
  // a stream from a spring to the edge
  out.streams = [{ x0: ex - 34, x1: ex - 0.5, z: zc, y: topY - 0.25, w: 5 }];
  // spa deck north of the stream, at the edge
  const sx = ex - 9, sz = zc - 16;
  const sy = terrain.height(sx, sz);
  B.box(M.wood, sx, sy + 0.25, sz, 14, 0.5, 9, { uv: 2.5 });
  B.box(M.pool, sx + 1.5, sy + 0.3, sz + 0.5, 8, 0.1, 4.5, { collide: false });
  out.pools = out.pools || [];
  out.pools.push({ x: sx + 1.5, y: sy + 0.56, z: sz + 0.5, w: 8, d: 4.5, infinity: true });
  B.railing([[sx + 7, sy + 0.5, sz - 4.5], [sx + 7, sy + 0.5, sz + 4.5]], 0, M);
  // the glass railing along the cliff edge: it follows the edge (a straight line hovered in the air
  // where the edge bends back) and leaves a gap where the stream goes over
  const edge = [];
  for (let z = zc - 30; z <= zc + 22; z += 1.5) {
    let x = ex + 6;
    while (x > ex - 30 && terrain.height(x, z) < topY - 1.5) x -= 0.5;
    edge.push([x - 1.2, terrain.height(x - 1.2, z), z]);
  }
  for (let i = 1; i < edge.length - 1; i++) edge[i][0] = (edge[i - 1][0] + edge[i][0] * 2 + edge[i + 1][0]) / 4;
  B.railing(edge, 0, M, { skip: (i, p) => Math.abs(p[2] - zc) < 4.5 || Math.abs(p[1] - topY) > 2 });
  for (const dz of [-2.5, 0, 2.5]) out.plantSpots.push({ kind: 'deckchair', x: sx - 4.5, z: sz + dz, y: sy + 0.5, ry: Math.PI / 2 });
  out.lamps.push({ x: sx - 6, y: sy + 2.5, z: sz - 4, kind: 'spa', color: 0xbff4ff });
  out.cliff = { ex, zc, topY, botY };
  // the pool at the foot of the falls
  out.pools.push({ x: FALLS.x, y: FALLS.surface, z: FALLS.z, r: FALLS.r + 1.5, natural: true, falls: true });
  void ctx;
}

// ── creek bridges ───────────────────────────────────────────────────────────
function bridges(B, out, terrain) {
  // where walkways cross the creek: build arched wooden bridges with glass rails
  const spans = [
    { a: [-330, -14], b: [-304, -16] },
    { a: [-334, 118], b: [-306, 124] },
  ];
  for (const s of spans) {
    const ya = terrain.height(...s.a), yb = terrain.height(...s.b);
    const n = 14, pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = s.a[0] + (s.b[0] - s.a[0]) * t, z = s.a[1] + (s.b[1] - s.a[1]) * t;
      pts.push([x, ya + (yb - ya) * t + Math.sin(t * Math.PI) * 1.6 + 0.2, z]);
    }
    B.deck(M.wood, pts, 3, 0.3, { uv: 2.5 });
    B.railing(pts, 1.4, M); B.railing(pts, -1.4, M);
    const mid = pts[n >> 1], a = pts[(n >> 1) - 1], c = pts[(n >> 1) + 1];
    const dx = c[0] - a[0], dz = c[2] - a[2], l = Math.hypot(dx, dz) || 1;
    for (const sd of [1.4, -1.4]) out.lamps.push({ x: mid[0] - dz / l * sd, y: mid[1] + 1.1, z: mid[2] + dx / l * sd, kind: 'bridge', color: 0xffe0b0, small: true, fixture: 'post' });
  }
}

// ── monorail ────────────────────────────────────────────────────────────────
function monorail(B, out, terrain, ctx) {
  const curve = new THREE.CatmullRomCurve3(MONORAIL.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
  const N = 600;
  const pts = curve.getSpacedPoints(N);
  let ys = pts.map((p) => Math.max(terrain.height(p.x, p.z) + 9, 24));
  for (let pass = 0; pass < 30; pass++) ys = ys.map((y, i) => (ys[(i - 1 + N) % N] + y * 2 + ys[(i + 1) % N]) / 4);
  ys = ys.map((y, i) => Math.max(y, terrain.height(pts[i].x, pts[i].z) + 7));
  const track = pts.map((p, i) => [p.x, ys[i], p.z]);
  B.deck(M.white, track, 1.4, 1.1, { collide: false });
  B.deck(M.chrome, track.map(([x, y, z]) => [x, y + 0.12, z]), 0.5, 0.12, { collide: false });
  const total = curve.getLength();
  const every = Math.round(N / (total / 28));
  for (let i = 0; i < N; i += every) {
    const [x, y, z] = track[i];
    const g = terrain.height(x, z);
    if (g < -2) continue;
    B.cyl(M.white, x, g - 0.5, z, 0.55, 0.8, y - g - 0.6, { seg: 16 });
    B.box(M.white, x, y - 1.25, z, 2.2, 0.5, 1.2, { collide: false });
  }
  out.monorail = { curve, track, length: total };
  void ctx;
}

export { register };
