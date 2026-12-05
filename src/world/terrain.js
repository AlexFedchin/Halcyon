// The island terrain: heightfield queries, chunked LOD mesh and the splat-blended PBR shader.
import * as THREE from 'three';
import { WORLD } from './map.js';
import { generateTerrain } from './terrainGen.js';
import { loadImage } from '../core/assets.js';
import { register, addHook, shared, GLSL_NOISE } from '../render/materials.js';
import { clamp, lerp } from '../core/noise.js';

export const LAYERS = ['grass', 'soil', 'sand', 'rock', 'paving', 'mud'];
const CHUNKS = 16;

export class Terrain {
  constructor(pads) {
    const t0 = performance.now();
    const g = generateTerrain(pads);
    this.h = g.h; this.N = g.N; this.CELL = g.CELL; this.HALF = g.HALF;
    this.splatData = g.splat;
    this.genMs = performance.now() - t0;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
  }

  height(x, z) {
    const { N, CELL, HALF, h } = this;
    const fx = clamp((x + HALF) / CELL, 0, N - 1.0001), fz = clamp((z + HALF) / CELL, 0, N - 1.0001);
    const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j;
    // same triangle split as the mesh (PlaneGeometry style: a-b-d / b-c-d)
    const a = h[j * N + i], b = h[j * N + i + 1], c = h[(j + 1) * N + i], d = h[(j + 1) * N + i + 1];
    if (tx + tz < 1) return a + (b - a) * tx + (c - a) * tz;
    return d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
  }

  normal(x, z, out = new THREE.Vector3()) {
    const e = this.CELL;
    const hx = this.height(x + e, z) - this.height(x - e, z);
    const hz = this.height(x, z + e) - this.height(x, z - e);
    return out.set(-hx, 2 * e, -hz).normalize();
  }

  splat(x, z) {
    const r = WORLD.res;
    const i = clamp(Math.floor((x + this.HALF) / this.CELL), 0, r - 1), j = clamp(Math.floor((z + this.HALF) / this.CELL), 0, r - 1);
    const k = (j * r + i) * 4, s = this.splatData;
    return { path: s[k] / 255, soil: s[k + 1] / 255, sand: s[k + 2] / 255, built: s[k + 3] / 255 };
  }

  /** Surface under a point, for footsteps. */
  surface(x, z) {
    const y = this.height(x, z);
    if (y < WORLD.sea - 0.15) return 'water';
    const s = this.splat(x, z);
    const n = this.normal(x, z);
    if (s.path > 0.5) return 'concrete';
    if (n.y < 0.72) return 'concrete'; // rock reads like stone underfoot
    if (s.sand > 0.5) return 'sand';
    if (s.soil > 0.55) return 'grass';
    return 'grass';
  }

  // ── GPU data ──────────────────────────────────────────────────────────────
  makeTextures() {
    const { N, h } = this;
    const hd = new Float32Array(N * N);
    hd.set(h);
    this.heightTex = new THREE.DataTexture(hd, N, N, THREE.RedFormat, THREE.FloatType);
    this.heightTex.magFilter = this.heightTex.minFilter = THREE.LinearFilter;
    this.heightTex.needsUpdate = true;
    const r = WORLD.res;
    this.splatTex = new THREE.DataTexture(this.splatData, r, r, THREE.RGBAFormat);
    this.splatTex.magFilter = this.splatTex.minFilter = THREE.LinearFilter;
    this.splatTex.needsUpdate = true;
  }

  async loadLayers(size = 1024) {
    const can = document.createElement('canvas');
    can.width = can.height = size;
    const ctx = can.getContext('2d', { willReadFrequently: true });
    const make = async (suffix, srgb) => {
      const data = new Uint8Array(size * size * 4 * LAYERS.length);
      for (let l = 0; l < LAYERS.length; l++) {
        const img = await loadImage(`textures/${LAYERS[l]}_${suffix}.jpg`);
        ctx.drawImage(img, 0, 0, size, size);
        data.set(ctx.getImageData(0, 0, size, size).data, l * size * size * 4);
      }
      const t = new THREE.DataArrayTexture(data, size, size, LAYERS.length);
      t.format = THREE.RGBAFormat;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = 8;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.needsUpdate = true;
      return t;
    };
    this.tAlb = await make('c', true);
    this.tNor = await make('n', false);
    this.tArm = await make('arm', false);
  }

  buildMaterial() {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
    mat.name = 'terrain';
    const u = {
      tAlb: { value: this.tAlb }, tNor: { value: this.tNor }, tArm: { value: this.tArm },
      tSplat: { value: this.splatTex },
      uSize: { value: WORLD.size },
    };
    addHook(mat, 'terrain', (shader) => {
      Object.assign(shader.uniforms, u, { uDecay: shared.uDecay, uTime: shared.uTime });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWNorm;')
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
          vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vWNorm = normalize(mat3(modelMatrix) * objectNormal);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          precision highp sampler2DArray;
          uniform sampler2DArray tAlb; uniform sampler2DArray tNor; uniform sampler2DArray tArm;
          uniform sampler2D tSplat; uniform float uSize; uniform float uDecay; uniform float uTime;
          varying vec3 vWPos; varying vec3 vWNorm;
          ${GLSL_NOISE}
          struct Lay { vec3 c; vec3 n; vec3 a; };
          Lay lay(vec2 uv, float l) {
            Lay o;
            o.c = texture(tAlb, vec3(uv, l)).rgb;
            o.n = texture(tNor, vec3(uv, l)).xyz * 2.0 - 1.0;
            o.a = texture(tArm, vec3(uv, l)).rgb;
            return o;
          }
          // rotate uv per large cell to break repetition
          vec2 rot(vec2 uv, float a) { float s = sin(a), c = cos(a); return mat2(c, -s, s, c) * uv; }
          Lay layAT(vec2 p, float scale, float l) {
            vec2 uv = p * scale;
            Lay a = lay(uv, l);
            Lay b = lay(rot(uv, 1.7) + 0.37, l);
            float m = smoothstep(0.35, 0.65, hNoise(p * 0.035 + l * 7.0));
            Lay o; o.c = mix(a.c, b.c, m); o.n = normalize(mix(a.n, vec3(rot(b.n.xy, -1.7), b.n.z), m)); o.a = mix(a.a, b.a, m);
            return o;
          }
          void mixL(inout Lay base, Lay top, float t) {
            // height-aware transition: AO doubles as a height proxy
            float hb = base.a.r, ht = top.a.r;
            float k = clamp((t * 2.2 - 0.6) + (ht - hb) * 1.2, 0.0, 1.0);
            k = smoothstep(0.0, 1.0, k) * step(0.001, t);
            base.c = mix(base.c, top.c, k); base.n = normalize(mix(base.n, top.n, k)); base.a = mix(base.a, top.a, k);
          }
        `)
        .replace('#include <map_fragment>', `
          vec2 suv = (vWPos.xz + uSize * 0.5) / uSize;
          vec4 sp = texture(tSplat, suv);
          vec3 wn = normalize(vWNorm);
          float slope = 1.0 - wn.y;
          float nA = hFbm(vWPos.xz * 0.045);
          float rockW = smoothstep(0.24, 0.40, slope + (nA - 0.5) * 0.12);
          float mudW = clamp(uDecay * 1.4 - 0.25, 0.0, 1.0) * smoothstep(0.5, 0.75, hFbm(vWPos.xz * 0.02 + 3.0)) * (1.0 - sp.r);
          vec2 p = vWPos.xz;
          Lay L = layAT(p, 1.0 / 3.2, 0.0);
          L.c *= vec3(1.14, 1.3, 0.7);   // sunny lime lawn
          // grass variation: drier, yellower patches; decay drains it
          float dry = smoothstep(0.45, 0.8, hFbm(p * 0.012 + 11.0));
          L.c *= mix(vec3(1.0), vec3(1.12, 1.02, 0.72), dry * 0.55);
          L.c = mix(L.c, L.c * vec3(1.15, 0.95, 0.62) * 0.92, clamp(uDecay * 1.1, 0.0, 1.0));
          if (sp.g > 0.01) mixL(L, layAT(p, 1.0 / 3.6, 1.0), sp.g);
          if (sp.b > 0.01) mixL(L, layAT(p, 1.0 / 5.0, 2.0), sp.b);
          if (mudW > 0.01) mixL(L, layAT(p, 1.0 / 4.0, 5.0), mudW);
          if (rockW > 0.01) {
            // triplanar rock
            vec3 bw = pow(abs(wn), vec3(4.0)); bw /= dot(bw, vec3(1.0));
            float rs = 1.0 / 9.0;
            Lay rx = lay(vWPos.zy * rs, 3.0), ry = lay(vWPos.xz * rs, 3.0), rz = lay(vWPos.xy * rs, 3.0);
            Lay R;
            R.c = (rx.c * bw.x + ry.c * bw.y + rz.c * bw.z) * vec3(1.55, 1.5, 1.45);
            R.a = rx.a * bw.x + ry.a * bw.y + rz.a * bw.z;
            // normals: whiteout-ish blend in world space
            vec3 nx = vec3(0.0, rx.n.y, rx.n.x) * sign(wn.x);
            vec3 ny = vec3(ry.n.x, 0.0, ry.n.y);
            vec3 nz = vec3(rz.n.x, rz.n.y, 0.0) * sign(wn.z);
            R.n = vec3(0.0, 0.0, 1.0) + vec3(0.0); // placeholder (tangent space)
            vec3 rockW3 = normalize(wn + (nx * bw.x + ny * bw.y + nz * bw.z) * 1.1);
            R.n = vec3(rockW3.x, rockW3.z, max(rockW3.y, 0.1)); // repack to the terrain's tangent frame
            mixL(L, R, rockW);
          }
          if (sp.r > 0.01) mixL(L, layAT(p, 1.0 / 2.6, 4.0), smoothstep(0.1, 0.9, sp.r));
          // macro brightness variation, seen from afar
          L.c *= 0.86 + 0.28 * nA;
          diffuseColor.rgb *= L.c;
        `)
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor = max(roughness * L.a.g, 0.82);`)
        .replace('#include <metalnessmap_fragment>', `float metalnessFactor = metalness * L.a.b;`)
        .replace('#include <normal_fragment_maps>', `
          {
            // terrain tangent frame: T = +X, B = +Z, N = up (good for gentle slopes)
            vec3 tn = L.n;
            vec3 nW = normalize(wn * tn.z + vec3(1.0, 0.0, 0.0) * tn.x + vec3(0.0, 0.0, 1.0) * tn.y);
            nW = normalize(mix(wn, nW, 0.9));
            normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
          }
        `)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          reflectedLight.indirectDiffuse *= mix(1.0, L.a.r, 0.85);
          reflectedLight.indirectSpecular *= L.a.r;
        `);
    });
    register(mat);
    this.material = mat;
    return mat;
  }

  buildMesh() {
    const cells = WORLD.res / CHUNKS;
    this.chunks = [];
    for (let cj = 0; cj < CHUNKS; cj++) for (let ci = 0; ci < CHUNKS; ci++) {
      const lod0 = new THREE.Mesh(this.chunkGeometry(ci, cj, cells, 1, false), this.material);
      const lod1 = new THREE.Mesh(this.chunkGeometry(ci, cj, cells, 4, true), this.material);
      const lod2 = new THREE.Mesh(this.chunkGeometry(ci, cj, cells, 16, true), this.material);
      for (const m of [lod0, lod1, lod2]) { m.receiveShadow = true; m.castShadow = true; m.matrixAutoUpdate = false; this.group.add(m); }
      const cx = -this.HALF + (ci + 0.5) * cells * this.CELL, cz = -this.HALF + (cj + 0.5) * cells * this.CELL;
      this.chunks.push({ cx, cz, lods: [lod0, lod1, lod2] });
    }
    // sea floor beyond the heightfield, out to the horizon
    const floorGeo = new THREE.RingGeometry(this.HALF * 0.98, 6000, 64, 1);
    floorGeo.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(floorGeo, new THREE.MeshStandardMaterial({ color: 0x9a8a6a, roughness: 1 }));
    floor.position.y = -27;
    register(floor.material);
    this.group.add(floor);
    return this.group;
  }

  chunkGeometry(ci, cj, cells, step, skirt) {
    const { N, h, CELL, HALF } = this;
    const n = cells / step;
    const verts = (n + 1) * (n + 1);
    const extra = skirt ? 4 * (n + 1) : 0;
    const pos = new Float32Array((verts + extra) * 3);
    const nor = new Float32Array((verts + extra) * 3);
    const H = (i, j) => h[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)];
    let k = 0;
    const put = (i, j, dy) => {
      const x = -HALF + i * CELL, z = -HALF + j * CELL;
      pos[k * 3] = x; pos[k * 3 + 1] = H(i, j) + dy; pos[k * 3 + 2] = z;
      const hx = H(i + 1, j) - H(i - 1, j), hz = H(i, j + 1) - H(i, j - 1);
      const l = Math.hypot(hx, 2 * CELL, hz);
      nor[k * 3] = -hx / l; nor[k * 3 + 1] = 2 * CELL / l; nor[k * 3 + 2] = -hz / l;
      k++;
    };
    const i0 = ci * cells, j0 = cj * cells;
    for (let b = 0; b <= n; b++) for (let a = 0; a <= n; a++) put(i0 + a * step, j0 + b * step, 0);
    const idx = [];
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
      const p = b * (n + 1) + a;
      idx.push(p, p + n + 1, p + 1, p + 1, p + n + 1, p + n + 2);
    }
    if (skirt) {
      const drop = -2.5 * step;
      const edge = (list) => {
        const start = k;
        for (const [a, b] of list) put(i0 + a * step, j0 + b * step, drop);
        for (let q = 0; q < list.length - 1; q++) {
          const [a1, b1] = list[q], [a2, b2] = list[q + 1];
          const t1 = b1 * (n + 1) + a1, t2 = b2 * (n + 1) + a2;
          const s1 = start + q, s2 = start + q + 1;
          idx.push(t1, s1, t2, t2, s1, s2, t1, t2, s1, t2, s2, s1); // both windings
        }
      };
      const top = [], bottom = [], left = [], right = [];
      for (let a = 0; a <= n; a++) { top.push([a, 0]); bottom.push([a, n]); }
      for (let b = 0; b <= n; b++) { left.push([0, b]); right.push([n, b]); }
      edge(top); edge(bottom); edge(left); edge(right);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }

  /** Pick LODs by distance to the camera. */
  update(camPos, lodScale = 1) {
    for (const c of this.chunks) {
      const d = Math.hypot(c.cx - camPos.x, c.cz - camPos.z);
      const l = d < 150 * lodScale ? 0 : d < 420 * lodScale ? 1 : 2;
      for (let q = 0; q < 3; q++) { c.lods[q].visible = q === l; c.lods[q].castShadow = d < 360; }
    }
  }
}

export { lerp };
