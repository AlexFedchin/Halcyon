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
      tSplat: { value: this.splatTex }, tHeight: { value: this.heightTex },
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
          uniform sampler2D tSplat; uniform sampler2D tHeight; uniform float uSize; uniform float uDecay; uniform float uTime;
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
          // Anti-tiling (as in Last Bastion): every tile of a texture is drawn whole, turned by its
          // own random angle and shifted by a random offset, so inside a tile it is one plain read,
          // as sharp as the texture. Only in a thin band at a seam (NT_BAND of a tile) does a tile
          // fade into its neighbour, keeping its contrast there (variance-preserving blend, Heitz &
          // Neyret). The grid wobbles (a slow noise moves the seams) so no seam runs straight.
          // Explicit gradients: safe inside the branches below.
          #define NT_BAND 0.08
          struct NT { vec2 u0; vec2 u1; vec2 u2; vec2 u3; vec2 c0; vec2 c1; vec2 c2; vec2 c3; vec4 w; vec2 dx; vec2 dy; };
          vec2 ntRot(vec2 v, vec2 cs) { return vec2(cs.x * v.x - cs.y * v.y, cs.y * v.x + cs.x * v.y); }
          vec3 ntHash3(vec2 p) {
            vec3 q = vec3(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)), dot(p, vec2(419.2, 371.9)));
            return fract(sin(q) * 43758.5453);
          }
          void ntTile(vec2 cell, vec2 uv, out vec2 u, out vec2 cs) {
            vec3 h = ntHash3(cell);
            float a = (h.z - 0.5) * 6.2831853;
            cs = vec2(cos(a), sin(a));
            u = ntRot(uv - cell - 0.5, cs) + h.xy * 9.0;
          }
          NT ntBuild(vec2 uv, vec2 dx, vec2 dy) {
            NT n;
            vec2 q = uv + (vec2(hNoise(uv * 0.55 + 3.1), hNoise(uv * 0.55 + 7.7)) - 0.5) * 0.7;
            vec2 c = floor(q), f = fract(q);
            vec2 side = vec2(f.x < 0.5 ? -1.0 : 1.0, f.y < 0.5 ? -1.0 : 1.0);
            vec2 a = 0.5 * (1.0 - smoothstep(0.0, NT_BAND, min(f, 1.0 - f)));
            n.w = vec4((1.0 - a.x) * (1.0 - a.y), a.x * (1.0 - a.y), (1.0 - a.x) * a.y, a.x * a.y);
            ntTile(c, uv, n.u0, n.c0);
            ntTile(c + vec2(side.x, 0.0), uv, n.u1, n.c1);
            ntTile(c + vec2(0.0, side.y), uv, n.u2, n.c2);
            ntTile(c + side, uv, n.u3, n.c3);
            n.dx = dx; n.dy = dy;
            return n;
          }
          vec4 ntTap(sampler2DArray t, NT n, vec2 u, vec2 c, float l) { return textureGrad(t, vec3(u, l), ntRot(n.dx, c), ntRot(n.dy, c)); }
          vec3 ntTapN(NT n, vec2 u, vec2 c, float l) {
            vec3 m = ntTap(tNor, n, u, c, l).xyz * 2.0 - 1.0;
            m.xy = ntRot(m.xy, vec2(c.x, -c.y));   // the tile's normal turned back by its rotation
            return m;
          }
          vec4 ntVP(sampler2DArray t, NT n, float l, vec4 a) {
            vec4 b = ntTap(t, n, n.u1, n.c1, l), c = ntTap(t, n, n.u2, n.c2, l), d = ntTap(t, n, n.u3, n.c3, l);
            vec4 mean = textureLod(t, vec3(0.5, 0.5, l), 10.0);
            vec4 v = (a - mean) * n.w.x + (b - mean) * n.w.y + (c - mean) * n.w.z + (d - mean) * n.w.w;
            return clamp(mean + v * inversesqrt(dot(n.w, n.w)), 0.0, 1.0);
          }
          Lay layNT(NT n, float l) {
            Lay o;
            vec4 c = ntTap(tAlb, n, n.u0, n.c0, l), r = ntTap(tArm, n, n.u0, n.c0, l);
            vec3 nn = ntTapN(n, n.u0, n.c0, l);
            if (n.w.x <= 0.999) {
              c = ntVP(tAlb, n, l, c); r = ntVP(tArm, n, l, r);
              nn = nn * n.w.x + ntTapN(n, n.u1, n.c1, l) * n.w.y + ntTapN(n, n.u2, n.c2, l) * n.w.z + ntTapN(n, n.u3, n.c3, l) * n.w.w;
            }
            o.c = c.rgb; o.n = normalize(nn); o.a = r.rgb;
            return o;
          }
          // one layer at world position p (m) with world gradients gx/gy, tiles of 'size' m; far away
          // a second read at 5.3x the size is blended in, so the mid distance doesn't repeat either
          Lay layAT(vec2 p, vec2 gx, vec2 gy, float size, float l, float seed, float farK) {
            Lay o = layNT(ntBuild(p / size + seed, gx / size, gy / size), l);
            if (farK > 0.01) {
              float S = size * 5.3;
              Lay f = layNT(ntBuild(p / S + seed * 1.7 + 41.0, gx / S, gy / S), l);
              o.c = mix(o.c, f.c, farK * 0.6); o.n = normalize(mix(o.n, f.n, farK * 0.5)); o.a = mix(o.a, f.a, farK * 0.6);
            }
            return o;
          }
          float slopeAt(vec2 wp, float e) {
            vec2 uv = (wp + uSize * 0.5) / uSize, d = vec2(e / uSize, 0.0);
            float hx = texture(tHeight, uv + d.xy).r - texture(tHeight, uv - d.xy).r;
            float hz = texture(tHeight, uv + d.yx).r - texture(tHeight, uv - d.yx).r;
            return 1.0 - normalize(vec3(-hx, 2.0 * e, -hz)).y;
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
          vec2 p = vWPos.xz;
          vec3 gX3 = dFdx(vWPos), gY3 = dFdy(vWPos);
          vec2 gX = gX3.xz, gY = gY3.xz;
          float farK = smoothstep(25.0, 110.0, length(vWPos - cameraPosition));
          // rock where the ground is steep over a few metres, not wherever a small bump tilts: the
          // broad slope keeps cliff faces whole and their grass tops clean (no grass/stone mess)
          float slope = max(1.0 - wn.y, slopeAt(p, 3.0) * 0.95);
          float nA = hFbm(p * 0.045);
          float rockW = smoothstep(0.27, 0.35, slope + (nA - 0.5) * 0.05);
          float mudW = clamp(uDecay * 1.4 - 0.25, 0.0, 1.0) * smoothstep(0.5, 0.75, hFbm(p * 0.02 + 3.0)) * (1.0 - sp.r);
          Lay L = layAT(p, gX, gY, 3.2, 0.0, 0.0, farK);
          L.c *= vec3(1.14, 1.3, 0.7);   // sunny lime lawn
          // grass variation: drier, yellower patches; decay drains it
          float dry = smoothstep(0.45, 0.8, hFbm(p * 0.012 + 11.0));
          L.c *= mix(vec3(1.0), vec3(1.12, 1.02, 0.72), dry * 0.55);
          L.c = mix(L.c, L.c * vec3(1.15, 0.95, 0.62) * 0.92, clamp(uDecay * 1.1, 0.0, 1.0));
          if (sp.g > 0.01) mixL(L, layAT(p, gX, gY, 3.6, 1.0, 31.0, farK), sp.g);
          if (sp.b > 0.01) mixL(L, layAT(p, gX, gY, 5.0, 2.0, 57.0, farK), sp.b);
          if (mudW > 0.01) mixL(L, layAT(p, gX, gY, 4.0, 5.0, 83.0, farK), mudW);
          if (rockW > 0.01) {
            // triplanar rock, every plane anti-tiled
            vec3 bw = pow(abs(wn), vec3(4.0)); bw /= dot(bw, vec3(1.0));
            float rs = 9.0;
            Lay rx = layNT(ntBuild(vWPos.zy / rs + 13.0, gX3.zy / rs, gY3.zy / rs), 3.0);
            Lay ry = layNT(ntBuild(vWPos.xz / rs + 5.0, gX3.xz / rs, gY3.xz / rs), 3.0);
            Lay rz = layNT(ntBuild(vWPos.xy / rs - 29.0, gX3.xy / rs, gY3.xy / rs), 3.0);
            Lay R;
            R.c = (rx.c * bw.x + ry.c * bw.y + rz.c * bw.z) * vec3(1.55, 1.5, 1.45);
            // large-scale tone variation so a long cliff isn't one flat grey
            R.c *= 0.82 + 0.36 * hFbm(vWPos.xz * 0.03 + vWPos.y * 0.05 + 17.0);
            R.a = rx.a * bw.x + ry.a * bw.y + rz.a * bw.z;
            // normals: whiteout-ish blend in world space
            vec3 nx = vec3(0.0, rx.n.y, rx.n.x) * sign(wn.x);
            vec3 ny = vec3(ry.n.x, 0.0, ry.n.y);
            vec3 nz = vec3(rz.n.x, rz.n.y, 0.0) * sign(wn.z);
            vec3 rockW3 = normalize(wn + (nx * bw.x + ny * bw.y + nz * bw.z) * 1.1);
            R.n = vec3(rockW3.x, rockW3.z, max(rockW3.y, 0.1)); // repack to the terrain's tangent frame
            // a clean edge: plain blend, no height-map speckle (that scattered grass blobs over the rock)
            L.c = mix(L.c, R.c, rockW); L.n = normalize(mix(L.n, R.n, rockW)); L.a = mix(L.a, R.a, rockW);
          }
          if (sp.r > 0.01) mixL(L, lay(p / 2.6, 4.0), smoothstep(0.1, 0.9, sp.r));   // paving: a pattern, not anti-tiled
          // macro brightness variation, seen from afar
          L.c *= 0.86 + 0.28 * nA;
          // wet band along the waterline: darker, glossier sand where the swash runs up and back
          float wetK = smoothstep(0.7 + 0.15 * sin(uTime * 0.55 + p.x * 0.04 + p.y * 0.03), 0.05, vWPos.y) * smoothstep(-2.0, -0.2, vWPos.y);
          L.c *= mix(1.0, 0.62, wetK);
          diffuseColor.rgb *= L.c;
        `)
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(max(roughness * L.a.g, 0.82), 0.32, wetK);`)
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
