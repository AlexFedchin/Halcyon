// Water: ocean/lagoon, the creek ribbon and pools. A physically lit (PBR + environment map)
// transparent surface with two scrolling wave normal layers, depth tint from the terrain
// heightfield, shoreline foam and a fresnel-driven opacity.
import * as THREE from 'three';
import { register, addHook, shared, GLSL_NOISE } from '../render/materials.js';
import { WORLD, CREEK } from './map.js';

function waveNormalTexture(size = 256) {
  // periodic height field (integer frequencies tile seamlessly) -> normals
  const hgt = new Float32Array(size * size);
  const waves = [];
  let seed = 3;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 28; k++) {
    const f = 1 + Math.floor(rnd() * (k < 8 ? 4 : 14));
    const a = rnd() * Math.PI * 2;
    waves.push({ kx: Math.round(Math.cos(a) * f), ky: Math.round(Math.sin(a) * f), amp: 1 / (f * 1.2), ph: rnd() * 6.28 });
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let s = 0;
    for (const w of waves) s += w.amp * Math.sin(((w.kx * x + w.ky * y) / size) * Math.PI * 2 + w.ph);
    hgt[y * size + x] = s;
  }
  const data = new Uint8Array(size * size * 4);
  const H = (x, y) => hgt[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * 2.2, dy = (H(x, y + 1) - H(x, y - 1)) * 2.2;
    const l = Math.hypot(dx, dy, 1);
    const i = (y * size + x) * 4;
    data[i] = (-dx / l * 0.5 + 0.5) * 255; data[i + 1] = (-dy / l * 0.5 + 0.5) * 255; data[i + 2] = (1 / l * 0.5 + 0.5) * 255; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

let normalTex = null;

export function waterMaterial(terrain, { ocean = true, flow = null, depth = 1.2, tint = null } = {}) {
  normalTex = normalTex || waveNormalTexture();
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.06, metalness: 0.0, transparent: true, depthWrite: false,
    envMapIntensity: 1.25,
  });
  mat.name = ocean ? 'ocean' : 'water';
  const u = {
    tWave: { value: normalTex }, tHeight: { value: terrain.heightTex }, uSize: { value: WORLD.size },
    uFixedDepth: { value: ocean ? -1 : depth },
    uShallow: { value: new THREE.Color(tint?.shallow ?? 0x6ff7ff) },
    uDeep: { value: new THREE.Color(tint?.deep ?? 0x1280d0) },
    uFlow: { value: flow ? 1 : 0 },
  };
  mat.userData.waterUniforms = u;
  addHook(mat, ocean ? 'ocean' : flow ? 'creek' : 'pool', (shader) => {
    Object.assign(shader.uniforms, u, { uTime: shared.uTime, uDecay: shared.uDecay, uNight: shared.uNight, uWind: shared.uWind });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec2 vUv2; attribute vec2 flowUv;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #ifdef USE_FLOWUV
        vUv2 = flowUv;
        #else
        vUv2 = vWPos.xz;
        #endif`);
    if (flow) shader.vertexShader = '#define USE_FLOWUV\n' + shader.vertexShader;
    if (ocean) {
      // real waves near the player: a few Gerstner trains around the wind, flattened in shallow
      // water (the shore stays clean) and with distance; their normal goes to the fragment shader
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D tHeight; uniform float uSize; uniform float uTime; uniform vec2 uWind;
          varying vec3 vGN; varying float vCrest;
          void gerst(vec2 p, vec2 dir, float L, float A, float Q, inout vec3 d, inout vec3 nT, inout vec3 nB) {
            float k = 6.2831853 / L, w = sqrt(9.8 * k);
            float f = k * dot(dir, p) - w * uTime;
            float c = cos(f), s = sin(f);
            d += vec3(dir.x * Q * A * c, A * s, dir.y * Q * A * c);
            nT += vec3(-dir.x * dir.x * Q * A * k * s, dir.x * A * k * c, -dir.x * dir.y * Q * A * k * s);
            nB += vec3(-dir.x * dir.y * Q * A * k * s, dir.y * A * k * c, -dir.y * dir.y * Q * A * k * s);
          }`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          {
            vec3 wp0 = (modelMatrix * vec4(transformed, 1.0)).xyz;
            float th = texture2D(tHeight, clamp((wp0.xz + uSize * 0.5) / uSize, 0.0, 1.0)).r;
            float depthK = smoothstep(0.4, 5.0, wp0.y - th);
            float distK = 1.0 - smoothstep(120.0, 420.0, length(wp0.xz - cameraPosition.xz));
            float amp = depthK * distK;
            vec2 wd = normalize(uWind + vec2(1e-3));
            vec2 wd2 = vec2(wd.x * 0.8 - wd.y * 0.6, wd.x * 0.6 + wd.y * 0.8), wd3 = vec2(wd.x * 0.85 + wd.y * 0.53, -wd.x * 0.53 + wd.y * 0.85);
            vec3 d = vec3(0.0), nT = vec3(1.0, 0.0, 0.0), nB = vec3(0.0, 0.0, 1.0);
            gerst(wp0.xz, wd, 17.0, 0.22 * amp, 0.55, d, nT, nB);
            gerst(wp0.xz, wd2, 9.5, 0.12 * amp, 0.6, d, nT, nB);
            gerst(wp0.xz, wd3, 5.3, 0.06 * amp, 0.7, d, nT, nB);
            gerst(wp0.xz, vec2(-wd.y, wd.x), 3.1, 0.03 * amp, 0.6, d, nT, nB);
            transformed += d;
            vGN = normalize(cross(nB, nT));
            vCrest = d.y / max(0.43 * amp, 0.05);
          }`);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tWave; uniform sampler2D tHeight; uniform float uSize; uniform float uFixedDepth;
        uniform vec3 uShallow; uniform vec3 uDeep; uniform float uTime; uniform float uDecay; uniform float uNight; uniform float uFlow;
        varying vec3 vWPos; varying vec2 vUv2;
        ${ocean ? 'varying vec3 vGN; varying float vCrest;' : 'const vec3 vGN = vec3(0.0, 1.0, 0.0); const float vCrest = 0.0;'}
        ${GLSL_NOISE}
        // animated caustics (tileable on a 2*pi domain)
        float caustic(vec2 p, float t) {
          p = mod(p, 6.2831853) - 250.0;
          vec2 i = p; float c = 1.0; float inten = 0.005;
          for (int n = 0; n < 4; n++) {
            float tt = t * (1.0 - (3.5 / float(n + 1)));
            i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
            c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
          }
          c /= 4.0; c = 1.17 - pow(c, 1.4);
          return clamp(pow(abs(c), 8.0), 0.0, 1.5);
        }
        float wDepth() {
          if (uFixedDepth > 0.0) return uFixedDepth;
          float th = texture2D(tHeight, (vWPos.xz + uSize * 0.5) / uSize).r;
          return max(vWPos.y - th, 0.0);
        }`)
      .replace('#include <map_fragment>', `
        float dep = wDepth();
        float camDist = length(cameraPosition - vWPos);
        vec3 shallow = mix(uShallow, vec3(0.42, 0.55, 0.38), uDecay * 0.8);
        vec3 deep = mix(uDeep, vec3(0.06, 0.16, 0.14), uDecay * 0.85);
        vec3 wcol = mix(shallow, deep, smoothstep(0.0, 6.0, dep));
        float cau = 0.0;
        if (dep < 4.5 && camDist < 220.0) cau = caustic(vWPos.xz * 0.9, uTime * 0.6) * smoothstep(4.5, 0.2, dep) * smoothstep(220.0, 120.0, camDist);
        wcol += vec3(0.75, 1.0, 1.0) * cau * 0.45 * (1.0 - uDecay);
        // light through the wave crests: brighter turquoise where a crest thins out
        float sss = clamp(vCrest, 0.0, 1.0) * smoothstep(1.0, 4.0, dep);
        wcol += vec3(0.05, 0.32, 0.28) * sss * (1.0 - uNight);
        wcol *= mix(1.0, 0.25, uNight);
        diffuseColor.rgb = wcol;
        // shoreline foam
        float foamN = hNoise(vWPos.xz * 0.6 + vec2(uTime * 0.15, 0.0)) * hNoise(vWPos.xz * 1.7 - uTime * 0.1);
        float shore = 1.0 - smoothstep(0.0, 0.9, dep);
        float bands = smoothstep(0.55, 0.9, sin(dep * 9.0 - uTime * 1.6) * 0.5 + 0.5) * smoothstep(1.4, 0.2, dep);
        float foam = clamp(shore * 0.8 * foamN * 2.2 + bands * foamN * 1.4, 0.0, 1.0) * (uFixedDepth > 0.0 ? 0.0 : 1.0);
        // whitecaps on the highest crests offshore, streaked by noise
        float caps = smoothstep(0.72, 1.0, vCrest) * smoothstep(0.55, 0.85, hNoise(vWPos.xz * 0.35 + uTime * 0.2)) * smoothstep(3.0, 8.0, dep);
        foam = max(foam, caps * 0.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95) * mix(1.0, 0.3, uNight), foam);
        float fres = pow(1.0 - abs(dot(normalize(cameraPosition - vWPos), vec3(0.0, 1.0, 0.0))), 4.0);
        diffuseColor.a = clamp(mix(0.35, 0.94, smoothstep(0.0, 4.0, dep)) + fres * 0.5 + foam, 0.0, 1.0);
        diffuseColor.a *= smoothstep(0.0, 0.08, dep + (uFixedDepth > 0.0 ? 1.0 : 0.0));
      `)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.6, foam) + smoothstep(200.0, 2000.0, camDist) * 0.08;')
      .replace('#include <normal_fragment_maps>', `
        {
          vec2 p = vUv2;
          vec2 fl = uFlow > 0.5 ? vec2(0.0, -uTime * 0.6) : vec2(0.0);
          vec3 n1 = texture2D(tWave, p * 0.045 + vec2(uTime * 0.011, uTime * 0.007) + fl * 0.4).xyz * 2.0 - 1.0;
          vec3 n2 = texture2D(tWave, p * 0.11 + vec2(-uTime * 0.017, uTime * 0.013) + fl).xyz * 2.0 - 1.0;
          vec3 n3 = texture2D(tWave, p * 0.006 + vec2(uTime * 0.002, -uTime * 0.003)).xyz * 2.0 - 1.0;
          vec2 slope = (n1.xy * 0.55 + n2.xy * 0.4 + n3.xy * 0.6);
          slope *= mix(1.0, 0.25, smoothstep(60.0, 900.0, camDist));
          // fine ripples (a fourth, small and fast layer) on top of the wave trains' own normal
          vec3 n4 = texture2D(tWave, p * 0.31 + vec2(uTime * 0.035, -uTime * 0.028)).xyz * 2.0 - 1.0;
          slope += n4.xy * 0.25 * (1.0 - smoothstep(20.0, 120.0, camDist));
          vec3 gn = normalize(vGN);
          vec3 nW = normalize(gn * 2.2 + vec3(slope.x, 0.0, slope.y));
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        }`);
  });
  register(mat);
  return mat;
}

/**
 * The ocean's wave height at (x, z) and time t: the same Gerstner trains as the vertex shader
 * (wind from shared.uWind, flattened in shallow water and far from the camera), so floating
 * things ride the waves the player sees.
 */
export function oceanHeight(x, z, t, terrain, cam) {
  const th = terrain.height(x, z);
  const depthK = smoothstepJS(0.4, 5.0, WORLD.sea - th);
  const distK = 1 - smoothstepJS(120, 420, Math.hypot(x - cam.x, z - cam.z));
  const amp = depthK * distK;
  if (amp <= 0) return 0;
  const w = shared.uWind.value;
  let wx = w.x + 1e-3, wz = w.y + 1e-3;
  const l = Math.hypot(wx, wz); wx /= l; wz /= l;
  const trains = [[wx, wz, 17.0, 0.22], [wx * 0.8 - wz * 0.6, wx * 0.6 + wz * 0.8, 9.5, 0.12], [wx * 0.85 + wz * 0.53, -wx * 0.53 + wz * 0.85, 5.3, 0.06], [-wz, wx, 3.1, 0.03]];
  let y = 0;
  for (const [dx, dz, L, A] of trains) {
    const k = 6.2831853 / L, om = Math.sqrt(9.8 * k);
    y += A * amp * Math.sin(k * (dx * x + dz * z) - om * t);
  }
  return y;
}
function smoothstepJS(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

/** Radial grid for the sea: dense around its centre (kept under the camera), sparse to the horizon. */
function oceanGrid(segs = 192, rings = 150, maxR = 9000) {
  const pos = [0, 0, 0], idx = [];
  const R = (i) => Math.min(maxR, 1.2 * (Math.exp(i * 0.062) - 1));
  for (let i = 1; i <= rings; i++) {
    const r = R(i);
    for (let a = 0; a < segs; a++) { const t = a / segs * Math.PI * 2; pos.push(Math.cos(t) * r, 0, -Math.sin(t) * r); }
  }
  for (let a = 0; a < segs; a++) idx.push(0, 1 + a, 1 + ((a + 1) % segs));
  for (let i = 1; i < rings; i++) {
    const o0 = 1 + (i - 1) * segs, o1 = 1 + i * segs;
    for (let a = 0; a < segs; a++) {
      const b = (a + 1) % segs;
      idx.push(o0 + a, o1 + a, o1 + b, o0 + a, o1 + b, o0 + b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), maxR);
  return g;
}

export function buildOcean(terrain) {
  const geo = oceanGrid();
  const mesh = new THREE.Mesh(geo, waterMaterial(terrain, { ocean: true }));
  mesh.position.y = WORLD.sea;
  mesh.receiveShadow = true;
  mesh.userData.noAO = true;
  mesh.renderOrder = 1;
  mesh.name = 'ocean';
  return mesh;
}

/** A ribbon of water following the creek bed. */
/** A flowing stream along a polyline (the grove creek by default), down to the sea. */
export function buildCreek(terrain, line = CREEK, { width = 4.2, lift = 0.45, name = 'creek' } = {}) {
  const pts = [];
  for (let k = 0; k < line.length - 1; k++) {
    const [ax, az] = line[k], [bx, bz] = line[k + 1];
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 2);
    for (let s = 0; s < n; s++) pts.push(new THREE.Vector2(ax + (bx - ax) * s / n, az + (bz - az) * s / n));
  }
  const pos = [], uv = [], idx = [];
  let along = 0;
  let lastY = 1e9;
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k], q = pts[Math.min(k + 1, pts.length - 1)], o = pts[Math.max(k - 1, 0)];
    const dir = new THREE.Vector2().subVectors(q, o).normalize();
    const nrm = new THREE.Vector2(-dir.y, dir.x);
    // water surface: a little above the bed. The carved channel (terrainGen) already runs downhill;
    // holding the level from upstream ("never uphill") buried the water where the bed rose again,
    // and it resurfaced as a flat sheet cutting across the bed. A tiny rise is allowed instead.
    let y = terrain.height(p.x, p.y) + lift;
    y = Math.min(y, lastY + 0.06);
    lastY = y;
    const atSea = y < WORLD.sea + 0.05;
    if (atSea) y = WORLD.sea + 0.03;   // the last row meets the sea (or lagoon) surface, then stop
    const w = width;
    pos.push(p.x + nrm.x * w, y, p.y + nrm.y * w, p.x - nrm.x * w, y, p.y - nrm.y * w);
    uv.push(0, along * 0.5, 1 * 4, along * 0.5);
    if (k > 0) along += p.distanceTo(o);
    const b = (pos.length / 3) - 2;
    if (b >= 2) idx.push(b - 2, b, b - 1, b - 1, b, b + 1);
    if (atSea) break;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('flowUv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  const mat = waterMaterial(terrain, { ocean: false, flow: true, depth: 1.4, tint: { shallow: 0x3fa8a6, deep: 0x175a6a } });
  const m = new THREE.Mesh(g, mat);
  m.userData.noAO = true;
  m.receiveShadow = true;
  m.renderOrder = 1;
  m.name = name;
  return m;
}
