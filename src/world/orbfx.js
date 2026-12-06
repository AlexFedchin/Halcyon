// Light orbs disintegrating when gathered: the glass shell swells and fades, the core shrinks, the
// ring flies apart, and a few hundred glowing motes peel off the surface, swirl outwards and
// rise, some of them streaming into the player. HDR colour, so bloom makes them glow.
import * as THREE from 'three';

const N = 900;

export class OrbFX {
  constructor(scene) {
    this.pos = new Float32Array(N * 3).fill(-999);
    this.att = new Float32Array(N * 2);   // brightness, size
    this.d = Array.from({ length: N }, () => ({ life: 0 }));
    this.next = 0;
    this.active = [];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aBS', new THREE.BufferAttribute(this.att, 2));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 700 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec2 aBS; uniform float uScale; varying float vB;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vB = aBS.x;
          gl_PointSize = uScale * aBS.y / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vB;
        void main(){ float r = length(gl_PointCoord - 0.5); if (r > 0.5) discard;
          float core = smoothstep(0.5, 0.0, r); core *= core;
          vec3 c = mix(vec3(0.35, 0.95, 1.0), vec3(1.0), core * 0.7) * (0.6 + 3.5 * core);
          gl_FragColor = vec4(c * vB, 1.0); }`,
    }));
    this.points.frustumCulled = false; this.points.userData.noAO = true; this.points.renderOrder = 7;
    scene.add(this.points);
  }

  /** Start dissolving an orb group ({ g, ring, ... }); `target` is the player's chest position. */
  start(o) {
    const g = o.g;
    const meshes = g.children;
    this.active.push({ o, t: 0, base: meshes.map((m) => m.scale.x) });
    const c = g.position;
    for (let i = 0; i < 320; i++) {
      const d = this.d[this.next]; this.next = (this.next + 1) % N;
      const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, k = Math.sqrt(1 - u * u);
      const nx = Math.cos(a) * k, ny = u, nz = Math.sin(a) * k;
      const r = 0.42 * (0.85 + Math.random() * 0.2);
      d.x = c.x + nx * r; d.y = c.y + ny * r; d.z = c.z + nz * r;
      const sp = 0.6 + Math.random() * 1.8;
      d.vx = nx * sp; d.vy = ny * sp * 0.6 + 0.4 + Math.random() * 0.6; d.vz = nz * sp;
      d.swirl = (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 2.5);
      d.cx = c.x; d.cz = c.z;
      d.delay = Math.random() * 0.45;          // the surface peels away over half a second
      d.life = d.max = 0.9 + Math.random() * 1.1;
      d.seek = Math.random() < 0.35;           // some stream into the player
      d.size = 0.03 + Math.random() * 0.05;
    }
  }

  update(dt, target) {
    // the orb itself: shell swells and fades, core shrinks, ring flies apart
    for (let i = this.active.length - 1; i >= 0; i--) {
      const A = this.active[i];
      A.t += dt;
      const k = Math.min(1, A.t / 0.6);
      const [shell, core, ring] = A.o.g.children;
      shell.scale.setScalar(A.base[0] * (1 + k * 0.6));
      core.scale.setScalar(A.base[1] * Math.max(0.001, 1 - k * 1.2) * (1 + Math.sin(A.t * 40) * 0.15 * (1 - k)));
      ring.scale.setScalar(A.base[2] * (1 + k * 1.8));
      ring.rotation.x += dt * 9; ring.rotation.y += dt * 13;
      shell.visible = core.visible = ring.visible = k < 1;
      if (A.t > 0.65) {
        A.o.g.visible = false;
        shell.scale.setScalar(A.base[0]); core.scale.setScalar(A.base[1]); ring.scale.setScalar(A.base[2]);
        shell.visible = core.visible = ring.visible = true;
        this.active.splice(i, 1);
      }
    }
    // motes
    for (let i = 0; i < N; i++) {
      const d = this.d[i];
      if (d.life <= 0) { if (this.att[i * 2] !== 0) { this.att[i * 2] = 0; this.pos[i * 3 + 1] = -999; } continue; }
      if (d.delay > 0) { d.delay -= dt; this.att[i * 2] = 0.6; this.att[i * 2 + 1] = d.size; this.pos[i * 3] = d.x; this.pos[i * 3 + 1] = d.y; this.pos[i * 3 + 2] = d.z; continue; }
      d.life -= dt;
      const age = 1 - d.life / d.max;
      // swirl around the orb's axis, drag, rise; seekers curve into the player
      const rx = d.x - d.cx, rz = d.z - d.cz;
      d.vx += -rz * d.swirl * dt; d.vz += rx * d.swirl * dt;
      d.vx *= 1 - 1.6 * dt; d.vy *= 1 - 1.2 * dt; d.vz *= 1 - 1.6 * dt;
      d.vy += 0.5 * dt;
      if (d.seek && target && age > 0.25) {
        const tx = target.x - d.x, ty = target.y - d.y, tz = target.z - d.z, l = Math.hypot(tx, ty, tz) || 1;
        const pull = 9 * age;
        d.vx += tx / l * pull * dt; d.vy += ty / l * pull * dt; d.vz += tz / l * pull * dt;
        if (l < 0.35) d.life = Math.min(d.life, 0.05);
      }
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      this.pos[i * 3] = d.x; this.pos[i * 3 + 1] = d.y; this.pos[i * 3 + 2] = d.z;
      const fadeIn = Math.min(1, age * 6), fadeOut = Math.min(1, d.life / 0.4);
      this.att[i * 2] = fadeIn * fadeOut * (0.7 + 0.3 * Math.sin(d.life * 30 + i));
      this.att[i * 2 + 1] = d.size * (1 - age * 0.5);
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.aBS.needsUpdate = true;
  }
}
