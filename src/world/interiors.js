// Interiors in the Frutiger Aero style: glossy white floors, white leather, glass, light coves,
// green glass pods and aquariums full of fish. Furniture comes from Sketchfab (furniture kit
// below, recoloured to the palette); aquariums, counters, slabs and light fittings are built here.
import * as THREE from 'three';
import { loadGLB, extractVariants, scaleVariant } from '../core/assets.js';
import { register, addHook, shared, GLSL_NOISE } from '../render/materials.js';
import { M } from './palette.js';
import { rng } from '../core/noise.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';

const TAU = Math.PI * 2;

// ── furniture kit ──────────────────────────────────────────────────────────
// name: { model, h (target height, m), mats: [[regex on material name, palette key | 'keep' | fn]], exclude, pick }
const KIT = {
  sofaL:       { model: 'sofaL', h: 0.85, exclude: ['Plane'], mats: [[/./, 'leather']] },
  sofaCurved:  { model: 'sofaCurved', h: 1.0, exclude: ['ground'], mats: [[/legs/, 'chrome'], [/pillow/, 'cushion'], [/./, 'leather']] },
  sofaScifi:   { model: 'sofaScifi', h: 0.9, mats: [[/Material\.001/, 'lightAqua'], [/./, 'white']] },
  sofaLeather: { model: 'sofaLeather', h: 0.85, mats: [[/Support/, 'chrome'], [/./, 'leather']] },
  ballChair:   { model: 'ballChair', h: 1.35, mats: [[/6SG/, 'cushion'], [/./, 'white']] },
  eggChair:    { model: 'eggChair', h: 1.3, mats: [[/./, 'eggGreen']] },
  glassTable:  { model: 'glassTable', h: 0.48, mats: [[/Metal/, 'chrome'], [/Glass/, 'aquaGlass'], [/./, 'white']] },
  pouf:        { model: 'pouf', h: 0.42, mats: [[/./, 'leather']] },
  globeLamp:   { model: 'globeLamp', h: 1.55, mats: [[/opal|frosted/, 'opal'], [/./, 'chrome']] },
  pendants:    { model: 'pendants', h: 1.0, mats: [[/Charcoal|Metal|Silver/, 'chrome'], [/./, 'white']] },
  bed:         { model: 'bed', h: 1.55, mats: [[/./, 'fabric']] },
  desk:        { model: 'desk', h: 0.76, mats: [[/./, 'keep']] },
  console:     { model: 'console', h: 0.85, mats: [[/./, 'white']] },
  potPlant:    { model: 'potPlant', h: 1.25, mats: [[/./, 'keep']] },
  vase:        { model: 'vase', h: 0.5, mats: [[/./, 'blueGlass']] },
  stool:       { model: 'barStool', h: 0.84, mats: [[/./, 'keep']] },
  omega:       { model: 'omegaStool', h: 0.95, mats: [[/./, 'white']] },
};

function recolorHook(mat, kind) {
  // texture-preserving recolours for models with one baked texture
  addHook(mat, 'recolor-' + kind, (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec3 c = diffuseColor.rgb;
        ${kind === 'eggGreen' ? 'if (c.r > c.g * 1.4 && c.r > c.b * 1.4) diffuseColor.rgb = vec3(c.r * 0.35, c.r * 0.95, c.r * 0.3);'
          : 'float l = dot(c, vec3(0.3, 0.59, 0.11)); if (l < 0.18) diffuseColor.rgb = vec3(0.92, 0.92, 0.9);'}
      }`);
  });
  return register(mat);
}

export class FurnitureKit {
  async load() {
    this.items = {};
    const models = [...new Set(Object.values(KIT).map((k) => k.model))];
    const g = Object.fromEntries(await Promise.all(models.map(async (m) => [m, await loadGLB(m)])));
    const cache = new Map();
    for (const [name, k] of Object.entries(KIT)) {
      const gl = g[k.model];
      let v = extractVariants(gl, { whole: true, exclude: k.exclude || [] })[0];
      if (k.pickMat) {
        // keep only the parts using a given material, then re-centre
        v.parts = v.parts.filter((p) => k.pickMat.test(p.material.name));
        const box = new THREE.Box3(); for (const p of v.parts) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); }
        const c = box.getCenter(new THREE.Vector3());
        for (const p of v.parts) p.geometry.translate(-c.x, -box.min.y, -c.z);
        v.size = box.getSize(new THREE.Vector3()); v.height = v.size.y;
      }
      scaleVariant(v, k.h);
      // heavy scans/CAD furniture: keep about a quarter of the triangles (shape preserved)
      await MeshoptSimplifier.ready;
      for (const p of v.parts) {
        let g = p.geometry;
        const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
        if (tris < 5000) continue;
        if (!g.index) g = mergeVertices(g, 1e-4);
        const pa = g.attributes.position, pos = new Float32Array(pa.count * 3);
        for (let i = 0; i < pa.count; i++) { pos[i * 3] = pa.getX(i); pos[i * 3 + 1] = pa.getY(i); pos[i * 3 + 2] = pa.getZ(i); }
        const idx = new Uint32Array(g.index.array);
        try {
          const [out] = MeshoptSimplifier.simplify(idx, pos, 3, Math.max(3000, Math.floor(idx.length * 0.25 / 3) * 3), 0.004, ['LockBorder']);
          if (out.length >= 300) { g.setIndex(new THREE.BufferAttribute(out, 1)); p.geometry = g; }
        } catch { /* keep the original */ }
      }
      for (const p of v.parts) {
        const mn = p.material.name || '';
        const rule = k.mats.find(([re]) => re.test(mn));
        const key = rule ? rule[1] : 'keep';
        if (key === 'keep') { register(p.material); continue; }
        if (key === 'eggGreen' || key === 'stoolWhite') {
          const ck = key + p.material.uuid;
          if (!cache.has(ck)) { const m = p.material.clone(); cache.set(ck, recolorHook(m, key)); }
          p.material = cache.get(ck);
          continue;
        }
        p.material = M[key] || p.material;
        register(p.material);
      }
      for (const p of v.parts) { if (!p.geometry.attributes.normal) p.geometry.computeVertexNormals(); }
      this.items[name] = { v, list: [] };
    }
  }

  /** Queue a placement. The item's front faces +Z before rotation. */
  place(name, x, y, z, ry = 0, s = 1, o = {}) {
    const it = this.items[name];
    if (!it) return;
    it.list.push({ x, y, z, ry, s, g: this.room || null });
    if (o.collide !== false && this.col) {
      const sz = it.v.size;
      this.col.addBox(x, y + sz.y * s * 0.3, z, sz.x * s * 0.9, sz.y * s * 0.6, sz.z * s * 0.9, ry);
    }
  }

  build(parent) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), p = new THREE.Vector3();
    for (const [name, all] of Object.entries(this.items)) {
      // one instanced set per item per room, so rooms can be hidden when far away
      const byRoom = new Map();
      for (const t of all.list) { if (!byRoom.has(t.g)) byRoom.set(t.g, []); byRoom.get(t.g).push(t); }
      for (const [g, list] of byRoom) for (const part of all.v.parts) {
        const it = { list };
        const im = new THREE.InstancedMesh(part.geometry, part.material, it.list.length);
        it.list.forEach((t, k) => im.setMatrixAt(k, m4.compose(p.set(t.x, t.y, t.z), q.setFromAxisAngle(up, t.ry), sc.setScalar(t.s))));
        im.castShadow = false; im.receiveShadow = true;
        im.computeBoundingSphere();
        if (part.material.transparent) { im.userData.noAO = true; im.renderOrder = 2; }
        im.name = 'furniture-' + name;
        (g || parent).add(im);
      }
    }
  }
}

// ── aquarium water ───────────────────────────────────────────────────────────
function tankWaterMaterial(opacity = 0.32) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: shared.uTime, uNight: shared.uNight, uDecay: shared.uDecay, uOpacity: { value: opacity } },
    vertexShader: `varying vec3 vW; varying vec3 vN; varying vec3 vV;
      void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vec4 mv = viewMatrix * w; vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uTime; uniform float uNight; uniform float uDecay; uniform float uOpacity; varying vec3 vW; varying vec3 vN; varying vec3 vV;
      ${GLSL_NOISE}
      void main(){
        float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        float side = gl_FrontFacing ? 1.0 : 0.6;
        // light shafts from above and drifting caustics
        float rays = smoothstep(0.55, 1.0, hNoise(vec2(vW.x * 2.2 + vW.z * 1.7 + uTime * 0.15, vW.y * 0.25)));
        float cau = hNoise(vW.xz * 3.0 + vec2(uTime * 0.6, -uTime * 0.4) + vW.y * 0.8) * hNoise(vW.xz * 5.1 - uTime * 0.5);
        vec3 deep = vec3(0.02, 0.32, 0.62), shallow = vec3(0.25, 0.85, 0.95);
        vec3 c = mix(deep, shallow, clamp(fract(vW.y * 0.0) + 0.5 + 0.25 * sin(vW.y * 0.7), 0.0, 1.0));
        c += vec3(0.55, 0.9, 1.0) * (rays * 0.35 + cau * 0.6);
        c = mix(c, vec3(0.25, 0.4, 0.3), uDecay * 0.7);
        c *= mix(1.0, 0.6, uNight);
        float a = (uOpacity + f * 0.35 + cau * 0.15) * side;
        gl_FragColor = vec4(c * 1.15, clamp(a, 0.0, 0.9));
      }`,
  });
}

// ── fish ────────────────────────────────────────────────────────────────────
class FishSchool {
  constructor() { this.tanks = []; this.fish = []; this.r = rng(9); }

  async load() {
    const [tetra, clown] = await Promise.all([loadGLB('tetra'), loadGLB('clownfish')]);
    this.species = [tetra, clown].map((g) => {
      const v = extractVariants(g, { whole: true })[0];
      // length along z normalised to 1
      const s = 1 / v.size.z;
      for (const p of v.parts) { p.geometry.scale(s, s, s); p.geometry.translate(0, -v.size.y * s * 0.5, 0); }
      for (const p of v.parts) {
        p.material = p.material.clone();
        addHook(p.material, 'fishwiggle', (shader) => {
          shader.uniforms.uTime = shared.uTime;
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nuniform float uTime;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
              {
                float ph = 0.0;
                #ifdef USE_INSTANCING
                  ph = dot(instanceMatrix[3].xyz, vec3(1.7, 3.1, 2.3));
                #endif
                float z = transformed.z;
                float k = smoothstep(0.35, -0.6, z);
                transformed.x += sin(uTime * 11.0 + ph - z * 7.0) * 0.09 * k;
              }`);
        });
        register(p.material);
      }
      return v;
    });
  }

  addTank(t, n) { this.tanks.push({ ...t, n }); }

  build(parent) {
    // assign fish to tanks, alternating species
    const per = [[], []];
    for (const t of this.tanks) for (let i = 0; i < t.n; i++) {
      const sp = i % 3 === 0 ? 1 : 0;
      const f = { t, sp, ph: this.r() * TAU, sp2: (0.25 + this.r() * 0.35) * (this.r() < 0.5 ? 1 : -1), rr: this.r(), hh: this.r(), len: sp ? 0.3 + this.r() * 0.1 : 0.22 + this.r() * 0.08 };
      per[sp].push(f);
      this.fish.push(f);
    }
    this.meshes = per.map((list, sp) => this.species[sp].parts.map((part) => {
      const im = new THREE.InstancedMesh(part.geometry, part.material, Math.max(1, list.length));
      im.count = list.length; im.frustumCulled = false; im.castShadow = false;
      parent.add(im);
      return { im, list };
    }));
  }

  update(t, cam) {
    const m4 = this._m || (this._m = new THREE.Matrix4()), q = this._q || (this._q = new THREE.Quaternion()), e = this._e || (this._e = new THREE.Euler());
    const p = this._p || (this._p = new THREE.Vector3()), s = this._s || (this._s = new THREE.Vector3());
    for (const group of this.meshes) for (const { im, list } of group) {
      list.forEach((f, k) => {
        const T = f.t;
        const near = (T.x - cam.x) ** 2 + (T.z - cam.z) ** 2 < 70 * 70;
        if (!near) { m4.makeScale(0, 0, 0); im.setMatrixAt(k, m4); return; }
        let x, y, z, yaw;
        const a = f.ph + t * f.sp2;
        if (T.type === 'cyl') {
          const rad = T.r * (0.25 + f.rr * 0.6);
          x = T.x + Math.cos(a) * rad; z = T.z + Math.sin(a) * rad;
          y = T.y0 + 0.3 + f.hh * (T.y1 - T.y0 - 0.6) + Math.sin(t * 0.7 + f.ph) * 0.15;
          yaw = Math.atan2(-Math.sin(a), Math.cos(a)) * 0 + Math.atan2(Math.cos(a) * Math.sign(f.sp2), -Math.sin(a) * Math.sign(f.sp2));
        } else if (T.type === 'arc') {
          const u = 0.5 + 0.5 * Math.sin(t * Math.abs(f.sp2) * 0.35 + f.ph);
          const du = Math.cos(t * Math.abs(f.sp2) * 0.35 + f.ph);
          const ang = T.a0 + (T.a1 - T.a0) * u;
          const rad = T.rIn + 0.25 + f.rr * (T.rOut - T.rIn - 0.5);
          x = T.x + Math.cos(ang) * rad; z = T.z + Math.sin(ang) * rad;
          y = T.y0 + 0.35 + f.hh * (T.y1 - T.y0 - 0.7);
          const dir = Math.sign(du * (T.a1 - T.a0)) || 1;
          yaw = Math.atan2(-Math.sin(ang) * dir, Math.cos(ang) * dir) + Math.PI / 2 * 0;
          yaw = Math.atan2(Math.cos(ang) * dir, -Math.sin(ang) * dir);
        } else { // box
          const ax = T.hx - 0.3, az = T.hz - 0.2;
          const lx = Math.cos(a) * ax * (0.5 + f.rr * 0.5), lz = Math.sin(a) * az * (0.4 + f.rr * 0.6);
          const c = Math.cos(T.ry || 0), sn = Math.sin(T.ry || 0);
          x = T.x + lx * c + lz * sn; z = T.z - lx * sn + lz * c;
          y = T.y0 + 0.3 + f.hh * (T.y1 - T.y0 - 0.6);
          const tx = -Math.sin(a) * ax * Math.sign(f.sp2), tz = Math.cos(a) * az * Math.sign(f.sp2);
          yaw = Math.atan2(tx * c + tz * sn, -tx * sn + tz * c);
        }
        e.set(Math.sin(t * 0.9 + f.ph) * 0.08, yaw, 0, 'YXZ');
        m4.compose(p.set(x, y, z), q.setFromEuler(e), s.setScalar(f.len));
        im.setMatrixAt(k, m4);
      });
      im.instanceMatrix.needsUpdate = true;
    }
  }
}

// ── the interiors ───────────────────────────────────────────────────────────
export class Interiors {
  constructor(ctx) {
    this.ctx = ctx;           // { scene, collision, terrain, structs, B (Builder), flora }
    this.kit = new FurnitureKit();
    this.fish = new FishSchool();
    this.group = new THREE.Group(); this.group.name = 'interiors';
    this.water = tankWaterMaterial();
    this.r = rng(17);
  }

  async build() {
    await Promise.all([this.kit.load(), this.fish.load()]);
    this.kit.col = this.ctx.collision;
    const s = this.ctx.structs;
    this.coral = await this.loadCoral();
    this.rooms = [];
    if (s.lodgeRoom) {
      const L = s.lodgeRoom;
      this.zone = { x: L.x, z: L.z, hx: L.w / 2, hz: L.d / 2, y0: L.y, y1: L.y + L.h };
      this.beginRoom(L.x, L.z); this.lodge(s);
    }
    for (const room of s.rooms || []) {
      this.zone = room.r ? { x: room.x, z: room.z, r: room.r + 0.5, y0: room.y, y1: room.y + (room.h || 4) } : null;
      this.beginRoom(room.x, room.z); this[room.kind](room);
    }
    this.zone = null;
    this.room = null; this.kit.room = null;
    this.kit.build(this.group);
    this.fish.build(this.group);
    this.ctx.scene.add(this.group);
    return this;
  }

  async loadCoral() {
    const [soft, piece] = await Promise.all([loadGLB('softcoral'), loadGLB('coralpiece')]);
    const soft2 = extractVariants(soft);
    const pieces = extractVariants(piece, { whole: true, exclude: ['planes'] });
    for (const v of soft2) scaleVariant(v, 0.18 + Math.min(0.3, v.height * 6));
    for (const v of pieces) scaleVariant(v, 0.7);
    for (const v of [...soft2, ...pieces]) for (const p of v.parts) register(p.material);
    return { soft: soft2, pieces };
  }

  beginRoom(x, z) {
    const g = new THREE.Group();
    g.name = 'room';
    this.group.add(g);
    this.room = g; this.kit.room = g;
    this.rooms.push({ g, x, z });
  }

  /** A light fitting of the current room: its real light only shines while you are inside. */
  lamp(l) { this.ctx.structs.lamps.push(this.zone ? { ...l, zone: this.zone } : l); }

  /** Add an object to the current room (hidden with it when far away). */
  add(...objs) { (this.room || this.group).add(...objs); }

  /** Coral and sand inside a tank: a disc (cyl) or an arc band. */
  reef(tank) {
    const B = this.ctx.B;
    const list = [];
    if (tank.type === 'cyl') {
      B.cyl(M.sand, tank.x, tank.y0, tank.z, tank.r - 0.03, tank.r - 0.03, 0.12, { seg: 40, collide: false, uv: 1 });
      for (let i = 0; i < 14; i++) { const a = this.r() * TAU, d = Math.sqrt(this.r()) * (tank.r - 0.35); list.push([tank.x + Math.cos(a) * d, tank.y0 + 0.1, tank.z + Math.sin(a) * d]); }
    } else if (tank.type === 'arc') {
      const segs = 48;
      const pos = [];
      for (let i = 0; i < segs; i++) {
        const a0 = tank.a0 + (tank.a1 - tank.a0) * i / segs, a1 = tank.a0 + (tank.a1 - tank.a0) * (i + 1) / segs;
        const P = (a, r) => [tank.x + Math.cos(a) * r, tank.y0 + 0.12, tank.z + Math.sin(a) * r];
        pos.push(...P(a0, tank.rIn), ...P(a1, tank.rOut), ...P(a1, tank.rIn), ...P(a0, tank.rIn), ...P(a0, tank.rOut), ...P(a1, tank.rOut));
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
      if (g.attributes.normal.getY(0) < 0) { const a = g.attributes.position.array; for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) { const t = a[i + 3 + k]; a[i + 3 + k] = a[i + 6 + k]; a[i + 6 + k] = t; } g.computeVertexNormals(); }
      B.add(g, M.sand, null, { collide: false, uv: 1 });
      for (let i = 0; i < 30; i++) { const a = tank.a0 + (tank.a1 - tank.a0) * this.r(), rr = tank.rIn + 0.3 + this.r() * (tank.rOut - tank.rIn - 0.5); list.push([tank.x + Math.cos(a) * rr, tank.y0 + 0.12, tank.z + Math.sin(a) * rr]); }
    } else {
      B.box(M.sand, tank.x, tank.y0 + 0.06, tank.z, tank.hx * 2 - 0.05, 0.12, tank.hz * 2 - 0.05, { ry: tank.ry || 0, collide: false, uv: 1 });
      for (let i = 0; i < 10; i++) { const lx = (this.r() - 0.5) * (tank.hx * 2 - 0.5), lz = (this.r() - 0.5) * (tank.hz * 2 - 0.4); const c = Math.cos(tank.ry || 0), s = Math.sin(tank.ry || 0); list.push([tank.x + lx * c + lz * s, tank.y0 + 0.12, tank.z - lx * s + lz * c]); }
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3();
    const byMat = new Map();
    // how much room a piece has where it stands: corals used to poke out through small tanks' glass
    const room = (x, z) => {
      if (tank.type === 'cyl') return tank.r - 0.1 - Math.hypot(x - tank.x, z - tank.z);
      if (tank.type === 'arc') { const rr = Math.hypot(x - tank.x, z - tank.z); return Math.min(rr - tank.rIn, tank.rOut - rr) - 0.08; }
      const c = Math.cos(tank.ry || 0), s = Math.sin(tank.ry || 0), dx = x - tank.x, dz = z - tank.z;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      return Math.min(tank.hx - Math.abs(lx), tank.hz - Math.abs(lz)) - 0.08;
    };
    const maxH = (tank.y1 - tank.y0) * 0.6;
    list.forEach(([x, y, z], i) => {
      const pool = i % 5 === 0 ? this.coral.pieces : this.coral.soft;
      const v = pool[Math.floor(this.r() * pool.length)];
      let s = 0.8 + this.r() * 0.9;
      if (!v.fit) { const b = new THREE.Box3(); for (const p of v.parts) { p.geometry.computeBoundingBox(); b.union(p.geometry.boundingBox); } v.fit = { r: Math.max(-b.min.x, b.max.x, -b.min.z, b.max.z, 0.01), h: Math.max(b.max.y, 0.01) }; }
      const free = room(x, z);
      if (free < 0.08) return;
      s = Math.min(s, free / v.fit.r, maxH / v.fit.h);
      for (const p of v.parts) {
        let g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
        g.applyMatrix4(m4.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, this.r() * TAU), sc.setScalar(s)));
        for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
        if (!byMat.has(p.material)) byMat.set(p.material, []);
        byMat.get(p.material).push(g);
      }
    });
    for (const [mat, geos] of byMat) {
      const same = geos.filter((g) => Object.keys(g.attributes).length === Object.keys(geos[0].attributes).length);
      const merged = mergeGeometries(same, false);
      if (merged) this.add(new THREE.Mesh(merged, mat));
    }
    this.fish.addTank(tank, tank.fish || 14);
  }

  /** Cylindrical floor-to-ceiling aquarium. */
  cylTank(x, z, y0, y1, r, fish = 18) {
    const B = this.ctx.B;
    B.cyl(M.white, x, y0, z, r + 0.25, r + 0.3, 0.45, { seg: 48 });
    B.cyl(M.white, x, y1 - 0.35, z, r + 0.3, r + 0.25, 0.35, { seg: 48, collide: false });
    B.add(new THREE.TorusGeometry(r + 0.28, 0.05, 8, 64).rotateX(Math.PI / 2).translate(x, y0 + 0.47, z), M.lightAqua, null, { collide: false, uv: false });
    B.add(new THREE.TorusGeometry(r + 0.28, 0.05, 8, 64).rotateX(Math.PI / 2).translate(x, y1 - 0.37, z), M.lightAqua, null, { collide: false, uv: false });
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(r, r, y1 - y0 - 0.8, 48, 1, true), M.glass);
    glass.position.set(x, (y0 + y1) / 2 + 0.05, z); glass.userData.noAO = true; glass.renderOrder = 3;
    const water = new THREE.Mesh(new THREE.CylinderGeometry(r - 0.02, r - 0.02, y1 - y0 - 0.85, 48, 1, false), this.water);
    water.position.copy(glass.position); water.userData.noAO = true; water.renderOrder = 2;
    this.add(water, glass);
    this.ctx.collision.addCylinder(x, y0, z, r + 0.05, y1 - y0, 20);
    this.reef({ type: 'cyl', x, z, y0: y0 + 0.45, y1: y1 - 0.4, r, fish });
    this.lamp({ x, y: y1 - 0.6, z, kind: 'interior', color: 0x6fe8ff, always: true });
  }

  /** Curved wall aquarium between rIn and rOut over angles a0..a1, around (x, z). */
  arcTank(x, z, rIn, rOut, a0, a1, y0, y1, fish = 30) {
    const B = this.ctx.B;
    const seg = 64, h = y1 - y0;
    const arc = (r, y, hh, mat, o = {}) => {
      const pos = [];
      for (let i = 0; i < seg; i++) {
        const t0 = a0 + (a1 - a0) * i / seg, t1 = a0 + (a1 - a0) * (i + 1) / seg;
        const p = (t, yy) => [x + Math.cos(t) * r, yy, z + Math.sin(t) * r];
        pos.push(...p(t0, y), ...p(t1, y), ...p(t1, y + hh), ...p(t0, y), ...p(t1, y + hh), ...p(t0, y + hh));
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
      return g;
    };
    // white plinth and lintel, glass front, deep-blue backdrop
    B.add(arc(rIn - 0.02, y0, 0.55), M.white, null, { uv: 3 });
    B.add(arc(rIn - 0.02, y1 - 0.4, 0.4), M.white, null, { uv: 3, collide: false });
    B.add(arc(rOut, y0, h), M.navy, null, { collide: false, uv: 3 });
    const front = new THREE.Mesh(arc(rIn, y0 + 0.55, h - 0.95), M.glass);
    front.userData.noAO = true; front.renderOrder = 3;
    const water = new THREE.Mesh(arc(rIn + 0.03, y0 + 0.57, h - 0.98), this.water);
    water.userData.noAO = true; water.renderOrder = 2;
    const back = new THREE.Mesh(arc(rOut - 0.03, y0 + 0.57, h - 0.98), this.water);
    back.userData.noAO = true; back.renderOrder = 2;
    this.add(back, water, front);
    // light strip along the top
    B.add(arc(rIn - 0.04, y1 - 0.45, 0.06), M.lightAqua, null, { collide: false, uv: false });
    // closed ends (the water used to stop in the open air): a glass end pane with the water behind
    // it, white plinth and lintel ends, and a slim white frame at the back corner
    for (const a of [a0, a1]) {
      const rm = (rIn + rOut) / 2, len = rOut - rIn;
      const at = (r) => [x + Math.cos(a) * r, z + Math.sin(a) * r];
      const [cx, cz] = at(rm);
      B.box(M.white, cx, y0 + 0.275, cz, len + 0.04, 0.55, 0.12, { ry: -a, uv: 3 });
      B.box(M.white, cx, y1 - 0.2, cz, len + 0.04, 0.4, 0.12, { ry: -a, uv: 3, collide: false });
      const [fx, fz] = at(rOut - 0.04);
      B.box(M.white, fx, y0 + h / 2, fz, 0.1, h, 0.14, { ry: -a, collide: false });
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(len - 0.1, h - 0.95), M.glass);
      pane.position.set(cx, y0 + 0.55 + (h - 0.95) / 2, cz); pane.rotation.y = -a; pane.userData.noAO = true; pane.renderOrder = 3;
      const wpane = new THREE.Mesh(new THREE.PlaneGeometry(len - 0.12, h - 0.98), this.water);
      const inward = a === a0 ? 1 : -1;   // the water sits just inside the pane
      wpane.position.set(cx - Math.sin(a) * 0.03 * inward, y0 + 0.57 + (h - 0.98) / 2, cz + Math.cos(a) * 0.03 * inward); wpane.rotation.y = -a; wpane.userData.noAO = true; wpane.renderOrder = 2;
      this.add(wpane, pane);
      this.ctx.collision.addBox(cx, y0 + h / 2, cz, len, h, 0.2, -a);
    }
    // collision: a band of boxes along the front glass
    for (let i = 0; i < 24; i++) {
      const t = a0 + (a1 - a0) * (i + 0.5) / 24;
      const w = Math.abs(a1 - a0) * rIn / 24 + 0.1;
      this.ctx.collision.addBox(x + Math.cos(t) * (rIn + 0.1), y0 + h / 2, z + Math.sin(t) * (rIn + 0.1), 0.3, h, w, -t);
    }
    this.reef({ type: 'arc', x, z, rIn, rOut, a0, a1, y0: y0 + 0.55, y1: y1 - 0.45, fish });
    const mid = (a0 + a1) / 2;
    this.lamp({ x: x + Math.cos(mid) * (rIn + 0.6), y: y1 - 0.7, z: z + Math.sin(mid) * (rIn + 0.6), kind: 'interior', color: 0x6fe8ff, always: true });
  }

  /** Recessed round ceiling lights and a light-cove ring. */
  ceiling(x, z, y, r, n = 8, ring = true, color = 'lightStrip') {
    const B = this.ctx.B;
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU, d = r * 0.6;
      B.add(new THREE.CircleGeometry(0.28, 24).rotateX(Math.PI / 2).translate(x + Math.cos(a) * d, y - 0.01, z + Math.sin(a) * d), M[color], null, { collide: false, uv: false });
      B.add(new THREE.TorusGeometry(0.31, 0.03, 6, 24).rotateX(Math.PI / 2).translate(x + Math.cos(a) * d, y - 0.02, z + Math.sin(a) * d), M.chrome, null, { collide: false, uv: false });
    }
    if (ring) B.add(new THREE.TorusGeometry(r * 0.85, 0.06, 8, 96).rotateX(Math.PI / 2).translate(x, y - 0.05, z), M[color], null, { collide: false, uv: false });
    if (this.panel !== false) B.add(new THREE.CircleGeometry(r + 0.2, 64).rotateX(Math.PI / 2).translate(x, y - 0.004, z), M.ceilingPanel, null, { collide: false, uv: false });
  }

  /** A curved counter (bar/reception) ring segment with a glass top. */
  counter(x, z, y, rIn, rOut, a0, a1, top = 'greenGlass') {
    const B = this.ctx.B;
    const g = new THREE.CylinderGeometry(rOut, rOut, 1.0, 48, 1, false, Math.PI / 2 - a1, a1 - a0);
    B.add(g.translate(x, y + 0.5, z), M.white, null, { uv: 2, collide: false });
    const tg = new THREE.RingGeometry(rIn, rOut + 0.12, 48, 1, a0, a1 - a0);
    tg.rotateX(Math.PI / 2);
    // RingGeometry angles run x->y, after rotateX(+90) they map to x->-z; flip to our x->z convention
    tg.scale(1, 1, -1);
    B.add(tg.translate(x, y + 1.04, z), M[top], null, { uv: false, collide: false });
    for (let i = 0; i < 10; i++) {
      const t = a0 + (a1 - a0) * (i + 0.5) / 10;
      this.ctx.collision.addBox(x + Math.cos(t) * (rOut - 0.3), y + 0.5, z + Math.sin(t) * (rOut - 0.3), 0.7, 1.0, Math.abs(a1 - a0) * rOut / 10 + 0.1, -t);
    }
  }

  rug(x, y, z, r, mat = 'rug', rIn = 0) {
    const g = rIn > 0 ? new THREE.RingGeometry(rIn, r, 64) : new THREE.CircleGeometry(r, 64);
    g.rotateX(-Math.PI / 2);
    this.ctx.B.add(g.translate(x, y + 0.012, z), M[mat], null, { collide: false, uv: 1.5 });
  }

  /** Glass spheres on the floor, some half full of water (reference 4). */
  spheres(x, y, z, n, spread) {
    for (let i = 0; i < n; i++) {
      const a = this.r() * TAU, d = this.r() * spread, r = 0.12 + this.r() * 0.28;
      const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      const g = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 16), M.glass);
      g.position.set(px, y + r, pz); g.userData.noAO = true; g.renderOrder = 3;
      const w = new THREE.Mesh(new THREE.SphereGeometry(r * 0.96, 32, 12, 0, TAU, Math.PI * 0.55, Math.PI * 0.45), M.aquaGlass);
      w.position.copy(g.position); w.userData.noAO = true;
      this.add(w, g);
    }
  }

  plant(x, y, z, s = 1) { this.kit.place('potPlant', x, y, z, this.r() * TAU, s); }

  // ── rooms ──────────────────────────────────────────────────────────────
  /** The guest lodge: an airy white penthouse with aquariums, built around the existing shell. */
  lodge(s) {
    const L = s.lodgeRoom;
    if (!L) return;
    const { x, z, y } = L;             // y = floor top
    const B = this.ctx.B;
    const k = this.kit;
    // cylinder aquarium in the north-east corner, wall aquarium along the north wall (west half)
    this.cylTank(x + 7.2, z - 3.6, y, y + L.h, 1.15, 16);
    this.wallTank(x - 3.5, z - L.d / 2 + 0.75, y, y + L.h - 0.4, 6.5, 0.9, 0, 18);
    // living area: curved sofa facing the glass front, round glass table, poufs, navy rug
    this.rug(x + 2.2, y, z + 1.2, 2.6, 'rug');
    k.place('sofaCurved', x + 2.2, y, z - 0.3, Math.PI, 1.0);
    k.place('glassTable', x + 2.2, y, z + 1.6, 0, 0.9);
    k.place('pouf', x + 4.2, y, z + 2.6, 0.4); k.place('pouf', x + 0.4, y, z + 2.9, 1.2);
    k.place('ballChair', x + 5.6, y, z + 2.2, -2.3);
    k.place('globeLamp', x + 4.6, y, z - 1.2, 0);
    this.spheres(x + 0.0, y, z + 3.4, 5, 0.9);
    // bedroom (west): bed, nightstand console, vase
    k.place('bed', x - 5.6, y, z - 1.5, Math.PI / 2, 0.95);
    k.place('console', x - 7.6, y, z + 1.6, Math.PI / 2, 0.8);
    k.place('vase', x - 7.6, y + 0.68, z + 1.6, 0, 0.7, { collide: false });
    this.rug(x - 5.2, y, z - 1.5, 2.1, 'carpet');
    // work corner: desk, omega stool, plant
    k.place('desk', x + 0.8, y, z - L.d / 2 + 0.9, Math.PI, 0.9);
    // the stool stands clear of the L-shaped desk (1.76 m square at 0.9): its front edge is 1.78 m out
    k.place('omega', x + 0.8, y, z - L.d / 2 + 2.25, Math.PI, 1);
    this.plant(x - 1.4, y, z - L.d / 2 + 0.8, 1.1);
    this.plant(x + 6.0, y, z + 3.6, 1.0);
    // kitchenette: curved green-glass counter and stools
    this.counter(x + 5.5, z + 0.2, y, 1.1, 1.6, -0.7, 0.9);
    for (const a of [-0.4, 0.15, 0.7]) k.place('stool', x + 5.5 + Math.cos(a) * 2.25, y, z + 0.2 + Math.sin(a) * 2.25, -a - Math.PI / 2, 1);
    k.place('pendants', x + 5.4, y + L.h - 1.6, z + 0.2, 0, 1, { collide: false });
    this.panel = false;
    this.ceiling(x + 2.0, z + 0.5, y + L.h, 5.5, 8, true);
    this.ceiling(x - 5.5, z - 1.0, y + L.h, 2.6, 4, false);
    this.panel = true;
    B.add(new THREE.PlaneGeometry(L.w - 0.4, L.d - 0.4).rotateX(Math.PI / 2).translate(x, y + L.h - 0.003, z), M.ceilingPanel, null, { collide: false, uv: false });
    this.lamp({ x: x + 2, y: y + L.h - 0.4, z: z + 0.5, kind: 'lodge', color: 0xfff1dc, always: true });
    this.lamp({ x: x - 5.4, y: y + L.h - 0.4, z: z - 1, kind: 'lodge', color: 0xffe6c8, always: true });
    // the bed is where each day ends
    s.interact.push({ kind: 'bed', x: x - 5.6, y: y + 0.6, z: z - 1.5, r: 2.4 });
  }

  /** A rectangular aquarium set into a wall (centre, width, depth, rotation). */
  wallTank(x, z, y0, y1, w, d, ry, fish) {
    const B = this.ctx.B;
    const h = y1 - y0;
    const c = Math.cos(ry), s = Math.sin(ry);
    const at = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    B.box(M.white, x, y0 + 0.3, z, w + 0.4, 0.6, d + 0.3, { ry });
    B.box(M.white, x, y1 - 0.2, z, w + 0.4, 0.4, d + 0.3, { ry, collide: false });
    const [bx, bz] = at(0, -d / 2);
    B.box(M.navy, bx, (y0 + y1) / 2, bz, w, h, 0.05, { ry, collide: false });
    const glass = new THREE.Mesh(new THREE.BoxGeometry(w, h - 1.0, d), M.glass);
    glass.position.set(x, y0 + 0.6 + (h - 1.0) / 2, z); glass.rotation.y = ry; glass.userData.noAO = true; glass.renderOrder = 3;
    const water = new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, h - 1.04, d - 0.04), this.water);
    water.position.copy(glass.position); water.rotation.y = ry; water.userData.noAO = true; water.renderOrder = 2;
    this.add(water, glass);
    B.box(M.lightAqua, x, y1 - 0.42, z, w, 0.04, d - 0.1, { ry, collide: false, uv: false });
    this.ctx.collision.addBox(x, (y0 + y1) / 2, z, w + 0.4, h, d + 0.3, ry);
    this.reef({ type: 'box', x, z, y0: y0 + 0.6, y1: y1 - 0.45, hx: w / 2, hz: d / 2, ry, fish });
    this.lamp({ x, y: y1 - 0.6, z, kind: 'interior', color: 0x6fe8ff, always: true });
  }

  /** Skywalk tower, ground atrium around a giant cylindrical aquarium. */
  atrium(room) {
    const { x, z, y, r, h } = room;
    const k = this.kit;
    this.cylTank(x, z, y, y + 7.5, 2.4, 34);
    this.ceiling(x, z, y + h, r, 10, true);
    this.rug(x, y, z, 6.8, 'rug', 3.0);
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * TAU + 0.5;
      k.place('sofaCurved', x + Math.cos(a) * 5.2, y, z + Math.sin(a) * 5.2, -a - Math.PI / 2, 1.05);
      const b = a + TAU / 6;
      k.place('glassTable', x + Math.cos(b) * 4.6, y, z + Math.sin(b) * 4.6, b, 0.8);
      k.place('ballChair', x + Math.cos(b) * (r - 1.6), y, z + Math.sin(b) * (r - 1.6), -b - Math.PI / 2, 1);
      this.plant(x + Math.cos(b + 0.35) * (r - 1.2), y, z + Math.sin(b + 0.35) * (r - 1.2), 1.2);
      k.place('globeLamp', x + Math.cos(b - 0.35) * (r - 1.0), y, z + Math.sin(b - 0.35) * (r - 1.0), 0);
    }
    // reception by the door
    const da = room.door;
    this.counter(x, z, y, r - 3.4, r - 2.8, da + 0.55, da + 1.15, 'aquaGlass');
    k.place('console', x + Math.cos(da + 0.85) * (r - 1.2), y, z + Math.sin(da + 0.85) * (r - 1.2), -da - 0.85 - Math.PI / 2, 1);
    k.place('vase', x + Math.cos(da + 0.85) * (r - 1.2), y + 0.84, z + Math.sin(da + 0.85) * (r - 1.2), 0, 0.8, { collide: false });
    for (let i = 0; i < 4; i++) { const a = i / 4 * TAU + 0.2; k.place('pendants', x + Math.cos(a) * 6.5, y + h - 1.7, z + Math.sin(a) * 6.5, a, 1.1, { collide: false }); }
    this.spheres(x + Math.cos(da - 0.6) * 6, y, z + Math.sin(da - 0.6) * 6, 7, 1.2);
    for (let i = 0; i < 4; i++) { const a = i / 4 * TAU; this.lamp({ x: x + Math.cos(a) * 6, y: y + h - 0.5, z: z + Math.sin(a) * 6, kind: 'interior', color: 0xf4fbff, always: true }); }
  }

  /** Ground-floor aqua lounge: a curved wall aquarium wraps the far side. */
  aqualounge(room) {
    const { x, z, y, r, h } = room;
    const k = this.kit;
    const back = room.door + Math.PI;
    this.arcTank(x, z, r - 3.0, r - 0.6, back - 1.7, back + 1.7, y, y + 4.6, 40);
    this.ceiling(x, z, y + h, r, 12, true);
    // centre: column with a round bar, stools around it
    this.ctx.B.cyl(M.white, x, y, z, 1.2, 1.4, h, { seg: 32 });
    this.ctx.B.add(new THREE.TorusGeometry(1.32, 0.05, 8, 48).rotateX(Math.PI / 2).translate(x, y + 2.6, z), M.lightAqua, null, { collide: false, uv: false });
    this.counter(x, z, y, 1.4, 2.4, 0, TAU - 0.001, 'greenGlass');
    for (let i = 0; i < 9; i++) { const a = i / 9 * TAU; k.place('stool', x + Math.cos(a) * 3.0, y, z + Math.sin(a) * 3.0, -a + Math.PI / 2, 1); }
    // lounge along the tank: sci-fi curved benches, leather sofas, glass tables, a rug
    for (const off of [-0.9, 0, 0.9]) {
      const a = back + off;
      k.place('sofaScifi', x + Math.cos(a) * (r - 4.6), y, z + Math.sin(a) * (r - 4.6), -a + Math.PI, 1);
      k.place('glassTable', x + Math.cos(a) * (r - 6.3), y, z + Math.sin(a) * (r - 6.3), a, 0.7);
      k.place('pouf', x + Math.cos(a + 0.2) * (r - 7.2), y, z + Math.sin(a + 0.2) * (r - 7.2), a);
    }
    this.rug(x + Math.cos(back) * (r - 6.2), y, z + Math.sin(back) * (r - 6.2), 2.8, 'rug');
    for (const off of [-1.9, 1.9]) { const a = back + off; k.place('sofaLeather', x + Math.cos(a) * (r - 2.2), y, z + Math.sin(a) * (r - 2.2), -a - Math.PI / 2, 1); }
    for (let i = 0; i < 5; i++) { const a = room.door - 1.0 + i * 0.5; this.plant(x + Math.cos(a) * (r - 1.0), y, z + Math.sin(a) * (r - 1.0), 1.1); }
    k.place('omega', x + Math.cos(room.door + 0.9) * (r - 2.5), y, z + Math.sin(room.door + 0.9) * (r - 2.5), 0, 1);
    k.place('omega', x + Math.cos(room.door - 0.9) * (r - 2.5), y, z + Math.sin(room.door - 0.9) * (r - 2.5), 1, 1);
    for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; this.lamp({ x: x + Math.cos(a) * (r * 0.55), y: y + h - 0.5, z: z + Math.sin(a) * (r * 0.55), kind: 'interior', color: 0xf4fbff, always: true }); }
  }

  /** Upper-level green room: glass pods, terrariums, a grass rug (reference 4). */
  greenroom(room) {
    const { x, z, y, r, h } = room;
    const k = this.kit;
    this.ceiling(x, z, y + h, r, 9, true, 'lightGreen');
    this.ctx.B.cyl(M.white, x, y, z, 1.0, 1.0, h, { seg: 32 });
    this.rug(x, y, z, 3.4, 'carpet', 1.05);
    const grass = new THREE.Mesh(new THREE.RingGeometry(1.05, 3.0, 64).rotateX(-Math.PI / 2), this.ctx.terrainGrassMat || M.cushion);
    grass.position.set(x, y + 0.02, z);
    this.add(grass);
    // terrariums: tall glass cylinders with plants inside and green light rings
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * TAU + 0.4;
      const tx = x + Math.cos(a) * (r - 2.0), tz = z + Math.sin(a) * (r - 2.0);
      const B = this.ctx.B;
      B.cyl(M.white, tx, y, tz, 0.95, 1.0, 0.5, { seg: 32 });
      B.cyl(M.white, tx, y + h - 0.6, tz, 1.0, 0.95, 0.6, { seg: 32, collide: false });
      B.add(new THREE.TorusGeometry(0.93, 0.05, 8, 40).rotateX(Math.PI / 2).translate(tx, y + 0.52, tz), M.lightGreen, null, { collide: false, uv: false });
      B.add(new THREE.TorusGeometry(0.93, 0.05, 8, 40).rotateX(Math.PI / 2).translate(tx, y + h - 0.62, tz), M.lightGreen, null, { collide: false, uv: false });
      const g = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, h - 1.1, 32, 1, true), M.glass);
      g.position.set(tx, y + 0.5 + (h - 1.1) / 2, tz); g.userData.noAO = true; g.renderOrder = 3;
      this.add(g);
      this.ctx.collision.addCylinder(tx, y, tz, 0.95, h, 16);
      this.ctx.flora?.put(this.ctx.flora.K.gfern, tx, y + 0.5, tz, 0.9);
      this.ctx.flora?.put(this.ctx.flora.K.banana, tx, y + 0.5, tz, 0.6);
    }
    // green glass pods and white ball chairs around the room
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * TAU;
      const px = x + Math.cos(a) * 4.6, pz = z + Math.sin(a) * 4.6;
      k.place(i % 2 ? 'eggChair' : 'ballChair', px, y, pz, -a - Math.PI / 2, 1);
    }
    k.place('glassTable', x + 3.3, y, z + 3.3, 0, 0.7);
    this.spheres(x - 3, y, z + 2.5, 8, 1.6);
    for (let i = 0; i < 3; i++) { const a = i / 3 * TAU; this.lamp({ x: x + Math.cos(a) * 4, y: y + h - 0.5, z: z + Math.sin(a) * 4, kind: 'interior', color: 0xd8ffe0, always: true }); }
  }

  /** Top-level sky lounge: sectional sofas facing the view, a small aquarium, a bar. */
  skylounge(room) {
    const { x, z, y, r, h } = room;
    const k = this.kit;
    this.ceiling(x, z, y + h, r, 12, true);
    this.ctx.B.cyl(M.white, x, y, z, 1.2, 1.2, h, { seg: 32 });
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * TAU + 0.3;
      k.place('sofaL', x + Math.cos(a) * (r - 3.4), y, z + Math.sin(a) * (r - 3.4), -a + Math.PI / 2, 1);
      k.place('glassTable', x + Math.cos(a) * (r - 5.6), y, z + Math.sin(a) * (r - 5.6), a, 0.75);
      this.rug(x + Math.cos(a) * (r - 4.4), y, z + Math.sin(a) * (r - 4.4), 2.2, 'rug');
      const b = a + TAU / 6;
      this.plant(x + Math.cos(b) * (r - 1.0), y, z + Math.sin(b) * (r - 1.0), 1.2);
      k.place('globeLamp', x + Math.cos(b + 0.2) * (r - 1.4), y, z + Math.sin(b + 0.2) * (r - 1.4), 0);
    }
    this.cylTank(x + Math.cos(room.door + Math.PI) * 4, z + Math.sin(room.door + Math.PI) * 4, y, y + h, 0.9, 10);
    for (let i = 0; i < 4; i++) { const a = i / 4 * TAU; k.place('pendants', x + Math.cos(a) * 5, y + h - 1.65, z + Math.sin(a) * 5, a, 1, { collide: false }); }
    for (let i = 0; i < 4; i++) { const a = i / 4 * TAU; this.lamp({ x: x + Math.cos(a) * 6, y: y + h - 0.5, z: z + Math.sin(a) * 6, kind: 'interior', color: 0xf4fbff, always: true }); }
  }

  /** The plaza's glass info pavilion. */
  pavilion(room) {
    const { x, z, y } = room;
    const k = this.kit;
    k.place('ballChair', x - 1.8, y, z + 1.6, 2.4);
    k.place('ballChair', x - 1.8, y, z - 1.6, 0.8);
    k.place('glassTable', x - 2.4, y, z, 0, 0.6);
    this.plant(x + 2.6, y, z + 2.2, 1);
    this.ceiling(x, z, y + 3.4, 3.8, 6, true);
  }

  update(t, cam) {
    for (const r of this.rooms) r.g.visible = this.noCull || (r.x - cam.x) ** 2 + (r.z - cam.z) ** 2 < 75 * 75;
    this.fish.update(t, cam);
  }
}
