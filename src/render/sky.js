// Sky dome: an analytic atmosphere (vivid zenith, bright horizon, sun glow), lit cumulus clouds,
// stars and a moon at night. The same material renders into a small scene that the PMREM
// generator turns into the environment map, so image-based lighting always matches the sky.
import * as THREE from 'three';

const vert = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // at the far plane
}`;

const frag = /* glsl */`
uniform vec3 uSun; uniform vec3 uMoon; uniform float uTime; uniform float uNight;
uniform float uDecay; uniform float uCover; uniform float uEnv; uniform vec3 uTint;
uniform float uStorm;
varying vec3 vDir;

float h21(vec2 p) { p = fract(p * vec2(233.34, 851.73)); p += dot(p, p + 23.45); return fract(p.x * p.y); }
float h31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6); for (int i = 0; i < 6; i++) { s += a * vn(p); p = m * p; a *= 0.5; } return s; }

vec3 atmosphere(vec3 d, vec3 sun) {
  float sy = sun.y;
  float day = smoothstep(-0.12, 0.25, sy);
  float golden = smoothstep(0.35, 0.02, sy) * smoothstep(-0.15, 0.02, sy);
  float up = max(d.y, 0.0);
  // Frutiger blue: deep saturated zenith, luminous cyan-white horizon
  vec3 zen = mix(vec3(0.010, 0.018, 0.045), vec3(0.06, 0.30, 0.92), day);
  vec3 hor = mix(vec3(0.03, 0.05, 0.10), vec3(0.62, 0.86, 1.0), day);
  hor = mix(hor, vec3(1.0, 0.55, 0.28), golden * 0.85);
  zen = mix(zen, vec3(0.14, 0.22, 0.55), golden * 0.4);
  float t = pow(1.0 - up, 4.0);
  vec3 col = mix(zen, hor, t);
  // below the horizon: a hazy continuation (the ocean reflects this)
  if (d.y < 0.0) col = mix(hor, hor * vec3(0.55, 0.7, 0.85), clamp(-d.y * 3.0, 0.0, 1.0));
  // sun glow (Mie) and the warm band toward the sun at sunset
  float cs = max(dot(d, sun), 0.0);
  col += vec3(1.0, 0.85, 0.6) * pow(cs, 8.0) * 0.35 * day;
  col += vec3(1.0, 0.6, 0.3) * pow(cs, 3.0) * golden * 0.6 * (1.0 - up);
  return col;
}

void main() {
  vec3 d = normalize(vDir);
  vec3 sun = normalize(uSun);
  float day = smoothstep(-0.12, 0.25, sun.y);
  vec3 col = atmosphere(d, sun);

  // stars + moon
  if (uNight > 0.01 && d.y > -0.05) {
    vec3 sd = d * 420.0;
    vec3 cell = floor(sd);
    float s = h31(cell);
    float star = step(0.9975, s) * smoothstep(0.6, 0.0, length(fract(sd) - 0.5));
    float tw = 0.6 + 0.4 * sin(uTime * (2.0 + s * 9.0) + s * 40.0);
    col += vec3(0.85, 0.9, 1.0) * star * tw * 2.2 * uNight * smoothstep(-0.05, 0.25, d.y) * (1.0 - uStorm);
    // the milky band
    float band = exp(-pow(dot(d, normalize(vec3(0.3, 0.5, -0.8))) * 3.0, 2.0));
    col += vec3(0.25, 0.28, 0.4) * band * fbm(d.xz * 9.0 / (d.y + 0.3)) * 0.12 * uNight * (1.0 - uStorm);
    vec3 moon = normalize(uMoon);
    float md = dot(d, moon);
    float disc = smoothstep(0.99965, 0.99975, md);
    float crater = 0.85 + 0.15 * fbm(d.xy * 900.0);
    col += vec3(0.95, 0.97, 1.0) * disc * 3.5 * crater * uNight;
    col += vec3(0.4, 0.5, 0.7) * pow(max(md, 0.0), 60.0) * 0.25 * uNight;
  }

  // sun disc
  float cs = dot(d, sun);
  col += vec3(1.0, 0.95, 0.85) * smoothstep(0.99955, 0.9997, cs) * 30.0 * day * (1.0 - uStorm * 0.9);

  // ── clouds: a slab seen in perspective ──
  if (d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.08) * 1.6;
    vec2 wind = vec2(uTime * 0.0035, uTime * 0.0012);
    float cov = mix(0.56, 0.36, uCover);
    float n = fbm(uv + wind);
    float dens = smoothstep(cov, cov + 0.32, n);
    float detail = fbm(uv * 3.1 - wind * 2.0);
    dens *= 0.75 + 0.5 * detail;
    dens = clamp(dens, 0.0, 1.0) * smoothstep(0.0, 0.12, d.y);
    // self shadowing: step toward the sun
    vec2 toSun = normalize(sun.xz + 1e-4) * 0.06;
    float n2 = fbm(uv + wind + toSun);
    float shadow = smoothstep(cov, cov + 0.45, n2);
    vec3 lit = mix(vec3(1.0, 0.99, 0.97), vec3(1.0, 0.72, 0.5), smoothstep(0.35, 0.0, sun.y)) * mix(0.08, 1.15, day);
    vec3 shade = mix(vec3(0.03, 0.04, 0.07), vec3(0.58, 0.68, 0.82), day);
    vec3 cc = mix(lit, shade, shadow * 0.8);
    // silver lining near the sun
    cc += vec3(1.0, 0.9, 0.75) * pow(max(cs, 0.0), 12.0) * (1.0 - dens) * 2.0 * day;
    // storm clouds: darker, heavier
    cc = mix(cc, cc * 0.35, uStorm);
    col = mix(col, cc, dens * mix(0.92, 1.0, uStorm));
    // moonlit clouds at night
    col += vec3(0.05, 0.06, 0.09) * dens * uNight * (1.0 - uStorm);
  }

  // decay: drained, tinted sky
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(l) * uTint, clamp(uDecay * 0.8, 0.0, 0.85));
  col = mix(col, col * vec3(0.55, 0.58, 0.62), uStorm * 0.6);
  gl_FragColor = vec4(col * uEnv, 1.0);
}`;

export class Sky {
  constructor() {
    this.uniforms = {
      uSun: { value: new THREE.Vector3(0.3, 0.6, -0.5) },
      uMoon: { value: new THREE.Vector3(-0.3, 0.5, 0.6) },
      uTime: { value: 0 },
      uNight: { value: 0 },
      uDecay: { value: 0 },
      uCover: { value: 0.2 },
      uStorm: { value: 0 },
      uEnv: { value: 1 },
      uTint: { value: new THREE.Color(1, 1, 1) },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: vert, fragmentShader: frag,
      side: THREE.BackSide, depthWrite: false, fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), this.material);
    this.mesh.scale.setScalar(9000);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;

    // environment-map scene (same material, small sphere that fits the cube camera)
    this.envScene = new THREE.Scene();
    const envMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), this.material);
    envMesh.scale.setScalar(50);
    this.envScene.add(envMesh);
    this.pmrem = null;
    this.envRT = null;
    this.lastEnv = -1e9;
    this.lastSun = new THREE.Vector3();
  }

  /** Re-generate the environment map when the sky has changed enough. */
  updateEnv(renderer, scene, force = false, now = 0) {
    const sun = this.uniforms.uSun.value;
    if (!force && now - this.lastEnv < 0.9 && sun.angleTo(this.lastSun) < 0.02) return false;
    if (!this.pmrem) { this.pmrem = new THREE.PMREMGenerator(renderer); }
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0.03, 0.1, 200);
    scene.environment = this.envRT.texture;
    if (old) old.dispose();
    this.lastEnv = now;
    this.lastSun.copy(sun);
    return true;
  }
}
