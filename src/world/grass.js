// GPU grass and wildflowers. Each layer is one instanced draw: blades are scattered over a square
// of side S and wrapped around the camera (a blade stays put in the world until it leaves the
// square and reappears on the far side, where it is faded out). Height and density come from the
// terrain heightfield and splat textures, read in the vertex shader.
import * as THREE from 'three';
import { register, addHook, shared, GLSL_NOISE } from '../render/materials.js';
import { WORLD } from './map.js';
import { rng } from '../core/noise.js';

function bladeGeometry(segments = 5) {
  const pos = [], idx = [];
  for (let s = 0; s <= segments; s++) {
    const t = s / segments;
    const w = (1 - t * t * 0.9) * 0.5;
    if (s === segments) { pos.push(0, 1, 0); break; }
    pos.push(-w, t, 0, w, t, 0);
  }
  for (let s = 0; s < segments - 1; s++) {
    const a = s * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const top = segments * 2;
  idx.push(top - 2, top - 1, top);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}

function flowerGeometry() {
  // stem (thin quad) + head (two crossed quads, petals cut out in the shader)
  const pos = [
    -0.02, 0, 0, 0.02, 0, 0, -0.02, 1, 0, 0.02, 1, 0,                         // stem
    -0.5, 0.9, -0.5, 0.5, 0.9, -0.5, -0.5, 1.05, 0.5, 0.5, 1.05, 0.5,          // head, lying flat-ish
  ];
  const uv = [0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 1, 1];
  const kind = [0, 0, 0, 0, 1, 1, 1, 1];
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  g.setAttribute('aUv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  g.setIndex([0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6]);
  return g;
}

export class GrassLayer {
  /**
   * @param {object} o
   *  S: side of the wrapping square, count: blades, inner/outer: fade radii,
   *  w/h: blade width/height (m), flowers: true for the flower layer
   */
  constructor(terrain, o) {
    this.o = o;
    const geo = o.flowers ? flowerGeometry() : bladeGeometry(o.segments || 5);
    const r = rng(o.seed || 11);
    const off = new Float32Array(o.count * 2);
    const rnd = new Float32Array(o.count * 4);
    for (let i = 0; i < o.count; i++) {
      off[i * 2] = (r() - 0.5) * o.S; off[i * 2 + 1] = (r() - 0.5) * o.S;
      rnd[i * 4] = r() * Math.PI * 2; rnd[i * 4 + 1] = r(); rnd[i * 4 + 2] = r(); rnd[i * 4 + 3] = r();
    }
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(off, 2));
    geo.setAttribute('aRand', new THREE.InstancedBufferAttribute(rnd, 4));
    geo.instanceCount = o.count;

    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: o.flowers ? 0.7 : 0.82, metalness: 0, side: THREE.DoubleSide });
    mat.name = o.flowers ? 'flowers' : 'grass';
    this.u = {
      tHeight: { value: terrain.heightTex }, tSplat: { value: terrain.splatTex },
      uSize: { value: WORLD.size }, uS: { value: o.S }, uCam: { value: new THREE.Vector2() },
      uInner: { value: o.inner }, uOuter: { value: o.outer },
      uBlade: { value: new THREE.Vector2(o.w, o.h) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) },
      uFwd: { value: new THREE.Vector2(0, -1) }, uCosView: { value: -1 },
    };
    const flowers = !!o.flowers;
    addHook(mat, flowers ? 'flowers' : 'grass' + o.S, (shader) => {
      Object.assign(shader.uniforms, this.u, {
        uTime: shared.uTime, uWind: shared.uWind, uWindStrength: shared.uWindStrength, uDecay: shared.uDecay, uPlayer: shared.uPlayer,
      });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec2 aOffset; attribute vec4 aRand; ${flowers ? 'attribute float aKind; attribute vec2 aUv;' : ''}
          uniform sampler2D tHeight; uniform sampler2D tSplat; uniform float uSize; uniform float uS; uniform vec2 uCam;
          uniform float uInner; uniform float uOuter; uniform vec2 uBlade; uniform float uTime; uniform vec2 uWind;
          uniform float uWindStrength; uniform float uDecay; uniform vec3 uPlayer;
          uniform vec2 uFwd; uniform float uCosView;
          varying vec3 vGCol; varying float vTip; varying vec2 vFUv; varying float vKind;
          ${GLSL_NOISE}`)
        .replace('#include <beginnormal_vertex>', `
          vec2 wp = aOffset + uS * floor((uCam - aOffset) / uS + 0.5);
          // blades outside this layer's ring skip every texture read (most of a wide layer's square)
          float dist = length(wp - uCam);
          // the layer thins out over a wide band by dropping blades one by one (each has its own
          // threshold), instead of shrinking them all in a narrow ring: no visible edge where the
          // dense grass ends
          float fadeOut = smoothstep(uOuter, uOuter * 0.55, dist), fadeIn = smoothstep(uInner * 0.6, uInner, dist);
          float keep = fract(aRand.w * 7.31 + aRand.y * 3.17);
          float fade = step(keep, fadeOut) * step(keep, fadeIn) * (0.75 + 0.25 * min(fadeOut, fadeIn));
          // blades outside the view (behind or beside the camera) skip all work
          if (dist > 4.0 && dot((wp - uCam) / dist, uFwd) < uCosView) fade = 0.0;
          vec2 suv = (wp + uSize * 0.5) / uSize;
          float th = 0.0, mask = 0.0, patchN = 0.5;
          vec3 gN = vec3(0.0, 1.0, 0.0);
          if (fade > 0.02) {
            th = texture2D(tHeight, suv).r;
            float e = 1.5 / uSize;
            float tx = texture2D(tHeight, suv + vec2(e, 0.0)).r - texture2D(tHeight, suv - vec2(e, 0.0)).r;
            float tz = texture2D(tHeight, suv + vec2(0.0, e)).r - texture2D(tHeight, suv - vec2(0.0, e)).r;
            gN = normalize(vec3(-tx, 3.0, -tz));
            vec4 sp = texture2D(tSplat, suv);
            patchN = hNoise(wp * 0.05 + aRand.w * 0.1);
            mask = (1.0 - smoothstep(0.15, 0.5, sp.r)) * (1.0 - smoothstep(0.2, 0.6, sp.b)) * (1.0 - sp.a);
            mask *= mix(1.0, 0.35 + 0.65 * patchN, sp.g);              // patchy on forest floor
            mask *= smoothstep(0.62, 0.8, gN.y);                         // not on rock
            if (mask > 0.02) {
              // nor where the terrain shader paints rock (its slope over a few metres)
              float e3 = 3.0 / uSize;
              float bx = texture2D(tHeight, suv + vec2(e3, 0.0)).r - texture2D(tHeight, suv - vec2(e3, 0.0)).r;
              float bz = texture2D(tHeight, suv + vec2(0.0, e3)).r - texture2D(tHeight, suv - vec2(0.0, e3)).r;
              float bs = 1.0 - normalize(vec3(-bx, 6.0, -bz)).y;
              mask *= 1.0 - smoothstep(0.24, 0.31, bs * 0.95);
            }
            mask *= smoothstep(0.4, 1.1, th);                            // not underwater / wet sand
            ${flowers ? 'mask *= smoothstep(0.55, 0.7, hNoise(wp * 0.03 + 7.0)) * step(aRand.y, 0.85 - uDecay * 0.8);' : ''}
          }
          float hs = mix(0.55, 1.25, aRand.y) * (0.75 + 0.5 * patchN) * mix(1.0, 0.75, uDecay);
          float sc = mask * fade;
          vec3 objectNormal = normal;
          vec3 transformed;
          if (sc < 0.04) { transformed = vec3(0.0, -1000.0, 0.0); }
          else {
            float H = uBlade.y * hs * ${flowers ? '(0.6 + aRand.z * 0.6)' : 'sc'};
            float W = uBlade.x * (0.7 + aRand.z * 0.6);
            float t = position.y;
            float ca = cos(aRand.x), sa = sin(aRand.x);
            vec3 p = vec3(position.x * W ${flowers ? '* (aKind > 0.5 ? 0.09 + aRand.z * 0.05 : 1.0)' : ''}, t * H, ${flowers ? 'position.z * (aKind > 0.5 ? 0.09 + aRand.z * 0.05 : 1.0)' : '0.0'});
            p.xz = mat2(ca, -sa, sa, ca) * p.xz;
            // natural lean + wind (gusts travel across the field)
            // wind: gusts are bands that sweep across the field downwind (long across the wind, short
            // along it), wandering paths of moving grass with calm lanes between them
            vec2 wd = normalize(uWind + vec2(1e-4));
            vec2 wq = vec2(dot(wp, wd), dot(wp, vec2(-wd.y, wd.x)));
            float front = hNoise(vec2(wq.x * 0.045 - uTime * 0.55, wq.y * 0.012 + 3.0));
            float lane = hNoise(vec2(wq.x * 0.008 - uTime * 0.05, wq.y * 0.03 + 11.0));
            float gust = smoothstep(0.5, 0.85, front) * smoothstep(0.25, 0.65, lane);
            float calm = 0.25 + 0.75 * gust;
            float sway = sin(uTime * (1.6 + gust * 1.6) + wq.x * 0.5 + aRand.w * 6.0) * 0.16 * calm;
            vec2 bend = vec2(cos(aRand.x * 1.7), sin(aRand.x * 1.7)) * (0.15 + aRand.w * 0.25) * mix(1.0, 1.8, uDecay);
            bend += uWind * uWindStrength * (0.22 + gust * 1.5) + wd * sway * uWindStrength;
            // the player pushes grass aside
            vec2 toP = wp - uPlayer.xz;
            float pd = length(toP);
            bend += (pd < 1.3 && abs(uPlayer.y - th) < 2.0) ? normalize(toP + 1e-4) * (1.3 - pd) * 1.6 : vec2(0.0);
            float k = t * t;
            p.xz += bend * k * H;
            p.y -= length(bend) * k * H * 0.35;
            transformed = vec3(wp.x, th, wp.y) + p;
            objectNormal = normalize(mix(vec3(-sa, 0.0, ca), gN, ${flowers ? '0.5' : '0.65'}));
          }
          float colVar = aRand.z;
          vec3 c0 = mix(vec3(0.13, 0.36, 0.035), vec3(0.22, 0.48, 0.05), colVar);
          vec3 c1 = mix(vec3(0.50, 0.80, 0.14), vec3(0.70, 0.90, 0.22), colVar * patchN);
          vec3 dryC = vec3(0.62, 0.55, 0.28);
          vGCol = mix(c0, c1, position.y);
          vGCol = mix(vGCol, dryC * mix(0.6, 1.0, position.y), clamp(uDecay * 1.2 * (0.5 + patchN), 0.0, 0.9));
          vTip = position.y;
          vFUv = ${flowers ? 'aUv' : 'vec2(0.0)'};
          vKind = ${flowers ? 'aKind' : '0.0'};
          ${flowers ? `
          vec3 fc = aRand.w < 0.3 ? vec3(1.0, 1.0, 0.96) : aRand.w < 0.55 ? vec3(1.0, 0.86, 0.15) : aRand.w < 0.75 ? vec3(0.95, 0.55, 0.8) : vec3(0.45, 0.65, 1.0);
          if (aKind > 0.5) vGCol = mix(fc, vec3(0.35, 0.3, 0.25), uDecay * 0.8);
          else vGCol = vec3(0.15, 0.35, 0.08);` : ''}
        `)
        .replace('#include <begin_vertex>', '');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vGCol; varying float vTip; varying vec2 vFUv; varying float vKind;
          uniform vec3 uSunDir; uniform vec3 uSunCol;`)
        .replace('#include <map_fragment>', `
          ${flowers ? `
          if (vKind > 0.5) {
            vec2 q = vFUv - 0.5;
            float a = atan(q.y, q.x);
            float r = length(q);
            float petal = 0.32 + 0.14 * cos(a * 5.0);
            if (r > petal) discard;
            diffuseColor.rgb = r < 0.09 ? vec3(1.0, 0.75, 0.1) : vGCol;
          } else diffuseColor.rgb = vGCol;` : `
          diffuseColor.rgb = vGCol * (0.55 + 0.45 * vTip);`}
        `)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          {
            // light through the blades when looking toward the sun
            vec3 V = normalize(vViewPosition);
            vec3 L = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
            float back = pow(clamp(dot(V, L), 0.0, 1.0), 3.0);
            totalEmissiveRadiance += vGCol * uSunCol * (back * 0.6 + 0.06) * vTip;
          }`);
    });
    register(mat);
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.userData.noAO = true;
    this.mesh.name = o.flowers ? 'flowers' : 'grass';
  }

  update(cam, sunDir, sunCol, camera) {
    this.u.uCam.value.set(cam.x, cam.z);
    this.u.uSunDir.value.copy(sunDir);
    this.u.uSunCol.value.copy(sunCol);
    if (camera) {
      // horizontal view cone (+ a margin, wider when looking down) for the vertex early-out
      const d = camera.getWorldDirection(_d);
      const hl = Math.hypot(d.x, d.z);
      const halfH = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.aspect);
      const pitch = Math.abs(Math.atan2(d.y, hl));
      const a = halfH + 0.3 + pitch * 1.4;
      if (hl < 1e-3 || a >= Math.PI) this.u.uCosView.value = -2;
      else { this.u.uFwd.value.set(d.x / hl, d.z / hl); this.u.uCosView.value = Math.cos(a); }
    }
  }
}

const _d = new THREE.Vector3();

export function buildGrass(terrain, quality) {
  const q = quality.grass; // 0..3
  const layers = [];
  if (q <= 0) return layers;
  // Overlapping layers whose density falls off gradually with distance while the blades get
  // wider; each fades over a long band into the next. Blades outside the view are skipped in the
  // vertex shader, which pays for denser and farther grass than before.
  const near = [0, 90000, 180000, 280000][q];
  const mid = [0, 50000, 110000, 170000][q];
  layers.push(new GrassLayer(terrain, { S: 64, count: near, inner: 0, outer: 32, w: 0.07, h: 0.55, seed: 3 }));
  layers.push(new GrassLayer(terrain, { S: 150, count: mid, inner: 22, outer: 75, w: 0.13, h: 0.6, segments: 3, seed: 5 }));
  layers.push(new GrassLayer(terrain, { S: 110, count: [0, 8000, 14000, 20000][q], inner: 0, outer: 52, w: 1, h: 0.42, flowers: true, seed: 9 }));
  // far: wide blades out to ~150 m, then a sparse distant ring to ~260 m; with the terrain's grass
  // tint beneath, the field has no edge around the player
  layers.push(new GrassLayer(terrain, { S: 300, count: [0, 30000, 90000, 140000][q], inner: 55, outer: 150, w: 0.26, h: 0.66, segments: 2, seed: 7 }));
  layers.push(new GrassLayer(terrain, { S: 540, count: [0, 0, 60000, 100000][q], inner: 115, outer: 260, w: 0.42, h: 0.75, segments: 1, seed: 13 }));
  return layers;
}
