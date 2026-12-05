// Life on the island: koi in the pond, butterflies over the flowers, gulls over the lagoon,
// crystal jellyfish drifting in the shallows (they glow at night). Animated Sketchfab models.
import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGLB, normalizeScene } from '../core/assets.js';
import { registerTree } from '../render/materials.js';
import { PLACES } from './map.js';
import { rng } from '../core/noise.js';

export class Fauna {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'fauna';
    this.agents = [];
    this.r = rng(31);
  }

  async build(terrain, structs) {
    const [koi, fly, gull, jelly] = await Promise.all(['koi', 'butterfly', 'seagull', 'jellyfish'].map(loadGLB));
    const spawn = (gltf, height, opts = {}) => {
      const src = SkeletonUtils.clone(gltf.scene);
      const obj = normalizeScene(src, height);
      registerTree(obj);
      obj.traverse((o) => { if (o.isMesh) { o.castShadow = !!opts.shadow; o.receiveShadow = true; o.frustumCulled = false; } });
      const mixer = new THREE.AnimationMixer(src);
      if (gltf.animations[0]) { const a = mixer.clipAction(gltf.animations[0]); a.play(); a.time = this.r() * a.getClip().duration; a.timeScale = opts.speed || 1; }
      this.group.add(obj);
      return { obj, mixer };
    };
    // koi in the biodome pond
    const pond = (structs.pools || []).find((p) => p.koi);
    if (pond) for (let i = 0; i < 7; i++) {
      const a = spawn(koi, 0.18, { speed: 0.8 });
      this.agents.push({ ...a, kind: 'koi', cx: pond.x, cz: pond.z, y: pond.y - 0.35, rad: 2 + this.r() * 3.5, sp: 0.15 + this.r() * 0.15, ph: this.r() * 6.28, dir: this.r() < 0.5 ? 1 : -1 });
    }
    // butterflies in meadow, skywalk gardens and dome
    const flySpots = [[PLACES.meadow.x, PLACES.meadow.z, 6], [PLACES.skywalk.x, PLACES.skywalk.z, 3], [structs.domeInside?.x ?? 270, structs.domeInside?.z ?? -170, 4], [PLACES.plaza.x + 20, PLACES.plaza.z + 40, 3], [PLACES.highlands.x, PLACES.highlands.z, 3]];
    for (const [fx, fz, n] of flySpots) for (let i = 0; i < n; i++) {
      const a = spawn(fly, 0.12, { speed: 1.6 + this.r() * 0.6 });
      // morpho blue, like the butterflies of the old desktop wallpapers (a few stay orange)
      const blue = this.r() < 0.75;
      const tint = blue ? new THREE.Color(0.15, 0.45, 1.0) : new THREE.Color(1.0, 0.6, 0.15);
      a.obj.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); if (o.material.color) o.material.color.multiply(tint).multiplyScalar(blue ? 1.6 : 1.1); if (blue) { o.material.emissive = new THREE.Color(0.02, 0.08, 0.25); } } });
      this.agents.push({ ...a, kind: 'fly', hx: fx + (this.r() - 0.5) * 50, hz: fz + (this.r() - 0.5) * 50, ph: this.r() * 100, sp: 0.6 + this.r() * 0.5 });
    }
    // gulls circling the lagoon and coast
    for (let i = 0; i < 9; i++) {
      const a = spawn(gull, 0.9, { speed: 1 + this.r() * 0.4 });
      const c = i < 6 ? PLACES.lagoon : { x: -420, z: 100 };
      this.agents.push({ ...a, kind: 'gull', cx: c.x + (this.r() - 0.5) * 60, cz: c.z + (this.r() - 0.5) * 60, y: 22 + this.r() * 18, rad: 25 + this.r() * 40, sp: 0.18 + this.r() * 0.1, ph: this.r() * 6.28 });
    }
    // jellyfish in the lagoon shallows
    this.jellyMats = [];
    for (let i = 0; i < 14; i++) {
      const a = spawn(jelly, 0.9, { speed: 0.6 });
      a.obj.traverse((o) => {
        if (!o.isMesh) return;
        const src = o.material;
        o.material = new THREE.MeshStandardMaterial({ map: src.map, color: src.color, transparent: true, opacity: 0.55, depthWrite: false, roughness: 0.2, side: THREE.DoubleSide,
          emissive: new THREE.Color(0x66e0ff), emissiveIntensity: 0, emissiveMap: src.map });
        this.jellyMats.push(o.material);
        o.userData.noAO = true;
      });
      let x, z, tries = 0;
      do { x = PLACES.lagoon.x + (this.r() - 0.5) * 180; z = PLACES.lagoon.z + (this.r() - 0.5) * 140; tries++; } while (terrain.height(x, z) > -1.5 && tries < 40);
      this.agents.push({ ...a, kind: 'jelly', x, z, depth: Math.max(-0.8, terrain.height(x, z) + 1.2), ph: this.r() * 6.28 });
    }
    return this.group;
  }

  update(dt, t, env) {
    for (const a of this.agents) {
      const d2 = (a.obj.position.x - env.cam.x) ** 2 + (a.obj.position.z - env.cam.z) ** 2;
      const near = d2 < (a.kind === 'gull' ? 220 * 220 : a.kind === 'fly' ? 70 * 70 : 120 * 120);
      if (a.kind === 'koi') {
        const ang = a.ph + t * a.sp * a.dir;
        a.obj.position.set(a.cx + Math.cos(ang) * a.rad, a.y + Math.sin(t + a.ph) * 0.05, a.cz + Math.sin(ang) * a.rad * 0.8);
        a.obj.rotation.y = -ang - (a.dir > 0 ? 0 : Math.PI);
        a.obj.visible = env.decay < 0.9;
      } else if (a.kind === 'fly') {
        a.obj.visible = env.night < 0.5 && env.decay < 0.7 && near;
        if (!a.obj.visible) continue;
        const tt = t * a.sp + a.ph;
        const x = a.hx + Math.sin(tt * 0.7) * 6 + Math.sin(tt * 1.9) * 1.5, z = a.hz + Math.cos(tt * 0.5) * 6 + Math.cos(tt * 2.3) * 1.5;
        const y = env.terrain.height(x, z) + 0.7 + Math.abs(Math.sin(tt * 1.3)) * 1.2;
        const p = a.obj.position;
        a.obj.rotation.y = Math.atan2(x - p.x, z - p.z);
        p.set(x, y, z);
      } else if (a.kind === 'gull') {
        a.obj.visible = env.night < 0.6 && env.decay < 0.8;
        const ang = a.ph + t * a.sp;
        a.obj.position.set(a.cx + Math.cos(ang) * a.rad, a.y + Math.sin(t * 0.3 + a.ph) * 3, a.cz + Math.sin(ang) * a.rad);
        a.obj.rotation.set(0, -ang, -0.25);
      } else if (a.kind === 'jelly') {
        a.obj.position.set(a.x + Math.sin(t * 0.05 + a.ph) * 4, a.depth + Math.sin(t * 0.4 + a.ph) * 0.25 - 1.4, a.z + Math.cos(t * 0.04 + a.ph) * 4);
      }
      if (a.kind === 'jelly' || a.kind === 'koi') a.obj.visible = near && (a.kind !== 'koi' || env.decay < 0.9);
      if (near && a.obj.visible) {
        // far animals animate at a lower rate
        a.acc = (a.acc || 0) + dt;
        const step = d2 < 40 * 40 ? 0 : 1 / 15;
        if (a.acc >= step) { a.mixer.update(a.acc); a.acc = 0; }
      }
    }
    if (this.jellyMats) for (const m of this.jellyMats) m.emissiveIntensity = env.night * 2.2 * (1 - env.decay * 0.5);
  }
}
