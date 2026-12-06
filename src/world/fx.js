// Effects: fountain jets, the waterfall and its mist, pool surfaces, floating iridescent bubbles
// (the most Frutiger Aero thing there is), fireflies, rain, glowing lamp fixtures and a small pool of real
// point lights handed to the lamps nearest the player at night.
import * as THREE from 'three';
import { waterMaterial } from './water.js';
import { register, shared, glowMaterial } from '../render/materials.js';
import { M } from './palette.js';
import { rng } from '../core/noise.js';

function softDot() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function pointsMaterial(tex, { color = 0xffffff, size = 0.3, additive = false, opacity = 1 } = {}) {
  return new THREE.PointsMaterial({ map: tex, color, size, sizeAttenuation: true, transparent: true, depthWrite: false, opacity,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
}

export class FX {
  constructor(scene, terrain, structs, quality) {
    this.scene = scene; this.t = terrain; this.s = structs; this.q = quality;
    this.dot = softDot();
    this.r = rng(5);
    this.group = new THREE.Group(); this.group.name = 'fx';
    scene.add(this.group);
    this.buildPools();
    this.jets = []; // the fountain lives in fountain.js
    this.buildWaterfalls();
    this.buildBubbles();
    this.buildFireflies();
    this.buildRain();
    this.buildLamps();
  }

  buildPools() {
    for (const p of this.s.pools || []) {
      const geo = p.r ? new THREE.CircleGeometry(p.r, 48) : new THREE.PlaneGeometry(p.w, p.d);
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, waterMaterial(this.t, { ocean: false, depth: p.natural ? 1.6 : 1.1, tint: p.koi || p.natural ? { shallow: 0x58d6b0, deep: 0x1b6f80 } : { shallow: 0x7ff0ff, deep: 0x2aa8e0 } }));
      m.position.set(p.x, p.y, p.z);
      m.userData.noAO = true; m.renderOrder = 1; m.receiveShadow = true;
      this.group.add(m);
    }
    for (const st of this.s.streams || []) {
      const geo = new THREE.PlaneGeometry(st.x1 - st.x0, st.w); geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, waterMaterial(this.t, { ocean: false, depth: 0.5, tint: { shallow: 0x8af0e8, deep: 0x2a9ab0 } }));
      m.position.set((st.x0 + st.x1) / 2, st.y, st.z);
      m.userData.noAO = true; m.renderOrder = 1;
      this.group.add(m);
      // carve the channel visually: the terrain may poke through, so lift the water to the max height along it
      let maxH = st.y;
      for (let x = st.x0; x <= st.x1; x += 1) for (const dz of [-st.w / 2, 0, st.w / 2]) maxH = Math.max(maxH, this.t.height(x, st.z + dz) + 0.08);
      m.position.y = maxH;
    }
  }

  buildFountains() {
    this.jets = [];
    const n = this.q.particles >= 2 ? 1800 : 900;
    for (const f of this.s.fountains || []) {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(n * 3), vel = new Float32Array(n * 3), life = new Float32Array(n);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const pts = new THREE.Points(geo, pointsMaterial(this.dot, { color: 0xeaf8ff, size: 0.22, opacity: 0.85 }));
      pts.frustumCulled = false; pts.userData.noAO = true;
      this.group.add(pts);
      this.jets.push({ f, pos, vel, life, geo, n, i: 0 });
      for (let k = 0; k < n; k++) life[k] = -1;
    }
  }

  spawnJet(j, k) {
    const f = j.f, r = this.r;
    const type = r();
    let x, y, z, vx, vy, vz;
    if (type < 0.5) { // ring of arcing jets into the lower basin
      const a = Math.floor(r() * 16) / 16 * Math.PI * 2 + (r() - 0.5) * 0.04;
      x = f.x + Math.cos(a) * 3.6; z = f.z + Math.sin(a) * 3.6; y = f.y0 + 0.1;
      const sp = 2.2 + r() * 0.2;
      vx = Math.cos(a) * sp; vz = Math.sin(a) * sp; vy = 5.2 + r() * 0.3;
    } else if (type < 0.8) { // tall central plume
      const a = r() * Math.PI * 2, s = r() * 0.25;
      x = f.x; z = f.z; y = f.top + 0.8;
      vx = Math.cos(a) * s; vz = Math.sin(a) * s; vy = 6.5 + r() * 0.8;
    } else { // spill from the upper bowl
      const a = r() * Math.PI * 2;
      x = f.x + Math.cos(a) * (f.r1 + 0.6); z = f.z + Math.sin(a) * (f.r1 + 0.6); y = f.y1;
      vx = Math.cos(a) * 0.5; vz = Math.sin(a) * 0.5; vy = 0.1;
    }
    j.pos[k * 3] = x; j.pos[k * 3 + 1] = y; j.pos[k * 3 + 2] = z;
    j.vel[k * 3] = vx; j.vel[k * 3 + 1] = vy; j.vel[k * 3 + 2] = vz;
    j.life[k] = 1;
  }

  buildWaterfalls() {
    this.falls = [];
    for (const w of this.s.waterfalls || []) {
      const H = w.top - w.bottom;
      // two curved sheets (front and a slightly wider one behind, for depth): a parabola from the
      // lip outward and down, landing in the plunge pool
      const sheet = (wid, back, seed) => {
        const geo = new THREE.PlaneGeometry(wid, 1, 14, 48);
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const u = p.getX(i), v = 0.5 - p.getY(i); // v: 0 top .. 1 bottom
          const drop = v * H;
          const outX = Math.sqrt(Math.max(drop, 0) / H) * w.out * 0.9 + 0.3 + Math.min(1, v * 6) * 2.2 - back;   // clears the rock face below the lip
          p.setXYZ(i, w.x + outX, w.top - drop, w.z + u * (1 + v * 0.25));   // the curtain spreads as it falls
        }
        geo.computeVertexNormals();
        const mat = new THREE.ShaderMaterial({
          transparent: true, depthWrite: false, side: THREE.DoubleSide,
          uniforms: { uTime: shared.uTime, uNight: shared.uNight, uDecay: shared.uDecay, uSeed: { value: seed }, uH: { value: H } },
          vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
            void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
          fragmentShader: `uniform float uTime; uniform float uNight; uniform float uDecay; uniform float uSeed; uniform float uH;
            varying vec2 vUv; varying vec3 vN; varying vec3 vV;
            float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
            float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
            void main(){
              float v = 1.0 - vUv.y;                       // 0 at the lip .. 1 at the pool
              // water accelerates as it falls: the pattern scrolls by the distance fallen (~ t + v^2)
              float fall = v * v * uH * 0.12 + v * uH * 0.05;
              float x = vUv.x * 46.0 + uSeed * 13.0;
              float strands = n(vec2(x, fall * 0.8 - uTime * 2.2)) * 0.55 + n(vec2(x * 2.3, fall * 1.6 - uTime * 3.4)) * 0.3 + n(vec2(x * 5.0, fall * 3.0 - uTime * 5.0)) * 0.15;
              // ragged, shifting edges; gaps open lower down where the curtain breaks up
              float e = n(vec2(v * 6.0 - uTime * 0.8, uSeed * 3.0)) * 0.08;
              float edge = smoothstep(0.0, 0.1 + e, vUv.x) * smoothstep(1.0, 0.9 - e, vUv.x);
              float gaps = smoothstep(0.25, 0.55, strands + 0.35 - v * 0.25);
              float foam = smoothstep(0.55, 1.0, v) * (0.6 + 0.4 * n(vec2(x * 0.7, fall * 2.0 - uTime * 6.0)));
              // thin water is clear and blue-green, thick strands are white: the curtain reads as falling water
              float thick = smoothstep(0.35, 0.85, strands);
              float a = (0.12 + thick * 0.8 + strands * 0.15) * edge * gaps;
              a = max(a, foam * edge * 0.9) * smoothstep(0.0, 0.04, v);
              float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
              vec3 c = mix(vec3(0.42, 0.78, 0.88), vec3(1.0), clamp(thick * 0.9 + foam + fres * 0.3, 0.0, 1.0));
              c = mix(c, vec3(0.55, 0.62, 0.5), uDecay * 0.6);
              c *= mix(1.0, 0.18, uNight);
              gl_FragColor = vec4(c, clamp(a, 0.0, 1.0) * 0.92);
            }`,
        });
        const m = new THREE.Mesh(geo, mat);
        m.userData.noAO = true; m.renderOrder = back > 0 ? 2 : 3;
        this.group.add(m);
        return mat;
      };
      const mat = sheet(w.w, 0, 0.0);
      sheet(w.w * 1.05, 0.35, 4.7);
      // churning foam where the water lands
      const landX = w.x + w.out * 0.9 + 2.5, landZ = w.z;
      const fg = new THREE.CircleGeometry(w.w * 0.95, 48); fg.rotateX(-Math.PI / 2);
      const foamMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { uTime: shared.uTime, uNight: shared.uNight, uDecay: shared.uDecay },
        vertexShader: `varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform float uTime; uniform float uNight; uniform float uDecay; varying vec2 vP;
          float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
          float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
          void main(){
            float r = length(vP) / ${(w.w * 0.95).toFixed(2)};
            float ang = atan(vP.y, vP.x);
            // foam rings pushed outward from the impact, broken up by noise
            float rings = n(vec2(ang * 4.0, r * 9.0 - uTime * 1.6)) * 0.6 + n(vec2(vP * 1.7 + uTime * 0.3)) * 0.4;
            float a = smoothstep(1.0, 0.25, r) * smoothstep(0.35, 0.75, rings + (1.0 - r) * 0.45);
            vec3 c = mix(vec3(1.0), vec3(0.6, 0.66, 0.55), uDecay * 0.6) * mix(1.0, 0.2, uNight);
            gl_FragColor = vec4(c, a * 0.85);
          }`,
      });
      const foam = new THREE.Mesh(fg, foamMat);
      foam.position.set(landX + 1.0, w.bottom + 0.04, landZ);
      foam.userData.noAO = true; foam.renderOrder = 2;
      this.group.add(foam);
      // fine mist rising and drifting off the plunge, and spray droplets thrown up
      const n = 700;
      const mg = new THREE.BufferGeometry();
      const pos = new Float32Array(n * 3), seed = new Float32Array(n);
      for (let k = 0; k < n; k++) { seed[k] = this.r(); }
      mg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mist = new THREE.Points(mg, pointsMaterial(this.dot, { color: 0xffffff, size: 1.8, opacity: 0.055 }));
      mist.frustumCulled = false; mist.userData.noAO = true;
      this.group.add(mist);
      const ns = 500;
      const sg = new THREE.BufferGeometry();
      const spos = new Float32Array(ns * 3), sseed = new Float32Array(ns);
      for (let k = 0; k < ns; k++) sseed[k] = this.r();
      sg.setAttribute('position', new THREE.BufferAttribute(spos, 3));
      const spray = new THREE.Points(sg, pointsMaterial(this.dot, { color: 0xf2fbff, size: 0.18, opacity: 0.8 }));
      spray.frustumCulled = false; spray.userData.noAO = true;
      this.group.add(spray);
      this.falls.push({ w, mist, pos, seed, n, mat, spray, spos, sseed, ns, landX, landZ });
    }
  }

  buildBubbles() {
    const n = 0; // bubbles live in bubbles.js
    const geo = new THREE.SphereGeometry(1, 24, 16);
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.16,
      iridescence: 1, iridescenceIOR: 1.3, iridescenceThicknessMinimum: 200, iridescenceThicknessMaximum: 600, envMapIntensity: 2.4,
      depthWrite: false, side: THREE.FrontSide,
    });
    register(mat);
    this.bubbleMat = mat;
    this.bubbles = new THREE.InstancedMesh(geo, mat, n);
    this.bubbles.userData.noAO = true; this.bubbles.renderOrder = 4; this.bubbles.frustumCulled = false;
    this.bubbleData = Array.from({ length: n }, () => ({ x: 0, y: -999, z: 0, r: 0, vy: 0, ph: this.r() * 10, life: 0 }));
    this.group.add(this.bubbles);
  }

  buildFireflies() {
    const n = 260;
    const geo = new THREE.BufferGeometry();
    this.ffPos = new Float32Array(n * 3);
    this.ffSeed = Array.from({ length: n }, () => ({ x: (this.r() - 0.5) * 80, z: (this.r() - 0.5) * 80, h: 0.4 + this.r() * 2.5, ph: this.r() * 100 }));
    geo.setAttribute('position', new THREE.BufferAttribute(this.ffPos, 3));
    this.fireflies = new THREE.Points(geo, pointsMaterial(this.dot, { color: 0xd8ff8a, size: 0.35, additive: true, opacity: 0 }));
    this.fireflies.frustumCulled = false; this.fireflies.userData.noAO = true;
    this.group.add(this.fireflies);
  }

  buildRain() {
    const n = this.q.particles >= 2 ? 9000 : 4500;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 6);
    this.rainSeed = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { this.rainSeed[i * 3] = (this.r() - 0.5) * 70; this.rainSeed[i * 3 + 1] = this.r() * 40; this.rainSeed[i * 3 + 2] = (this.r() - 0.5) * 70; }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.rain = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xaab8c4, transparent: true, opacity: 0, depthWrite: false }));
    this.rain.frustumCulled = false; this.rain.userData.noAO = true;
    this.rainN = n;
    this.group.add(this.rain);
  }

  buildLamps() {
    // No painted halos: every lamp glows from a real part. Street lamps light their LED grid,
    // bollards, handrail and pendant lamps get a frosted glass globe; interiors have their light
    // coves. The glow is a per-instance emissive colour (zero when off) that bloom picks up.
    this.lamps = [];
    const all = this.s.lamps;
    const globes = [], posts = [];
    const BOLLARD = { dome: 1.2, spire: 1.2, spa: 2.5 };
    const PENDANT = { canopy: 0.6, kiosk: 0.3, stage: 0.8, porch: 0.5, ring: 0.8 };
    all.forEach((l) => {
      const L = { ...l, flick: this.r() * 100, on: 1, globe: -1 };
      const k = l.kind;
      if (k === 'street' || k === 'interior' || k === 'lodge') { /* LED grid / light coves */ }
      else if (l.fixture === 'post') { L.globe = globes.length; globes.push([l.x, l.y + 0.1, l.z, 0.1]); posts.push([l.x, l.y - 0.02, l.z, 0.12]); }
      else if (BOLLARD[k]) { L.globe = globes.length; globes.push([l.x, l.y, l.z, k === 'spa' ? 0.17 : 0.13]); posts.push([l.x, l.y - BOLLARD[k], l.z, BOLLARD[k] - 0.1]); }
      else { const rod = PENDANT[k] ?? 0.5; L.globe = globes.length; globes.push([l.x, l.y, l.z, l.small ? 0.12 : 0.2]); posts.push([l.x, l.y, l.z, rod]); }
      this.lamps.push(L);
    });
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    const gGeo = new THREE.SphereGeometry(1, 18, 12);
    gGeo.setAttribute('aGlow', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, globes.length) * 3), 3));
    const gMat = glowMaterial(new THREE.MeshStandardMaterial({ color: 0xf2f8fc, roughness: 0.3, metalness: 0, name: 'lampGlobe' }));
    this.globes = new THREE.InstancedMesh(gGeo, gMat, Math.max(1, globes.length));
    this.globes.count = globes.length;
    globes.forEach(([x, y, z, r], i) => this.globes.setMatrixAt(i, m4.compose(p.set(x, y, z), q, sc.setScalar(r))));
    this.globes.castShadow = false; this.globes.receiveShadow = false; this.globes.userData.noAO = true;
    this.globes.computeBoundingSphere();
    this.group.add(this.globes);
    const pGeo = new THREE.CylinderGeometry(0.03, 0.04, 1, 10).translate(0, 0.5, 0);
    this.posts = new THREE.InstancedMesh(pGeo, M.chrome, Math.max(1, posts.length));
    this.posts.count = posts.length;
    posts.forEach(([x, y, z, h], i) => this.posts.setMatrixAt(i, m4.compose(p.set(x, y, z), q, sc.set(1, h, 1))));
    this.posts.computeBoundingSphere();
    this.group.add(this.posts);
    this.globeGlow = gGeo.attributes.aGlow;
    this.ledGlow = this.s.streetLED?.geometry.attributes.aGlow || null;
    this.lightPool = [];
    const n = this.q.lights;
    for (let i = 0; i < n; i++) {
      const L = new THREE.PointLight(0xffffff, 0, 18, 2);
      L.castShadow = false;
      L.userData = { lamp: null, target: 0 };
      this.scene.add(L);
      this.lightPool.push(L);
    }
  }

  update(dt, t, env) {
    const cam = env.cam;
    // fountains
    for (const j of this.jets) {
      const active = env.decay < 0.95;
      const spawn = active ? Math.floor(dt * j.n * 0.9) : 0;
      for (let s = 0; s < spawn; s++) { this.spawnJet(j, j.i); j.i = (j.i + 1) % j.n; }
      for (let k = 0; k < j.n; k++) {
        if (j.life[k] < 0) { j.pos[k * 3 + 1] = -999; continue; }
        j.vel[k * 3 + 1] -= 9.8 * dt;
        j.pos[k * 3] += j.vel[k * 3] * dt; j.pos[k * 3 + 1] += j.vel[k * 3 + 1] * dt; j.pos[k * 3 + 2] += j.vel[k * 3 + 2] * dt;
        const dx = j.pos[k * 3] - j.f.x, dz = j.pos[k * 3 + 2] - j.f.z;
        const floor = dx * dx + dz * dz < j.f.r1 * j.f.r1 ? j.f.y1 : j.f.y0;
        if (j.pos[k * 3 + 1] < floor && j.vel[k * 3 + 1] < 0) j.life[k] = -1;
      }
      j.geo.attributes.position.needsUpdate = true;
    }
    // waterfall mist
    for (const f of this.falls) {
      const w = f.w;
      for (let k = 0; k < f.n; k++) {
        const s = f.seed[k];
        const ph = (t * 0.18 + s * 7) % 1;              // each puff rises, spreads and drifts off
        const a = s * 91.0, rad = (0.3 + ph * 1.4) * w.w * 0.5;
        f.pos[k * 3] = f.landX + Math.cos(a) * rad + ph * 4 + shared.uWind.value.x * ph * 3;
        f.pos[k * 3 + 1] = w.bottom + 0.3 + ph * ph * 9 * (0.3 + s);
        f.pos[k * 3 + 2] = f.landZ + Math.sin(a) * rad * 1.3 + shared.uWind.value.y * ph * 3;
      }
      f.mist.geometry.attributes.position.needsUpdate = true;
      for (let k = 0; k < f.ns; k++) {
        const s = f.sseed[k];
        const ph = (t * (0.9 + s * 0.6) + s * 13) % 1;  // a short ballistic hop out of the pool
        const a = s * 57.0, sp = 2.5 + (s * 7 % 1) * 3.5;
        f.spos[k * 3] = f.landX + Math.cos(a) * (0.5 + sp * ph) * 0.9;
        f.spos[k * 3 + 1] = w.bottom + Math.max(0, (3.5 + s * 3) * ph - 6 * ph * ph);
        f.spos[k * 3 + 2] = f.landZ + Math.sin(a) * (0.5 + sp * ph) * 1.2;
      }
      f.spray.geometry.attributes.position.needsUpdate = true;
    }
    // bubbles drift up around the player in daylight (fewer as Halcyon decays)
    {
      const want = Math.round(this.bubbleData.length * Math.max(0, 1 - env.decay * 1.3) * (1 - env.night));
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
      this.bubbleData.forEach((b, i) => {
        if (b.life <= 0 && i < want) {
          const a = this.r() * Math.PI * 2, d = 4 + this.r() * 30;
          b.x = cam.x + Math.cos(a) * d; b.z = cam.z + Math.sin(a) * d;
          b.y = this.t.height(b.x, b.z) + 0.3 + this.r() * 2; b.r = 0.08 + this.r() * 0.35; b.vy = 0.25 + this.r() * 0.4; b.life = 12 + this.r() * 14;
        }
        if (b.life > 0) {
          b.life -= dt;
          b.y += b.vy * dt;
          b.x += (Math.sin(t * 0.5 + b.ph) * 0.4 + shared.uWind.value.x * 0.6) * dt;
          b.z += (Math.cos(t * 0.4 + b.ph) * 0.4 + shared.uWind.value.y * 0.6) * dt;
          const pop = b.life < 0.25 ? b.life / 0.25 : 1;
          const wob = 1 + Math.sin(t * 6 + b.ph) * 0.04;
          m4.compose(p.set(b.x, b.y, b.z), q, sc.set(b.r * wob * pop, b.r / wob * pop, b.r * pop));
          if (b.life <= 0 && Math.hypot(b.x - cam.x, b.y - cam.y, b.z - cam.z) < 12) env.onPop?.(b);
        } else m4.compose(p.set(0, -999, 0), q, sc.setScalar(0.001));
        this.bubbles.setMatrixAt(i, m4);
      });
      this.bubbles.instanceMatrix.needsUpdate = true;
    }
    // fireflies: early nights only, never in the storm. Each one has a fixed home in the world: the
    // 80 m tile of seeds repeats across the island (wrapped around the camera like the rain), so
    // they stay put as you walk instead of travelling with you
    {
      const ffA = env.night * Math.max(0, 1 - env.decay * 2.5) * (1 - env.storm);
      this.fireflies.material.opacity = ffA;
      if (ffA > 0.01) {
        const T = 80;
        this.ffSeed.forEach((f, i) => {
          const hx = cam.x + (((f.x - cam.x) % T) + T * 1.5) % T - T / 2;
          const hz = cam.z + (((f.z - cam.z) % T) + T * 1.5) % T - T / 2;
          const wx = hx + Math.sin(t * 0.3 + f.ph) * 2, wz = hz + Math.cos(t * 0.27 + f.ph) * 2;
          const blink = Math.max(0, Math.sin(t * 1.7 + f.ph * 3));
          this.ffPos[i * 3] = wx; this.ffPos[i * 3 + 2] = wz;
          const near = (wx - cam.x) ** 2 + (wz - cam.z) ** 2 < 2.25;
          this.ffPos[i * 3 + 1] = blink > 0.2 && !near ? this.t.height(wx, wz) + f.h + Math.sin(t + f.ph) * 0.3 : -999;
        });
        this.fireflies.geometry.attributes.position.needsUpdate = true;
      }
    }
    // rain: drops are anchored in the world on all three axes (they used to rise and fall with the
    // camera when you jumped or climbed)
    {
      const a = env.storm;
      this.rain.material.opacity = a * 0.45;
      this.rain.visible = a > 0.01;
      if (this.rain.visible) {
        const pos = this.rain.geometry.attributes.position.array;
        const fall = t * 22;
        for (let i = 0; i < this.rainN; i++) {
          const x = cam.x + ((this.rainSeed[i * 3] - cam.x) % 70 + 105) % 70 - 35;
          const z = cam.z + ((this.rainSeed[i * 3 + 2] - cam.z) % 70 + 105) % 70 - 35;
          const y = cam.y + ((this.rainSeed[i * 3 + 1] - fall - cam.y) % 40 + 60) % 40 - 20;
          pos[i * 6] = x; pos[i * 6 + 1] = y; pos[i * 6 + 2] = z;
          pos[i * 6 + 3] = x + 0.05; pos[i * 6 + 4] = y - 0.7; pos[i * 6 + 5] = z + 0.03;
        }
        this.rain.geometry.attributes.position.needsUpdate = true;
      }
    }
    // lamps: on at dusk, flickering more each day; nearest ones get real lights
    {
      const lit = env.lampsOn;
      const flickAmt = env.flicker;
      const c = this._lc || (this._lc = new THREE.Color());
      const G = this.globeGlow.array, LED = this.ledGlow?.array;
      for (let i = 0; i < this.lamps.length; i++) {
        const l = this.lamps[i];
        let on = 1;
        if (flickAmt > 0 && !l.always) {
          const s = Math.sin(t * (3 + (l.flick % 7)) + l.flick) * Math.sin(t * 0.7 + l.flick * 2);
          on = s > 0.9 - flickAmt * 0.6 ? 0.1 : 1;
          if (flickAmt > 0.75 && (l.flick % 3) < 1.2) on = 0; // some are dead
        }
        l.on = on * (l.always ? Math.max(lit, env.night > 0.3 ? 1 : 0) : lit);
        c.set(l.color || 0xffffff);
        if (l.globe >= 0) { const k = l.on * 2.6; G[l.globe * 3] = c.r * k; G[l.globe * 3 + 1] = c.g * k; G[l.globe * 3 + 2] = c.b * k; }
        if (LED && l.led !== undefined) { const k = l.on * 3; LED[l.led * 3] = c.r * k; LED[l.led * 3 + 1] = c.g * k; LED[l.led * 3 + 2] = c.b * k; }
      }
      this.globeGlow.needsUpdate = true;
      if (this.ledGlow) this.ledGlow.needsUpdate = true;
      // the light pool: the nearest lamps get real lights. Assignments are sticky and every light
      // fades in and out (they used to jump between lamps every frame as you walked: the flicker).
      // Lamps inside a room only light while you are in that room: point lights have no shadows,
      // so an interior light used to shine through the walls onto the lawn outside.
      const inZone = (z) => !z || (cam.y > z.y0 - 1 && cam.y < z.y1 + 1 && (z.r ? (cam.x - z.x) ** 2 + (cam.z - z.z) ** 2 < z.r * z.r : Math.abs(cam.x - z.x) < z.hx && Math.abs(cam.z - z.z) < z.hz));
      const R2 = 90 * 90;
      const cand = [];
      for (const l of this.lamps) {
        if (l.on <= 0.05 || !inZone(l.zone)) continue;
        const d = (l.x - cam.x) ** 2 + (l.z - cam.z) ** 2;
        if (d > R2) continue;
        cand.push({ l, s: d * (l.light ? 0.6 : 1), d });   // a lamp that already has a light keeps it
      }
      cand.sort((a, b) => a.s - b.s);
      const want = new Set(cand.slice(0, this.lightPool.length).map((c) => c.l));
      const k = Math.min(1, dt * 5);
      for (const L of this.lightPool) {
        const l = L.userData.lamp;
        if (l && !want.has(l)) L.userData.target = 0;     // fade out, then free it
        if (l && want.has(l)) {
          const d = Math.sqrt((l.x - cam.x) ** 2 + (l.z - cam.z) ** 2);
          L.userData.target = (l.small ? 6 : l.kind === 'lodge' ? 10 : l.kind === 'interior' ? 8 : 16) * l.on * Math.min(1, (1 - d / 90) * 2);
        }
        L.intensity += (L.userData.target - L.intensity) * k;
        if (l && L.userData.target === 0 && L.intensity < 0.05) { L.intensity = 0; l.light = null; L.userData.lamp = null; }
      }
      for (const l of want) {
        if (l.light) continue;
        const L = this.lightPool.find((x) => !x.userData.lamp);
        if (!L) break;
        L.userData.lamp = l; l.light = L; L.intensity = 0; L.userData.target = 0;
        L.position.set(l.x, l.y - (l.fixture === 'post' || l.globe < 0 ? 0.3 : 0.7), l.z);   // under a pendant, not inside its shade
        L.color.set(l.color || 0xffffff);
        L.distance = l.small ? 9 : l.kind === 'lodge' || l.kind === 'interior' ? 9 : 18;
      }
    }
  }
}
