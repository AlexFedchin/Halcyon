// Effects: fountain jets, the waterfall and its mist, pool surfaces, floating iridescent bubbles
// (the most Frutiger Aero thing there is), fireflies, rain, lamp halos and a small pool of real
// point lights handed to the lamps nearest the player at night.
import * as THREE from 'three';
import { waterMaterial } from './water.js';
import { register, shared } from '../render/materials.js';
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
      // a curved sheet: parabola from the lip outward and down
      const segY = 40, segX = 10;
      const geo = new THREE.PlaneGeometry(w.w, 1, segX, segY);
      const p = geo.attributes.position;
      const H = w.top - w.bottom;
      for (let i = 0; i < p.count; i++) {
        const u = p.getX(i), v = 0.5 - p.getY(i); // v: 0 top .. 1 bottom
        const drop = v * H;
        const outX = Math.sqrt(Math.max(drop, 0) / H) * w.out * 0.9 + 0.3;
        p.setXYZ(i, w.x + outX, w.top - drop, w.z + u);
      }
      geo.computeVertexNormals();
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: { uTime: shared.uTime, uNight: shared.uNight, uDecay: shared.uDecay },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform float uTime; uniform float uNight; uniform float uDecay; varying vec2 vUv;
          float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
          float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
          void main(){
            float v = 1.0 - vUv.y;
            float s = n(vec2(vUv.x * 40.0, v * 6.0 - uTime * 3.2)) * 0.6 + n(vec2(vUv.x * 90.0, v * 14.0 - uTime * 5.0)) * 0.4;
            float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
            float a = (0.35 + s * 0.65) * edge * (0.75 + v * 0.25);
            vec3 c = mix(vec3(0.75, 0.92, 1.0), vec3(1.0), s);
            c = mix(c, vec3(0.55, 0.62, 0.5), uDecay * 0.6);
            c *= mix(1.0, 0.18, uNight);
            gl_FragColor = vec4(c, a * 0.9);
          }`,
      });
      const m = new THREE.Mesh(geo, mat);
      m.userData.noAO = true; m.renderOrder = 3;
      this.group.add(m);
      // mist at the foot
      const n = 500;
      const mg = new THREE.BufferGeometry();
      const pos = new Float32Array(n * 3), seed = new Float32Array(n);
      for (let k = 0; k < n; k++) { seed[k] = this.r(); }
      mg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mist = new THREE.Points(mg, pointsMaterial(this.dot, { color: 0xffffff, size: 2.6, opacity: 0.18 }));
      mist.frustumCulled = false; mist.userData.noAO = true;
      this.group.add(mist);
      this.falls.push({ w, mist, pos, seed, n, mat });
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
    // all lamps get a halo sprite; the nearest ones also get a real light
    this.lamps = [];
    const geo = new THREE.BufferGeometry();
    const all = this.s.lamps;
    const pos = new Float32Array(all.length * 3), col = new Float32Array(all.length * 3);
    all.forEach((l, i) => {
      pos.set([l.x, l.y, l.z], i * 3);
      const c = new THREE.Color(l.color || 0xffffff);
      col.set([c.r, c.g, c.b], i * 3);
      this.lamps.push({ ...l, flick: this.r() * 100, on: 1 });
    });
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.haloCol = col;
    this.haloBase = col.slice();
    const m = pointsMaterial(this.dot, { size: 2.2, additive: true, opacity: 0 });
    m.vertexColors = true;
    this.halos = new THREE.Points(geo, m);
    this.halos.frustumCulled = false; this.halos.userData.noAO = true;
    this.group.add(this.halos);
    this.lightPool = [];
    const n = this.q.lights;
    for (let i = 0; i < n; i++) {
      const L = new THREE.PointLight(0xffffff, 0, 18, 2);
      L.castShadow = false;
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
        const ph = (t * 0.25 + s * 7) % 1;
        f.pos[k * 3] = w.x + w.out * 0.9 + Math.sin(s * 50) * 4 + ph * 3;
        f.pos[k * 3 + 1] = w.bottom + 0.5 + ph * 7 * (0.4 + s);
        f.pos[k * 3 + 2] = w.z + (s - 0.5) * w.w * 1.4 + Math.sin(t + s * 9) * 1.5;
      }
      f.mist.geometry.attributes.position.needsUpdate = true;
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
    // fireflies: early nights only, near the player, never in the storm
    {
      const ffA = env.night * Math.max(0, 1 - env.decay * 2.5) * (1 - env.storm);
      this.fireflies.material.opacity = ffA;
      if (ffA > 0.01) {
        this.ffSeed.forEach((f, i) => {
          const x = cam.x + ((f.x - cam.x * 0.0) % 80), z = cam.z + ((f.z) % 80);
          const wx = cam.x + f.x + Math.sin(t * 0.3 + f.ph) * 2, wz = cam.z + f.z + Math.cos(t * 0.27 + f.ph) * 2;
          const blink = Math.max(0, Math.sin(t * 1.7 + f.ph * 3));
          this.ffPos[i * 3] = wx; this.ffPos[i * 3 + 2] = wz;
          const near = (wx - cam.x) ** 2 + (wz - cam.z) ** 2 < 16;
          this.ffPos[i * 3 + 1] = blink > 0.2 && !near ? this.t.height(wx, wz) + f.h + Math.sin(t + f.ph) * 0.3 : -999;
          void x; void z;
        });
        this.fireflies.geometry.attributes.position.needsUpdate = true;
      }
    }
    // rain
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
          const y = cam.y + 20 - ((this.rainSeed[i * 3 + 1] + fall) % 40);
          pos[i * 6] = x; pos[i * 6 + 1] = y; pos[i * 6 + 2] = z;
          pos[i * 6 + 3] = x + 0.05; pos[i * 6 + 4] = y - 0.7; pos[i * 6 + 5] = z + 0.03;
        }
        this.rain.geometry.attributes.position.needsUpdate = true;
      }
    }
    // lamps: on at dusk, flickering more each day; nearest ones get real lights
    {
      const lit = env.lampsOn;
      this.halos.material.opacity = lit * 0.75;
      const flickAmt = env.flicker;
      for (let i = 0; i < this.lamps.length; i++) {
        const l = this.lamps[i];
        let on = 1;
        if (flickAmt > 0 && !l.always) {
          const s = Math.sin(t * (3 + (l.flick % 7)) + l.flick) * Math.sin(t * 0.7 + l.flick * 2);
          on = s > 0.9 - flickAmt * 0.6 ? 0.1 : 1;
          if (flickAmt > 0.75 && (l.flick % 3) < 1.2) on = 0; // some are dead
        }
        l.on = on * (l.always ? Math.max(lit, env.night > 0.3 ? 1 : 0) : lit);
        this.haloCol[i * 3] = this.haloBase[i * 3] * l.on; this.haloCol[i * 3 + 1] = this.haloBase[i * 3 + 1] * l.on; this.haloCol[i * 3 + 2] = this.haloBase[i * 3 + 2] * l.on;
      }
      this.halos.geometry.attributes.color.needsUpdate = true;
      // assign the light pool
      const near = this.lamps.filter((l) => l.on > 0.05).map((l) => ({ l, d: (l.x - cam.x) ** 2 + (l.z - cam.z) ** 2 })).sort((a, b) => a.d - b.d);
      this.lightPool.forEach((L, i) => {
        const n = near[i];
        if (!n || n.d > 90 * 90) { L.intensity = 0; return; }
        L.position.set(n.l.x, n.l.y - 0.3, n.l.z);
        L.color.set(n.l.color || 0xffffff);
        const fade = 1 - Math.sqrt(n.d) / 90;
        L.intensity = (n.l.small ? 6 : n.l.kind === 'lodge' ? 14 : 22) * n.l.on * Math.min(1, fade * 2);
        L.distance = n.l.small ? 9 : n.l.kind === 'lodge' ? 10 : 20;
      });
    }
  }
}
