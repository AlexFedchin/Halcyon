// Soap bubbles and sparkles, the signature of Frutiger Aero imagery.
// Bubbles: clear centres, bright fresnel rims with a thin-film rainbow fringe, the sky reflected
// in them and a sharp highlight from the sun. Small ones drift up around the player; big ones
// float high over the island. Sparkles: little four-point stars twinkling over the lawns.
import * as THREE from 'three';
import { shared } from '../render/materials.js';
import { rng } from '../core/noise.js';

const bubbleVert = /* glsl */`
attribute float aSeed;
varying vec3 vN; varying vec3 vV; varying vec3 vWN; varying float vSeed;
void main() {
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * wp;
  vN = normalize(normalMatrix * mat3(instanceMatrix) * normal);
  vWN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vV = normalize(-mv.xyz);
  vSeed = aSeed;
  gl_Position = projectionMatrix * mv;
}`;

const bubbleFrag = /* glsl */`
uniform float uTime; uniform vec3 uSunDir; uniform float uNight; uniform float uFade; uniform mat4 viewMatrix2;
varying vec3 vN; varying vec3 vV; varying vec3 vWN; varying float vSeed;
void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  float f = 1.0 - abs(dot(N, normalize(vV)));
  float rim = pow(f, 2.6);
  // thin film: hue cycles with thickness (view angle) and slowly swirls
  float th = f * 2.4 + vSeed * 3.0 + uTime * 0.15 + sin(vWN.y * 6.0 + uTime * 0.7 + vSeed * 9.0) * 0.25;
  vec3 film = 0.5 + 0.5 * cos(6.2831 * (th + vec3(0.0, 0.33, 0.67)));
  // reflected sky: deep blue up, bright cyan at the horizon, a little green below
  vec3 R = reflect(-normalize(vV), N);
  vec3 Rw = normalize((vec4(R, 0.0) * viewMatrix2).xyz);
  vec3 sky = mix(vec3(0.55, 0.85, 1.0), vec3(0.1, 0.35, 0.95), clamp(Rw.y, 0.0, 1.0));
  sky = Rw.y < 0.0 ? mix(vec3(0.55, 0.85, 1.0), vec3(0.35, 0.65, 0.2), clamp(-Rw.y * 3.0, 0.0, 1.0)) : sky;
  // the sun's highlight (a sharp core and a softer window) and a secondary bounce
  float s = max(dot(Rw, normalize(uSunDir)), 0.0);
  float hl = pow(s, 900.0) * 6.0 + pow(s, 60.0) * 0.5;
  float hl2 = pow(max(dot(Rw, normalize(-uSunDir * vec3(1.0, -1.0, 1.0))), 0.0), 200.0) * 0.6;
  vec3 col = sky * rim * 0.9 + film * rim * 0.75 + vec3(1.0) * (hl + hl2);
  float a = clamp(rim * 0.85 + 0.035 + hl + hl2, 0.0, 1.0);
  col *= mix(1.0, 0.2, uNight);
  gl_FragColor = vec4(col, a * uFade);
}`;

function starTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.15, 'rgba(255,255,255,0.8)'); grd.addColorStop(0.4, 'rgba(255,255,255,0.08)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  g.globalCompositeOperation = 'lighter';
  for (const [w, h] of [[30, 2.2], [2.2, 30]]) {
    const lg = g.createRadialGradient(32, 32, 0, 32, 32, 30);
    lg.addColorStop(0, 'rgba(255,255,255,0.95)'); lg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = lg; g.fillRect(32 - w, 32 - h, w * 2, h * 2);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Bubbles {
  constructor(scene, terrain, quality) {
    this.t = terrain;
    this.r = rng(77);
    this.group = new THREE.Group(); this.group.name = 'bubbles';
    scene.add(this.group);
    const geo = new THREE.SphereGeometry(1, 40, 24);
    this.u = { uTime: shared.uTime, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uNight: shared.uNight, uFade: { value: 1 }, viewMatrix2: { value: new THREE.Matrix4() } };
    const mat = new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: bubbleVert, fragmentShader: bubbleFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NormalBlending });
    const make = (n) => {
      const g = geo.clone();
      const seed = new Float32Array(n); for (let i = 0; i < n; i++) seed[i] = this.r();
      g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1));
      const m = new THREE.InstancedMesh(g, mat, n);
      m.frustumCulled = false; m.userData.noAO = true; m.renderOrder = 5;
      this.group.add(m);
      return m;
    };
    // near bubbles around the player
    const nNear = quality.particles >= 2 ? 110 : 60;
    this.near = make(nNear);
    this.nearData = Array.from({ length: nNear }, () => ({ life: 0, x: 0, y: -999, z: 0, r: 0, vy: 0, ph: this.r() * 10 }));
    // big bubbles drifting high over the island
    const nBig = 36;
    this.big = make(nBig);
    this.bigData = Array.from({ length: nBig }, () => {
      const a = this.r() * Math.PI * 2, d = 40 + Math.sqrt(this.r()) * 460;
      return { x: Math.cos(a) * d, z: Math.sin(a) * d, y: 18 + this.r() * 55, r: 1.5 + this.r() * 5.5, ph: this.r() * 100, vx: (this.r() - 0.5) * 0.6, vz: (this.r() - 0.5) * 0.6 };
    });
    // sparkles
    const nS = 160;
    const sg = new THREE.BufferGeometry();
    this.spPos = new Float32Array(nS * 3);
    const ph = new Float32Array(nS);
    this.spSeed = Array.from({ length: nS }, () => ({ x: (this.r() - 0.5) * 50, z: (this.r() - 0.5) * 50, h: 0.15 + this.r() * 1.6 }));
    for (let i = 0; i < nS; i++) ph[i] = this.r() * 100;
    sg.setAttribute('position', new THREE.BufferAttribute(this.spPos, 3));
    sg.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
    this.spU = { tStar: { value: starTexture() }, uTime: shared.uTime, uA: { value: 1 }, uScale: { value: 600 } };
    this.sparkles = new THREE.Points(sg, new THREE.ShaderMaterial({
      uniforms: this.spU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float aPh; uniform float uTime; uniform float uScale; varying float vA;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); float tw = pow(max(0.0, sin(uTime * (1.3 + fract(aPh) * 2.0) + aPh)), 6.0);
          vA = tw; gl_PointSize = uScale * (0.06 + 0.1 * fract(aPh * 3.7)) * (0.4 + tw) / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D tStar; uniform float uA; varying float vA;
        void main(){ vec4 t = texture2D(tStar, gl_PointCoord); gl_FragColor = vec4(vec3(1.0, 0.98, 0.85) * t.rgb, t.a * vA * uA); }`,
    }));
    this.sparkles.frustumCulled = false; this.sparkles.userData.noAO = true;
    this.group.add(this.sparkles);
    // pop bursts: a spray of iridescent droplets and a quick flash ring where a bubble breaks
    const nB = 320;
    const bg = new THREE.BufferGeometry();
    this.bPos = new Float32Array(nB * 3).fill(-999);
    this.bA = new Float32Array(nB * 2);   // alpha, hue
    bg.setAttribute('position', new THREE.BufferAttribute(this.bPos, 3));
    bg.setAttribute('aAH', new THREE.BufferAttribute(this.bA, 2));
    this.bData = Array.from({ length: nB }, () => ({ life: 0, max: 1, x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, s: 1, ring: false }));
    this.bNext = 0;
    this.burst = new THREE.Points(bg, new THREE.ShaderMaterial({
      uniforms: { tStar: this.spU.tStar, uScale: { value: 600 } }, transparent: true, depthWrite: false, blending: THREE.NormalBlending,
      vertexShader: `attribute vec2 aAH; uniform float uScale; varying vec2 vAH;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vAH = aAH; float ring = step(1.5, aAH.y); float grow = 0.35 + (aAH.y - 2.0) * 1.8; gl_PointSize = uScale * mix(0.032 * (0.5 + 0.5 * aAH.x), 0.45 * grow, ring) / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D tStar; varying vec2 vAH;
        void main(){
          vec2 q = gl_PointCoord - 0.5; float r = length(q);
          vec3 film = 0.65 + 0.35 * cos(6.2831 * (fract(vAH.y) + vec3(0.0, 0.33, 0.67)));
          if (vAH.y > 1.5) {
            // flash ring: a thin iridescent circle
            float a = smoothstep(0.5, 0.44, r) * smoothstep(0.32, 0.44, r);
            gl_FragColor = vec4(mix(vec3(1.0), film, 0.6) * 1.6, a * vAH.x);
          } else {
            // droplet: a glossy bead, film-coloured rim, white glint
            if (r > 0.5) discard;
            float rim = smoothstep(0.25, 0.5, r);
            float glint = smoothstep(0.18, 0.0, length(q - vec2(-0.12, -0.12)));
            vec3 c = mix(vec3(0.85, 0.95, 1.0), film, rim) * 1.3 + glint * 1.5;
            gl_FragColor = vec4(c, (0.55 + 0.45 * rim) * vAH.x);
          }
        }`,
    }));
    this.burst.frustumCulled = false; this.burst.userData.noAO = true; this.burst.renderOrder = 6;
    this.group.add(this.burst);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._p = new THREE.Vector3();
  }

  /** Break a bubble: droplets flung out of its film and a flash ring that expands and fades. */
  popAt(b) {
    const n = Math.round(10 + b.r * 40);
    const take = () => { const d = this.bData[this.bNext]; this.bNext = (this.bNext + 1) % this.bData.length; return d; };
    const ring = take();
    Object.assign(ring, { life: 0.22, max: 0.22, x: b.x, y: b.y, z: b.z, vx: 0, vy: 0, vz: 0, ring: true, hue: this.r() });
    for (let i = 0; i < n; i++) {
      const d = take();
      const u = this.r() * 2 - 1, a = this.r() * Math.PI * 2, k = Math.sqrt(1 - u * u);
      const dx = Math.cos(a) * k, dy = u, dz = Math.sin(a) * k;
      const sp = (1.4 + this.r() * 2.2) * (0.6 + b.r);
      Object.assign(d, { life: 0.45 + this.r() * 0.4, x: b.x + dx * b.r, y: b.y + dy * b.r, z: b.z + dz * b.r, vx: dx * sp, vy: dy * sp + 0.6, vz: dz * sp, ring: false, hue: this.r() });
      d.max = d.life;
    }
  }

  update(dt, t, env) {
    const cam = env.cam, wind = shared.uWind.value;
    this.u.uSunDir.value.copy(env.sunDir || this.u.uSunDir.value);
    this.u.viewMatrix2.value.copy(env.camera.matrixWorldInverse);
    const perfect = Math.max(0, 1 - env.decay * 1.4) * (1 - env.night);
    this.group.visible = perfect > 0.01;
    if (!this.group.visible) return;
    this.u.uFade.value = Math.min(1, perfect * 1.5);
    const { _m: m4, _q: q, _s: sc, _p: p } = this;
    // near bubbles
    const want = Math.round(this.nearData.length * perfect);
    this.nearData.forEach((b, i) => {
      if (b.life <= 0 && i < want) {
        const a = this.r() * Math.PI * 2, d = 3 + this.r() * 26;
        b.x = cam.x + Math.cos(a) * d; b.z = cam.z + Math.sin(a) * d;
        b.y = Math.max(this.t.height(b.x, b.z), 0) + 0.2 + this.r() * 2.5;
        const big = this.r() < 0.18;
        b.r = big ? 0.45 + this.r() * 0.6 : 0.05 + this.r() * 0.22; b.vy = 0.15 + this.r() * 0.35; b.life = 14 + this.r() * 16;
      }
      if (b.life > 0.2) {
        // walking through a bubble pops it (body: a capsule from the feet to the head)
        const P = shared.uPlayer.value;
        const cy = Math.min(Math.max(b.y, P.y + 0.3), P.y + 1.6);
        if (Math.hypot(b.x - P.x, b.y - cy, b.z - P.z) < b.r + 0.35) { this.popAt(b); env.onPop?.(b, true); b.life = 0; }
      }
      if (b.life > 0) {
        b.life -= dt;
        b.y += b.vy * dt;
        b.x += (Math.sin(t * 0.5 + b.ph) * 0.35 + wind.x * 0.5) * dt;
        b.z += (Math.cos(t * 0.4 + b.ph) * 0.35 + wind.y * 0.5) * dt;
        const pop = b.life < 0.2 ? b.life / 0.2 : Math.min(1, (30 - b.life) * 2);
        const wob = 1 + Math.sin(t * 5 + b.ph) * 0.03;
        m4.compose(p.set(b.x, b.y, b.z), q, sc.set(b.r * wob * pop, b.r / wob * pop, b.r * pop));
        if (b.life <= 0 && Math.hypot(b.x - cam.x, b.y - cam.y, b.z - cam.z) < 12) { this.popAt(b); env.onPop?.(b); }
      } else m4.compose(p.set(0, -999, 0), q, sc.setScalar(0.001));
      this.near.setMatrixAt(i, m4);
    });
    this.near.instanceMatrix.needsUpdate = true;
    // big bubbles
    this.bigData.forEach((b, i) => {
      b.x += (b.vx + wind.x * 0.3) * dt; b.z += (b.vz + wind.y * 0.3) * dt;
      if (Math.hypot(b.x, b.z) > 520) { b.x *= -0.9; b.z *= -0.9; }
      const y = b.y + Math.sin(t * 0.15 + b.ph) * 3;
      m4.compose(p.set(b.x, y, b.z), q, sc.setScalar(b.r * perfect));
      this.big.setMatrixAt(i, m4);
    });
    this.big.instanceMatrix.needsUpdate = true;
    // sparkles over the grass near the player
    this.spU.uA.value = perfect * (env.onGrass ? 1 : 0.6);
    this.spSeed.forEach((s, i) => {
      const x = cam.x + ((s.x - cam.x) % 50 + 75) % 50 - 25, z = cam.z + ((s.z - cam.z) % 50 + 75) % 50 - 25;
      this.spPos[i * 3] = x; this.spPos[i * 3 + 1] = Math.max(this.t.height(x, z), 0.1) + s.h; this.spPos[i * 3 + 2] = z;
    });
    this.sparkles.geometry.attributes.position.needsUpdate = true;
    // bursts
    for (let i = 0; i < this.bData.length; i++) {
      const d = this.bData[i];
      if (d.life <= 0) { if (this.bA[i * 2] !== 0) { this.bA[i * 2] = 0; this.bPos[i * 3 + 1] = -999; } continue; }
      d.life -= dt;
      const k = Math.max(0, d.life / d.max);
      if (!d.ring) { d.vy -= 5 * dt; d.vx *= 1 - 2 * dt; d.vz *= 1 - 2 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; }
      this.bPos[i * 3] = d.x; this.bPos[i * 3 + 1] = d.y; this.bPos[i * 3 + 2] = d.z;
      this.bA[i * 2] = d.ring ? k * 0.9 : k;
      this.bA[i * 2 + 1] = d.ring ? 2.0 + (1 - k) * 0.99 : d.hue;   // ring: 2 + growth
    }
    this.burst.geometry.attributes.position.needsUpdate = true;
    this.burst.geometry.attributes.aAH.needsUpdate = true;
  }
}
