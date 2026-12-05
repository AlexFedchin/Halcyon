// The plaza fountain: water surfaces in both basins, continuous arcing jets (tubes along real
// ballistic paths), a central plume opening into a falling umbrella sheet, a curtain spilling over
// the upper bowl, foam where the water lands and a few droplets. One "moving water" shader drives
// the streams: streaks flowing along each stream, bright fresnel edges, a soft aqua glow at night.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { waterMaterial } from './water.js';
import { shared, GLSL_NOISE } from '../render/materials.js';
import { rng } from '../core/noise.js';

const G = 9.8;

function streamMaterial({ along = 'x', alpha = 0.6, alongRep = 14, acrossRep = 5, speed = 3.5, endFade = true, streaky = false }) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: shared.uTime, uNight: shared.uNight, uDecay: shared.uDecay, uAlpha: { value: alpha } },
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uTime; uniform float uNight; uniform float uDecay; uniform float uAlpha; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      ${GLSL_NOISE}
      void main(){
        float s = ${along === 'x' ? 'vUv.x' : along === 'y' ? 'vUv.y' : '1.0 - vUv.y'};
        float a = ${along === 'x' ? 'vUv.y' : 'vUv.x'};
        float n1 = hNoise(vec2(a * ${acrossRep.toFixed(1)}, s * ${alongRep.toFixed(1)} - uTime * ${speed.toFixed(2)}));
        float n2 = hNoise(vec2(a * ${(acrossRep * 3).toFixed(1)}, s * ${(alongRep * 2.5).toFixed(1)} - uTime * ${(speed * 1.6).toFixed(2)}));
        float st = n1 * 0.6 + n2 * 0.4;
        float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        float al = uAlpha * (0.3 + 0.7 * st) * (0.55 + 0.45 * f);
        ${streaky ? 'al *= smoothstep(0.35, 0.75, hNoise(vec2(a * 140.0, s * 3.0 - uTime * 2.0))) * 1.6 * smoothstep(0.0, 0.25, s);' : ''}
        ${endFade ? 'al *= smoothstep(1.0, 0.82, s) * smoothstep(0.0, 0.04, s);' : ''}
        vec3 c = mix(vec3(0.70, 0.92, 1.0), vec3(1.0), st * 0.6 + f * 0.4);
        c *= mix(1.15, 0.12, uNight);
        c += vec3(0.25, 0.85, 1.0) * uNight * 0.55 * (0.5 + st);
        c = mix(c, c * vec3(0.8, 0.9, 0.75), uDecay);
        gl_FragColor = vec4(c, al);
      }`,
  });
}

export class Fountain {
  constructor(scene, terrain, f) {
    this.f = f;
    this.r = rng(21);
    this.group = new THREE.Group(); this.group.name = 'fountain';
    scene.add(this.group);
    const add = (mesh, order = 3) => { mesh.userData.noAO = true; mesh.renderOrder = order; mesh.frustumCulled = false; this.group.add(mesh); return mesh; };

    // water in both basins
    const pool = (r, y, depth) => {
      const g = new THREE.CircleGeometry(r, 64); g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, waterMaterial(terrain, { ocean: false, depth, tint: { shallow: 0x7ff8ff, deep: 0x2aa6e8 } }));
      m.position.set(f.x, y, f.z); m.receiveShadow = true;
      return add(m, 1);
    };
    pool(f.r0 - 0.05, f.y0, 0.55);
    pool(f.r1 - 0.05, f.y1, 0.35);

    this.foamSpots = [];
    this.dropSpawns = [];
    // ring jets: inner ring shooting outward from the column, outer ring arching inward from the rim
    const jets = [];
    const arc = (x0, y0, z0, vx, vy, vz, yEnd, radius) => {
      const pts = [];
      const disc = vy * vy + 2 * G * (y0 - yEnd);
      const T = (vy + Math.sqrt(Math.max(disc, 0))) / G;
      for (let i = 0; i <= 28; i++) { const t = T * i / 28; pts.push(new THREE.Vector3(x0 + vx * t, y0 + vy * t - 0.5 * G * t * t, z0 + vz * t)); }
      jets.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, radius, 6, false));
      const end = pts[pts.length - 1];
      this.foamSpots.push({ x: end.x, y: yEnd + 0.012, z: end.z, s: 0.9 });
      this.dropSpawns.push({ x: end.x, y: yEnd, z: end.z });
    };
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      arc(f.x + c * 1.55, f.y0 + 0.05, f.z + s * 1.55, c * 3.0, 4.6, s * 3.0, f.y0, 0.06);
    }
    for (let i = 0; i < 24; i++) {
      const a = (i + 0.5) / 24 * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      arc(f.x + c * (f.r0 - 0.25), f.y0 + 0.08, f.z + s * (f.r0 - 0.25), -c * 1.55, 3.4, -s * 1.55, f.y0, 0.04);
    }
    add(new THREE.Mesh(mergeGeometries(jets), streamMaterial({ along: 'x', alpha: 0.75, alongRep: 16, acrossRep: 4, speed: 4.5 })));

    // central plume and its umbrella sheet back into the upper bowl
    const apexY = f.top + 0.9 + 2.4;
    const plume = new THREE.CylinderGeometry(0.06, 0.1, apexY - (f.top + 0.85), 10, 12, true);
    plume.translate(0, (apexY + f.top + 0.85) / 2, 0);
    const pm = add(new THREE.Mesh(plume, streamMaterial({ along: 'y', alpha: 0.85, alongRep: 10, acrossRep: 3, speed: -5, endFade: false })));
    pm.position.set(f.x, 0, f.z);
    const prof = [];
    const tEnd = Math.sqrt((apexY - f.y1) / (0.5 * G));
    for (let i = 0; i <= 24; i++) { const t = tEnd * i / 24; prof.push(new THREE.Vector2(0.06 + 1.1 * t + 0.25 * t, apexY - 0.5 * G * t * t)); }
    const um = add(new THREE.Mesh(new THREE.LatheGeometry(prof, 48), streamMaterial({ along: 'y', alpha: 0.5, alongRep: 6, acrossRep: 90, speed: 2.4, streaky: true })));
    um.position.set(f.x, 0, f.z);
    const rEnd = prof[prof.length - 1].x;
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; this.foamSpots.push({ x: f.x + Math.cos(a) * rEnd, y: f.y1 + 0.012, z: f.z + Math.sin(a) * rEnd, s: 0.7 }); }
    this.dropSpawns.push({ x: f.x, y: apexY, z: f.z, apex: true });

    // the curtain spilling over the upper bowl into the lower pool
    const cprof = [];
    const h = f.y1 + 0.2 - f.y0;
    for (let i = 0; i <= 16; i++) { const t = i / 16; cprof.push(new THREE.Vector2(f.r1 + 0.8 + Math.sin(t * Math.PI * 0.5) * 0.45, f.y1 + 0.2 - h * t)); }
    const cm = add(new THREE.Mesh(new THREE.LatheGeometry(cprof, 72), streamMaterial({ along: 'y', alpha: 0.5, alongRep: 7, acrossRep: 60, speed: 2.8, endFade: false })));
    cm.position.set(f.x, 0, f.z);
    const rc = cprof[cprof.length - 1].x;
    for (let i = 0; i < 20; i++) { const a = i / 20 * Math.PI * 2; this.foamSpots.push({ x: f.x + Math.cos(a) * rc, y: f.y0 + 0.012, z: f.z + Math.sin(a) * rc, s: 1.0 }); }

    // foam patches (one instanced quad each)
    const fq = new THREE.PlaneGeometry(1, 1); fq.rotateX(-Math.PI / 2);
    const foamSeed = new Float32Array(this.foamSpots.length);
    this.foamSpots.forEach((_, i) => { foamSeed[i] = this.r() * 10; });
    fq.setAttribute('aSeed', new THREE.InstancedBufferAttribute(foamSeed, 1));
    const foam = new THREE.InstancedMesh(fq, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: shared.uTime, uNight: shared.uNight },
      vertexShader: `attribute float aSeed; varying vec2 vUv; varying float vSeed; void main(){ vUv = uv; vSeed = aSeed; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uTime; uniform float uNight; varying vec2 vUv; varying float vSeed; ${GLSL_NOISE}
        void main(){ vec2 p = vUv - 0.5; float d = length(p) * 2.0;
          float n = hNoise(vUv * 9.0 + vec2(uTime * 1.3 + vSeed, -uTime * 0.9)) * hNoise(vUv * 17.0 - uTime * 1.7 + vSeed);
          float ring = 0.5 + 0.5 * sin(d * 14.0 - uTime * 7.0 + vSeed);
          float a = smoothstep(1.0, 0.25, d) * (n * 2.2 + ring * 0.25) * 0.85;
          vec3 c = vec3(1.0) * mix(1.0, 0.15, uNight) + vec3(0.2, 0.7, 0.9) * uNight * 0.4;
          gl_FragColor = vec4(c, clamp(a, 0.0, 0.9)); }`,
    }), this.foamSpots.length);
    const m4 = new THREE.Matrix4();
    this.foamSpots.forEach((s, i) => foam.setMatrixAt(i, m4.compose(new THREE.Vector3(s.x, s.y, s.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), i), new THREE.Vector3(s.s, 1, s.s))));
    add(foam, 2);

    // droplets: short splashes at the landing points, a sprinkle from the plume's apex
    this.nDrops = 700;
    const dg = new THREE.BufferGeometry();
    this.dPos = new Float32Array(this.nDrops * 3); this.dVel = new Float32Array(this.nDrops * 3); this.dLife = new Float32Array(this.nDrops).fill(-1);
    dg.setAttribute('position', new THREE.BufferAttribute(this.dPos, 3));
    this.drops = add(new THREE.Points(dg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uNight: shared.uNight, uScale: { value: 700 } },
      vertexShader: `uniform float uScale; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = uScale * 0.045 / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uNight; void main(){ vec2 p = gl_PointCoord - 0.5; float d = length(p); if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.15, d); vec3 c = mix(vec3(0.8, 0.95, 1.0), vec3(1.0), smoothstep(0.3, 0.0, d)) * mix(1.1, 0.15, uNight) + vec3(0.2, 0.8, 1.0) * uNight * 0.5;
        gl_FragColor = vec4(c, a * 0.85); }`,
    })), 4);
    this.di = 0;
  }

  update(dt, active) {
    this.group.visible = active;
    if (!active) return;
    const spawn = Math.min(60, Math.floor(dt * 900));
    for (let k = 0; k < spawn; k++) {
      const s = this.dropSpawns[Math.floor(this.r() * this.dropSpawns.length)];
      const i = this.di; this.di = (this.di + 1) % this.nDrops;
      const a = this.r() * Math.PI * 2;
      const sp = s.apex ? 0.4 + this.r() * 1.2 : 0.3 + this.r() * 0.8;
      this.dPos[i * 3] = s.x; this.dPos[i * 3 + 1] = s.y; this.dPos[i * 3 + 2] = s.z;
      this.dVel[i * 3] = Math.cos(a) * sp; this.dVel[i * 3 + 1] = s.apex ? this.r() * 0.6 : 0.8 + this.r() * 1.6; this.dVel[i * 3 + 2] = Math.sin(a) * sp;
      this.dLife[i] = s.apex ? 1.2 : 0.5;
      this.dPos[i * 3 + 1] += 0.02;
      this.dLife[i] -= this.r() * 0.2;
    }
    for (let i = 0; i < this.nDrops; i++) {
      if (this.dLife[i] <= 0) { this.dPos[i * 3 + 1] = -999; continue; }
      this.dLife[i] -= dt;
      this.dVel[i * 3 + 1] -= G * dt;
      this.dPos[i * 3] += this.dVel[i * 3] * dt; this.dPos[i * 3 + 1] += this.dVel[i * 3 + 1] * dt; this.dPos[i * 3 + 2] += this.dVel[i * 3 + 2] * dt;
      if (this.dPos[i * 3 + 1] < this.f.y0) this.dLife[i] = 0;
    }
    this.drops.geometry.attributes.position.needsUpdate = true;
  }
}
