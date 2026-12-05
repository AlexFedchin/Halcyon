// Trees, palms, bushes, ferns, rocks: Sketchfab models split into variants, scattered by zone
// rules over the terrain and drawn as instanced meshes grouped in spatial cells (so the GPU
// skips cells behind the camera or far away). Leaves sway in the wind.
import * as THREE from 'three';
import { loadGLB, extractVariants, scaleVariant } from '../core/assets.js';
import { register, addWind, registerTree } from '../render/materials.js';
import { PLACES, WORLD, PATHS } from './map.js';
import { rng, makeNoise, smooth } from '../core/noise.js';
import { polyDist } from './terrainGen.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const CELL = 120;

function fixFoliage(mat, { h, amp, flutter, wind = true }) {
  if (mat.userData.fixed) return mat;
  mat.userData.fixed = true;
  if (mat.transparent || mat.alphaTest > 0 || (mat.map && /leaf|leav|palm|fern|bush|grass|foli|plant|monstera|banana|mat\.1|phong/i.test(mat.name + ' ' + (mat.map.name || '')))) {
    mat.alphaTest = Math.max(mat.alphaTest, 0.45);
    mat.transparent = false;
    mat.depthWrite = true;
    mat.side = THREE.DoubleSide;
    mat.shadowSide = THREE.DoubleSide;
    mat.alphaToCoverage = true;
    if (wind) addWind(mat, { h, amp, flutter });
  }
  if (mat.roughness !== undefined) mat.roughness = Math.max(mat.roughness, 0.55);
  mat.envMapIntensity = 0.8;
  register(mat);
  return mat;
}

/** Split a variant's geometry into clusters by triangle centroid x (for packs merged into one mesh). */
function splitByX(v, cuts) {
  const out = cuts.map(() => []);
  out.push([]);
  for (const p of v.parts) {
    const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry;
    const pos = g.attributes.position;
    const buckets = out.map(() => []);
    for (let t = 0; t < pos.count; t += 3) {
      const cx = (pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2)) / 3;
      let b = cuts.findIndex((c) => cx < c);
      if (b < 0) b = cuts.length;
      buckets[b].push(t);
    }
    buckets.forEach((tris, b) => {
      if (!tris.length) return;
      const ng = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(g.attributes)) {
        const arr = new attr.array.constructor(tris.length * 3 * attr.itemSize);
        tris.forEach((t, k) => { for (let q = 0; q < 3; q++) for (let c = 0; c < attr.itemSize; c++) arr[(k * 3 + q) * attr.itemSize + c] = attr.array[(t + q) * attr.itemSize + c]; });
        ng.setAttribute(name, new THREE.BufferAttribute(arr, attr.itemSize, attr.normalized));
      }
      out[b].push({ geometry: ng, material: p.material });
    });
  }
  return out.filter((parts) => parts.length).map((parts, k) => {
    const box = new THREE.Box3();
    for (const p of parts) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); }
    const c = new THREE.Vector3(); box.getCenter(c);
    for (const p of parts) { p.geometry.translate(-c.x, -box.min.y, -c.z); p.geometry.computeBoundingSphere(); }
    const size = new THREE.Vector3(); box.getSize(size);
    return { name: v.name + '_' + k, parts, height: size.y, radius: Math.max(size.x, size.z) / 2, size };
  });
}

export async function loadFloraKinds() {
  const [palms, coconut, tropical, trees, dead, bush, fern, foliage, rocks, lily, cliff] = await Promise.all(
    ['palms', 'coconut', 'tropical', 'trees', 'deadoaks', 'grassbush', 'fern', 'foliage', 'rocks', 'lily', 'cliff'].map(loadGLB));
  const K = {};
  K.palm = extractVariants(palms, { exclude: ['Lit_0'], minSize: 0.5 }).filter((v) => v.height > 8);
  K.palm.forEach((v) => scaleVariant(v, 9 + v.height * 0.12));
  K.coconut = extractVariants(coconut, { whole: true }).map((v) => scaleVariant(v, 7.5));
  const trop = extractVariants(tropical);
  K.tpalm = trop.filter((v) => /Palm/.test(v.name));
  K.banana = trop.filter((v) => /Banana/.test(v.name));
  K.tfern = trop.filter((v) => /Fern/.test(v.name));
  K.tmonstera = trop.filter((v) => /Monstera/.test(v.name));
  const tv = extractVariants(trees);
  K.treeL = tv.filter((v) => /Large/.test(v.name)).map((v) => scaleVariant(v, 15 + Math.random() * 3));
  K.treeM = tv.filter((v) => /Medium/.test(v.name)).map((v) => scaleVariant(v, 10 + Math.random() * 2));
  K.treeB = tv.filter((v) => /Bush/.test(v.name)).map((v) => scaleVariant(v, 3.2));
  const dv = extractVariants(dead, { whole: true });
  K.dead = (dv.length ? splitByX(dv[0], [10, 30]) : []).map((v) => scaleVariant(v, 11 + Math.random() * 3));
  K.bush = extractVariants(bush).map((v) => scaleVariant(v, 0.5 + v.height / 145 * 0.9));
  K.fern = extractVariants(fern).map((v) => scaleVariant(v, 0.75));
  const fol = extractVariants(foliage);
  K.gfern = fol.filter((v) => /Fern/.test(v.name)).map((v) => scaleVariant(v, 0.9));
  K.dbush = fol.filter((v) => /DeadBush/.test(v.name)).map((v) => scaleVariant(v, 0.9 + v.height / 130 * 0.5));
  K.ggrass = fol.filter((v) => /Grass/.test(v.name)).map((v) => scaleVariant(v, 0.55));
  K.rock = extractVariants(rocks);
  K.lily = extractVariants(lily, { whole: true }).map((v) => scaleVariant(v, 1.15));
  K.cliff = extractVariants(cliff, { pick: (n) => n.isMesh && n.name === 'Object_5' });

  // material fixes (alpha-tested double-sided leaves, wind)
  const fix = (list, o) => list.forEach((v) => v.parts.forEach((p) => { p.material = fixFoliage(p.material, { ...o, h: Math.max(1, v.height) }); }));
  fix(K.palm, { amp: 0.12, flutter: 0.03 }); fix(K.coconut, { amp: 0.12, flutter: 0.03 });
  fix(K.tpalm, { amp: 0.15, flutter: 0.03 }); fix(K.banana, { amp: 0.12, flutter: 0.05 });
  fix(K.tfern, { amp: 0.1, flutter: 0.02 }); fix(K.tmonstera, { amp: 0.08, flutter: 0.02 });
  fix(K.treeL, { amp: 0.08, flutter: 0.035 }); fix(K.treeM, { amp: 0.1, flutter: 0.035 }); fix(K.treeB, { amp: 0.15, flutter: 0.03 });
  fix(K.dead, { amp: 0.05, flutter: 0.0, wind: false });
  fix(K.bush, { amp: 0.6, flutter: 0.02 }); fix(K.fern, { amp: 0.3, flutter: 0.02 }); fix(K.gfern, { amp: 0.3, flutter: 0.02 });
  fix(K.dbush, { amp: 0.2, flutter: 0.0 }); fix(K.ggrass, { amp: 0.5, flutter: 0.02 }); fix(K.lily, { amp: 0.02, flutter: 0.0, wind: false });
  for (const v of [...K.rock, ...K.cliff]) for (const p of v.parts) { register(p.material); p.material.envMapIntensity = 0.7; }
  // keep it affordable: drop the heaviest variants and trim near-duplicates
  const tris = (v) => v.parts.reduce((a, p) => a + (p.geometry.index ? p.geometry.index.count : p.geometry.attributes.position.count) / 3, 0);
  for (const k of ['treeL', 'treeM', 'treeB']) K[k] = K[k].filter((v) => tris(v) < 21000);
  if (!K.treeL.length) K.treeL = K.treeM;
  K.palm = K.palm.slice(0, 6); K.tfern = K.tfern.slice(0, 3);
  await makeLods(K);
  return K;
}

/** A cheap far version of every heavy part (shares the vertex buffers, only the index differs). */
async function makeLods(K) {
  await MeshoptSimplifier.ready;
  const seen = new Set();
  for (const list of Object.values(K)) for (const v of list) for (const p of v.parts) {
    if (seen.has(p)) continue;
    seen.add(p);
    let g = p.geometry;
    const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
    if (tris < 1200) { p.lod = g; continue; }
    if (!g.index) { g = mergeVertices(g, 1e-4); p.geometry = g; }
    const idx = new Uint32Array(g.index.array);
    const pa = g.attributes.position;
    const pos = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) { pos[i * 3] = pa.getX(i); pos[i * 3 + 1] = pa.getY(i); pos[i * 3 + 2] = pa.getZ(i); }
    const target = Math.min(idx.length, Math.max(240, Math.floor(idx.length * 0.12 / 3) * 3));
    let out;
    try { [out] = MeshoptSimplifier.simplifySloppy(idx.length % 3 ? idx.slice(0, idx.length - (idx.length % 3)) : idx, pos, 3, null, target, 0.03); } catch { p.lod = g; continue; }
    const lod = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(g.attributes)) lod.setAttribute(k, a);
    lod.setIndex(new THREE.BufferAttribute(out, 1));
    lod.boundingSphere = g.boundingSphere; lod.boundingBox = g.boundingBox;
    p.lod = out.length >= 3 ? lod : g;
  }
}

export class Flora {
  constructor(kinds, terrain, exclusions) {
    this.K = kinds;
    this.t = terrain;
    this.ex = exclusions;           // [{x, z, r}]
    this.inst = new Map();          // variant -> [{x,y,z,ry,s,stage}]
    this.group = new THREE.Group();
    this.group.name = 'flora';
    this.cells = [];
    this.colliders = [];            // {x,y,z,r,h} trunks and rocks
    this.r = rng(4242);
    this.nz = makeNoise(99);
  }

  okSpot(x, z, { minH = 0.8, maxSlope = 0.55, path = 4, built = true } = {}) {
    const t = this.t;
    const y = t.height(x, z);
    if (y < minH) return null;
    const n = t.normal(x, z);
    if (1 - n.y > maxSlope) return null;
    const s = t.splat(x, z);
    if (s.path > 0.05) return null;
    if (built && s.built > 0.5) return null;
    if (Math.abs(x) > WORLD.size / 2 - 20 || Math.abs(z) > WORLD.size / 2 - 20) return null;
    for (const e of this.ex) if ((x - e.x) ** 2 + (z - e.z) ** 2 < e.r * e.r) return null;
    if (path > 0) for (const p of PATHS) { if (polyDist(x, z, p.pts).d < p.w / 2 + path) return null; }
    return y;
  }

  put(list, x, y, z, s = 1, o = {}) {
    if (!list || !list.length) return;
    const v = list[Math.floor(this.r() * list.length)];
    if (!this.inst.has(v)) this.inst.set(v, []);
    this.inst.get(v).push({ x, y, z, ry: o.ry ?? this.r() * Math.PI * 2, s, stage: o.stage ?? 0 });
    if (o.collide) this.colliders.push({ x, y, z, r: o.collide * s, h: Math.min(v.height * s, 6) });
    return v;
  }

  scatterZone({ cx, cz, r, n, kinds, minH, maxSlope, scale = [0.8, 1.2], collide = 0, path = 4, density = null, stage = 0, built = true }) {
    let placed = 0, tries = 0;
    while (placed < n && tries < n * 30) {
      tries++;
      const a = this.r() * Math.PI * 2, d = Math.sqrt(this.r()) * r;
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      if (density && this.r() > density(x, z)) continue;
      const y = this.okSpot(x, z, { minH, maxSlope, path, built });
      if (y === null) continue;
      const s = scale[0] + this.r() * (scale[1] - scale[0]);
      const kind = typeof kinds === 'function' ? kinds(x, z) : kinds;
      this.put(kind, x, y - 0.1, z, s, { collide, stage });
      placed++;
    }
    return placed;
  }

  populate(structs) {
    const K = this.K, P = PLACES, nz = this.nz;
    const pick = (...lists) => lists.flat();
    // ── the grove: dense realistic woodland with ferns and boulders ──
    const groveDensity = (x, z) => smooth(-0.2, 0.35, nz.fbm(x / 80, z / 80, 3)) * 0.9 + 0.1;
    this.scatterZone({ cx: P.forest.x, cz: P.forest.z, r: 210, n: 230, kinds: pick(K.treeM, K.treeM, K.treeL), minH: 2, maxSlope: 0.5, scale: [0.85, 1.25], collide: 0.45, density: groveDensity, stage: 1 });
    this.scatterZone({ cx: P.forest.x, cz: P.forest.z, r: 220, n: 120, kinds: K.treeB, minH: 2, scale: [0.8, 1.4], density: groveDensity });
    this.scatterZone({ cx: P.forest.x, cz: P.forest.z, r: 220, n: 520, kinds: pick(K.gfern, K.fern, K.tfern), minH: 1.5, scale: [0.8, 1.6], path: 1.5, density: groveDensity });
    this.scatterZone({ cx: P.forest.x, cz: P.forest.z, r: 230, n: 60, kinds: K.rock, minH: 1, maxSlope: 0.8, scale: [0.8, 3.2], collide: 0.8, path: 2 });
    // ── spire slopes: sparse trees and lots of rock ──
    this.scatterZone({ cx: P.summit.x, cz: P.summit.z, r: 180, n: 90, kinds: pick(K.treeM, K.treeB), minH: 5, maxSlope: 0.6, scale: [0.7, 1.1], collide: 0.45, stage: 1 });
    this.scatterZone({ cx: P.summit.x, cz: P.summit.z, r: 190, n: 110, kinds: K.rock, minH: 5, maxSlope: 1, scale: [1, 4.5], collide: 0.9, path: 2 });
    // ── meadow: open, a few lone trees, tall grass clumps ──
    this.scatterZone({ cx: P.meadow.x, cz: P.meadow.z, r: 220, n: 22, kinds: pick(K.treeL, K.treeM), minH: 2, scale: [0.9, 1.3], collide: 0.5, stage: 1 });
    this.scatterZone({ cx: P.meadow.x, cz: P.meadow.z, r: 230, n: 700, kinds: pick(K.bush, K.ggrass), minH: 1.5, scale: [0.7, 1.4], path: 1, density: (x, z) => smooth(0.0, 0.5, nz.fbm(x / 40, z / 40, 3) + 0.2) });
    this.scatterZone({ cx: P.meadow.x, cz: P.meadow.z, r: 220, n: 14, kinds: K.rock, minH: 2, scale: [0.6, 1.8], collide: 0.7 });
    // ── skywalk gardens: palms and trees between the towers ──
    this.scatterZone({ cx: P.skywalk.x, cz: P.skywalk.z, r: 110, n: 46, kinds: pick(K.palm, K.treeM), minH: 10, scale: [0.85, 1.1], collide: 0.4, built: true, stage: 1 });
    this.scatterZone({ cx: P.skywalk.x, cz: P.skywalk.z, r: 110, n: 140, kinds: pick(K.banana, K.tfern, K.bush), minH: 10, scale: [0.8, 1.3], path: 1.5 });
    // ── highlands ──
    this.scatterZone({ cx: P.highlands.x, cz: P.highlands.z, r: 110, n: 46, kinds: pick(K.treeM, K.treeL, K.treeB), minH: 25, scale: [0.85, 1.2], collide: 0.45, stage: 1 });
    this.scatterZone({ cx: P.highlands.x, cz: P.highlands.z, r: 120, n: 40, kinds: K.rock, minH: 20, maxSlope: 1, scale: [0.8, 3], collide: 0.8 });
    this.scatterZone({ cx: P.highlands.x, cz: P.highlands.z, r: 110, n: 180, kinds: pick(K.fern, K.gfern, K.bush), minH: 25, scale: [0.8, 1.4], path: 1.5 });
    // ── lagoon shore and beaches: palms ──
    this.scatterZone({ cx: P.lagoon.x, cz: P.lagoon.z, r: 190, n: 110, kinds: pick(K.palm, K.coconut, K.tpalm), minH: 1.2, maxSlope: 0.5, scale: [0.8, 1.2], collide: 0.3, density: (x, z) => { const y = this.t.height(x, z); return y < 9 ? 1 : 0.1; } });
    this.scatterZone({ cx: P.lagoon.x, cz: P.lagoon.z, r: 190, n: 120, kinds: pick(K.banana, K.tfern, K.tmonstera), minH: 2, scale: [0.8, 1.3], path: 1.5 });
    // ── coastline all around: palms on the sand ──
    for (let i = 0; i < 600 && this.coast < 170; i++) {
      const a = this.r() * Math.PI * 2, d = 380 + this.r() * 220;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      const y = this.okSpot(x, z, { minH: 1.4, maxSlope: 0.45 });
      if (y === null || y > 7) continue;
      this.put(pick(K.palm, K.coconut), x, y - 0.1, z, 0.8 + this.r() * 0.4, { collide: 0.3 });
      this.coast = (this.coast || 0) + 1;
    }
    // ── walkway palms: alternating sides ──
    for (const p of PATHS) {
      if (!p.samples) continue;
      for (let i = 6; i < p.samples.length - 4; i += 9) {
        const [x, y, z] = p.samples[i];
        const [x2, , z2] = p.samples[i + 1];
        const dx = x2 - x, dz = z2 - z, l = Math.hypot(dx, dz) || 1;
        const side = (i / 9) % 2 ? 1 : -1;
        const px = x - dz / l * (p.w / 2 + 2.5) * side, pz = z + dx / l * (p.w / 2 + 2.5) * side;
        const yy = this.okSpot(px, pz, { path: 0.5, maxSlope: 0.6 });
        if (yy === null) continue;
        const inGrove = Math.hypot(px - P.forest.x, pz - P.forest.z) < 220;
        this.put(inGrove ? K.treeM : pick(K.palm, K.coconut), px, yy - 0.1, pz, 0.85 + this.r() * 0.25, { collide: 0.35 });
      }
    }
    // ── everywhere else: light sprinkling of trees, bushes, flowers ──
    this.scatterZone({ cx: 0, cz: 0, r: 520, n: 160, kinds: pick(K.treeM, K.treeL, K.palm), minH: 3, scale: [0.8, 1.2], collide: 0.45, stage: 1,
      density: (x, z) => smooth(0.1, 0.55, nz.fbm(x / 120 + 5, z / 120, 3) + 0.15) });
    this.scatterZone({ cx: 0, cz: 0, r: 540, n: 900, kinds: pick(K.bush, K.ggrass, K.fern), minH: 1.5, scale: [0.7, 1.3], path: 1 });
    this.scatterZone({ cx: 0, cz: 0, r: 560, n: 90, kinds: K.rock, minH: 0.5, maxSlope: 1, scale: [0.5, 2.5], collide: 0.7, path: 2 });
    // dead bushes appear late (stage 2)
    this.scatterZone({ cx: 0, cz: 0, r: 520, n: 260, kinds: K.dbush, minH: 1.5, scale: [0.8, 1.4], stage: 2, path: 1 });

    // ── spots requested by structures ──
    for (const s of structs.treeSpots) {
      if (s.kind === 'palm') this.put(K.palm, s.x, s.y, s.z, 0.75 * s.s);
      if (s.kind === 'roof') for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2 + 0.5; this.put(pick(K.tpalm, K.banana), s.x + Math.cos(a) * 4 * s.s, s.y, s.z + Math.sin(a) * 4 * s.s, 0.8); }
    }
    // dome interior: a tropical garden
    if (structs.domeInside) {
      const d = structs.domeInside;
      for (let i = 0; i < 90; i++) {
        const a = this.r() * Math.PI * 2, rr = 6 + Math.sqrt(this.r()) * (d.r - 6);
        const x = d.x + Math.cos(a) * rr, z = d.z + Math.sin(a) * rr;
        if (Math.hypot(x - d.pond.x, z - d.pond.z) < 8.5) continue;
        if (rr > 7 && rr < 11.5) continue; // keep the ramp clear
        const y = this.t.height(x, z);
        const r = this.r();
        this.put(r < 0.2 ? K.tpalm : r < 0.45 ? K.banana : r < 0.7 ? K.tmonstera : K.tfern, x, y - 0.05, z, 0.9 + this.r() * 0.5, { collide: r < 0.2 ? 0.25 : 0 });
      }
    }
    // water lilies in the pools that ask for them
    for (const pool of structs.pools || []) {
      if (!pool.koi && !pool.natural) continue;
      for (let i = 0; i < (pool.natural ? 10 : 7); i++) {
        const a = this.r() * Math.PI * 2, rr = Math.sqrt(this.r()) * (pool.r - 1.2);
        this.put(K.lily, pool.x + Math.cos(a) * rr, pool.y - 1.08, pool.z + Math.sin(a) * rr, 0.8 + this.r() * 0.5);
      }
    }
    // a rocky outcrop at the foot of the falls
    if (false && structs.cliff && K.cliff.length) {
      const c = structs.cliff;
      const v = K.cliff[0];
      scaleVariant(v, 14);
      this.put([v], c.ex + 14, c.botY - 2, c.zc + 26, 1, { ry: 1.2 });
      this.put([v], P.summit.x + 40, this.t.height(P.summit.x + 40, P.summit.z + 30) - 3, P.summit.z + 30, 1.3, { ry: 2.5 });
    }
  }

  build(quality) {
    const half = WORLD.size / 2;
    const ncell = Math.ceil(WORLD.size / CELL);
    const cellMap = new Map();
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    for (const [v, list] of this.inst) {
      const byCell = new Map();
      for (const it of list) {
        const ci = Math.min(ncell - 1, Math.max(0, Math.floor((it.x + half) / CELL)));
        const cj = Math.min(ncell - 1, Math.max(0, Math.floor((it.z + half) / CELL)));
        const key = cj * ncell + ci;
        if (!byCell.has(key)) byCell.set(key, []);
        byCell.get(key).push(it);
      }
      for (const [key, items] of byCell) {
        if (!cellMap.has(key)) {
          const g = new THREE.Group();
          const ci = key % ncell, cj = Math.floor(key / ncell);
          cellMap.set(key, { group: g, cx: -half + (ci + 0.5) * CELL, cz: -half + (cj + 0.5) * CELL, meshes: [] });
          this.group.add(g);
        }
        const cell = cellMap.get(key);
        const avgS = items.reduce((a, it) => a + it.s, 0) / items.length;
        const small = v.height * avgS < 2.5;
        for (const part of v.parts) {
          const im = new THREE.InstancedMesh(part.geometry, part.material, items.length);
          items.forEach((it, k) => {
            q.setFromAxisAngle(up, it.ry);
            im.setMatrixAt(k, m4.compose(pos.set(it.x, it.y, it.z), q, sc.setScalar(it.s)));
          });
          im.userData.items = items;
          im.userData.variant = v;
          im.userData.small = small;
          im.receiveShadow = true;
          im.computeBoundingSphere();
          cell.group.add(im);
          cell.meshes.push(im);
          if (part.lod && part.lod !== part.geometry) {
            const lo = new THREE.InstancedMesh(part.lod, part.material, items.length);
            lo.instanceMatrix = im.instanceMatrix;   // same instances
            lo.boundingSphere = im.boundingSphere;
            lo.userData = { ...im.userData, isLod: true };
            lo.castShadow = false; lo.receiveShadow = true;
            lo.visible = false;
            cell.group.add(lo);
            im.userData.lodMesh = lo;
          }
        }
      }
    }
    this.cells = [...cellMap.values()];
    this.maxDist = quality.floraDist || 700;
    this.applyStage(0);
    return this.group;
  }

  /** Decay stages: 0 lush, 1 some trees die (dead oaks appear), 2 dead bushes too. */
  applyStage(stage) {
    this.stage = stage;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    const deadSet = new Set(this.K.dead);
    for (const cell of this.cells) for (const im of cell.meshes) {
      const v = im.userData.variant;
      const items = im.userData.items;
      let changed = false;
      items.forEach((it, k) => {
        let show = true;
        if (it.stage === 2) show = stage >= 2;
        if (it.stage === 1 && stage >= 1) {
          // a share of the living trees has died
          const h = Math.abs(Math.sin(it.x * 12.9898 + it.z * 78.233)) % 1;
          if (!deadSet.has(v) && h < (stage >= 2 ? 0.45 : 0.22)) show = false;
        }
        if (it.deadFor && stage < 1) show = false;
        q.setFromAxisAngle(up, it.ry);
        im.setMatrixAt(k, m4.compose(pos.set(it.x, it.y, it.z), q, sc.setScalar(show ? it.s : 0)));
        changed = true;
      });
      if (changed) im.instanceMatrix.needsUpdate = true;
    }
  }

  /** Dead oaks standing where the dying trees were (created once, shown from stage 1). */
  addDeadTwins() {
    const list = [];
    for (const [v, items] of this.inst) {
      if (this.K.dead.includes(v)) continue;
      for (const it of items) {
        if (it.stage !== 1) continue;
        const h = Math.abs(Math.sin(it.x * 12.9898 + it.z * 78.233)) % 1;
        if (h < 0.45) list.push({ ...it, h });
      }
    }
    list.forEach((it) => {
      const v = this.put(this.K.dead, it.x, it.y, it.z, 0.9 + it.h, { ry: it.ry });
      if (!v) return;
      const arr = this.inst.get(v);
      const rec = arr[arr.length - 1];
      rec.stage = 3;            // custom: visible from stage 1 when h<0.22, from 2 when h<0.45
      rec.deadH = it.h;
    });
  }

  update(cam) {
    const smallDist = Math.min(150, this.maxDist * 0.22);
    for (const c of this.cells) {
      const d = Math.max(0, Math.hypot(c.cx - cam.x, c.cz - cam.z) - CELL * 0.7);
      c.group.visible = d < this.maxDist;
      if (!c.group.visible) continue;
      const near = d < 45;
      for (const m of c.meshes) {
        const show = m.userData.small ? d < smallDist : true;
        const lo = m.userData.lodMesh;
        m.visible = show && (near || !lo);
        m.castShadow = m.visible && !m.userData.small;
        m.userData.noAO = !near;
        if (lo) { lo.visible = show && !near; lo.userData.noAO = true; lo.castShadow = lo.visible && !m.userData.small && d < 130; }
      }
    }
  }
}

export function floraStageFix(flora) {
  // dead twins (stage 3) follow the death of their living tree
  const orig = flora.applyStage.bind(flora);
  flora.applyStage = (stage) => {
    orig(stage);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    for (const cell of flora.cells) for (const im of cell.meshes) {
      const items = im.userData.items;
      if (!items.some((it) => it.stage === 3)) continue;
      items.forEach((it, k) => {
        if (it.stage !== 3) return;
        const show = (stage >= 1 && it.deadH < 0.22) || (stage >= 2 && it.deadH < 0.45);
        q.setFromAxisAngle(up, it.ry);
        im.setMatrixAt(k, m4.compose(pos.set(it.x, it.y, it.z), q, sc.setScalar(show ? it.s : 0)));
      });
      im.instanceMatrix.needsUpdate = true;
    }
  };
  return flora;
}

export { registerTree };
