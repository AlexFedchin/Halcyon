// Shared shader state and the material registry.
// Every lit material is registered here so cascaded shadow maps can be set up on it, and so
// shader hooks (wind, decay, ...) can be chained without overwriting each other.
import * as THREE from 'three';

/** Uniforms shared by many custom shaders (same objects, so one update reaches all). */
export const shared = {
  uTime: { value: 0 },
  uWind: { value: new THREE.Vector2(1, 0.3) },  // direction * strength
  uWindStrength: { value: 0.6 },
  uDecay: { value: 0 },          // 0 = paradise .. 1 = ruined (drives colour drift, wilting)
  uNight: { value: 0 },          // 0 day .. 1 full night
  uPlayer: { value: new THREE.Vector3() },
};

const registry = new Set();
let csm = null;

/** Add a shader hook to a material (several hooks chain in order). */
export function addHook(mat, key, fn) {
  mat.userData.hooks = mat.userData.hooks || [];
  if (mat.userData.hooks.some((h) => h.key === key)) return mat;
  mat.userData.hooks.push({ key, fn });
  install(mat);
  return mat;
}

function install(mat) {
  const keys = () => (mat.userData.hooks || []).map((h) => h.key).join('|') + (mat.userData.csm ? '|csm' : '');
  mat.onBeforeCompile = (shader, renderer) => {
    if (mat.userData.csm && csm) mat.userData.csmHook?.(shader, renderer);
    for (const h of mat.userData.hooks || []) h.fn(shader, renderer);
  };
  mat.customProgramCacheKey = keys;
  mat.needsUpdate = true;
}

export function register(mat) {
  if (!mat || registry.has(mat)) return mat;
  registry.add(mat);
  if (csm) setupCSM(mat);
  return mat;
}

/** Register every lit material under an object. */
export function registerTree(obj) {
  obj.traverse((o) => {
    if (!o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) register(m);
  });
}

function lit(mat) {
  return mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial || mat.isMeshLambertMaterial || mat.isMeshPhongMaterial;
}

function setupCSM(mat) {
  if (!lit(mat) || mat.userData.csm) return;
  const prev = mat.onBeforeCompile;
  csm.setupMaterial(mat);           // sets defines and its own onBeforeCompile
  mat.userData.csmHook = mat.onBeforeCompile;
  mat.userData.csm = true;
  if (!mat.userData.hooks && prev && prev.toString().indexOf('[native code]') < 0 && prev !== THREE.Material.prototype.onBeforeCompile) {
    // a material that came with its own hook (e.g. a loader): keep it
    mat.userData.hooks = [{ key: 'orig', fn: prev }];
  }
  install(mat);
}

export function attachCSM(c) {
  csm = c;
  for (const m of registry) setupCSM(m);
}

export function materials() { return registry; }

// ── common GLSL ─────────────────────────────────────────────────────────────
export const GLSL_NOISE = /* glsl */`
float hHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float hNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hHash(i), hHash(i + vec2(1, 0)), u.x), mix(hHash(i + vec2(0, 1)), hHash(i + vec2(1, 1)), u.x), u.y);
}
float hFbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * hNoise(p); p *= 2.03; a *= 0.5; } return s; }
`;

/**
 * Wind sway for foliage. `heightAttr` scales the motion by the vertex height above the base
 * (in object space, divided by `h`). Works with instancing (uses the instance's world position
 * as the phase so neighbours don't move in lockstep).
 */
export function addWind(mat, { h = 5, amp = 0.25, flutter = 0.04, key = 'wind' } = {}) {
  return addHook(mat, key + h + amp, (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uWind = shared.uWind;
    shader.uniforms.uWindStrength = shared.uWindStrength;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime; uniform vec2 uWind; uniform float uWindStrength;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        vec3 basePos = vec3(0.0);
        #ifdef USE_INSTANCING
          basePos = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        #endif
        basePos = (modelMatrix * vec4(basePos, 1.0)).xyz;
        float ph = basePos.x * 0.07 + basePos.z * 0.05;
        float k = clamp(transformed.y / ${h.toFixed(2)}, 0.0, 1.5);
        k = k * k;
        float gust = 0.6 + 0.4 * sin(uTime * 0.37 + ph * 0.3) * sin(uTime * 0.11 + ph);
        float sway = sin(uTime * 1.3 + ph) * 0.5 + sin(uTime * 2.1 + ph * 1.7) * 0.25;
        vec2 w = uWind * uWindStrength * gust;
        transformed.xz += w * k * ${amp.toFixed(3)} * (1.0 + sway);
        float fl = sin(uTime * 7.0 + dot(transformed, vec3(3.1, 2.3, 2.7)) + ph * 5.0);
        transformed += normal * fl * ${flutter.toFixed(3)} * k * uWindStrength;
      }`);
  });
}

/**
 * A material that glows per instance: the geometry carries an instanced vec3 'aGlow' (HDR colour,
 * zero when off) added to the emissive light, so one instanced draw can hold lamps that are on,
 * off or flickering. Bloom picks the bright ones up: the glow comes from the fixture itself.
 */
export function glowMaterial(mat) {
  addHook(mat, 'glow', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aGlow; varying vec3 vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance = totalEmissiveRadiance * 0.0 + vGlow;');
  });
  return register(mat);
}
