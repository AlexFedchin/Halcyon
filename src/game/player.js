// First-person player: a capsule moved against the collision BVH and the terrain heightfield.
// Walk / sprint (stamina) / crouch / jump / swim, head bob, surface-aware footsteps, breathing,
// and a flashlight with a battery.
import * as THREE from 'three';
import { WORLD } from '../world/map.js';
import { clamp, damp } from '../core/noise.js';

const R = 0.35, HEIGHT = 1.75, EYE = 1.62, EYE_CROUCH = 1.0;
const WALK = 3.7, RUN = 7.0, CROUCH = 1.9, SWIM = 2.4, JUMP = 5.2, G = 19;

export class Player {
  constructor(camera, world, audio) {
    this.cam = camera;
    this.w = world;
    this.audio = audio;
    this.pos = new THREE.Vector3(0, 20, 0);
    this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0;
    this.grounded = false; this.onStructure = false;
    this.stamina = 1; this.exhausted = false;
    this.crouch = 0; this.swimming = false; this.wading = false;
    this.bobT = 0; this.bobAmt = 0; this.stepDist = 0; this.landDip = 0;
    this.noise = 0;            // how loud the player is right now (0..1), for the creature
    this.fear = 0;
    this.sprinting = false;
    this.airTime = 0;
    this.frozen = false;
    this.flashOn = false; this.battery = 1;
    this.settings = { sens: 1, bob: true, fov: 75 };
    this.seg = new THREE.Line3(new THREE.Vector3(), new THREE.Vector3());
    this.breath = 0; this.tired = 0;

    this.flash = new THREE.SpotLight(0xfff2dd, 0, 42, 0.42, 0.55, 1.6);
    this.flash.castShadow = true;
    this.flash.shadow.mapSize.set(1024, 1024);
    this.flash.shadow.camera.near = 0.3; this.flash.shadow.camera.far = 42;
    this.flash.shadow.bias = -0.0004;
    this.flash.position.set(0.25, -0.25, 0.1);
    this.flash.target.position.set(0, -0.6, -6);
    camera.add(this.flash); camera.add(this.flash.target);
  }

  teleport(x, z, yaw = this.yaw, y = null) {
    const t = this.w.terrain;
    let gy = t.height(x, z);
    if (y !== null) gy = y;
    else {
      const s = this.w.collision.groundAt(x, z, gy + 60, gy - 1);
      if (s !== null && s > gy) gy = s;
    }
    this.pos.set(x, gy + 0.05, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw; this.pitch = 0;
  }

  look(dx, dy) {
    const s = 0.0022 * this.settings.sens;
    this.yaw -= dx * s;
    this.pitch = clamp(this.pitch - dy * s, -1.52, 1.52);
  }

  update(dt, input, gameTime) {
    const t = this.w.terrain;
    const wantCrouch = input.held('KeyC') || input.held('ControlLeft');
    this.crouch = damp(this.crouch, wantCrouch ? 1 : 0, 12, dt);
    let fwd = 0, side = 0;
    if (!this.frozen) {
      if (input.held('KeyW') || input.held('ArrowUp')) fwd += 1;
      if (input.held('KeyS') || input.held('ArrowDown')) fwd -= 1;
      if (input.held('KeyD') || input.held('ArrowRight')) side += 1;
      if (input.held('KeyA') || input.held('ArrowLeft')) side -= 1;
    }
    const moving = fwd !== 0 || side !== 0;
    const wantRun = input.held('ShiftLeft') && fwd > 0 && !wantCrouch && !this.exhausted && !this.swimming;
    this.sprinting = wantRun && moving && this.stamina > 0;
    // stamina
    if (this.sprinting) this.stamina = Math.max(0, this.stamina - dt / 9);
    else this.stamina = Math.min(1, this.stamina + dt / (this.exhausted ? 9 : 5.5));
    if (this.stamina <= 0.001) this.exhausted = true;
    if (this.exhausted && this.stamina > 0.45) this.exhausted = false;

    const speed = this.swimming ? SWIM : this.sprinting ? RUN : wantCrouch ? CROUCH : (this.exhausted ? WALK * 0.75 : WALK);
    const dir = new THREE.Vector3(side, 0, -fwd);
    if (moving) dir.normalize().applyAxisAngle(_up, this.yaw).multiplyScalar(speed);
    const accel = this.grounded || this.swimming ? 14 : 2.5;
    this.vel.x = damp(this.vel.x, dir.x, accel, dt);
    this.vel.z = damp(this.vel.z, dir.z, accel, dt);

    if (input.pressed('Space') && !this.frozen) {
      if (this.grounded && this.crouch < 0.5) { this.vel.y = JUMP; this.grounded = false; this.audio.play('jump', { bus: 'body', vol: 0.25, rate: 0.95 + Math.random() * 0.1 }); }
    }

    // water
    const ground = t.height(this.pos.x, this.pos.z);
    const depth = WORLD.sea - ground;
    this.swimming = depth > 1.35 && this.pos.y < WORLD.sea - 1.0;
    this.wading = !this.swimming && depth > 0.05 && this.pos.y < WORLD.sea + 0.1;
    if (this.swimming) {
      const target = WORLD.sea - 1.25;
      this.vel.y = damp(this.vel.y, (target - this.pos.y) * 3, 4, dt);
      if (input.held('Space')) this.vel.y += 4 * dt;
    } else {
      this.vel.y -= G * dt;
    }
    // swim ladders: walk into one to climb it; at the top you step off onto the deck
    this.climbing = false;
    const ladders = this.w.structs?.ladders;
    if (ladders && moving && !this.frozen) for (const L of ladders) {
      const dx = this.pos.x - L.x, dz = this.pos.z - L.z;
      if (dx * dx + dz * dz > 0.85 || this.pos.y < L.y0 - 1.5 || this.pos.y > L.y1 + 0.2) continue;
      if (-(dir.x * L.nx + dir.z * L.nz) / speed < 0.3) break;   // facing away: no climbing
      this.climbing = true;
      this.vel.set(-L.nx * 0.4, 2.3, -L.nz * 0.4);
      if (this.pos.y > L.y1 - 0.4) { this.pos.set(L.x - L.nx * 1.15, L.y1 + 0.05, L.z - L.nz * 1.15); this.vel.set(0, 0, 0); }
      break;
    }

    // integrate in substeps, resolving collisions
    const steps = Math.ceil(Math.max(1, this.vel.length() * dt / 0.25));
    const sdt = dt / steps;
    const wasGrounded = this.grounded;
    const prevVy = this.vel.y;
    this.grounded = false; this.onStructure = false;
    for (let s = 0; s < steps; s++) this.step(sdt);
    // keep feet glued to ramps/stairs when walking down them
    if (wasGrounded && !this.grounded && this.vel.y <= 0 && !this.swimming) {
      const s = this.w.collision.groundAt(this.pos.x, this.pos.z, this.pos.y + 0.2, this.pos.y - 0.6);
      const tg = t.height(this.pos.x, this.pos.z);
      const best = Math.max(s ?? -1e9, tg);
      if (best > this.pos.y - 0.6 && best <= this.pos.y + 0.05) { this.pos.y = best; this.grounded = true; this.vel.y = 0; this.onStructure = (s ?? -1e9) > tg; }
    }
    if (!this.grounded) this.airTime += dt; else {
      if (this.airTime > 0.35 && prevVy < -6) {
        const hard = prevVy < -11;
        this.audio.play(hard ? 'land_hard' : 'land_soft', { bus: 'body', vol: hard ? 0.5 : 0.35 });
        this.landDip = hard ? 0.22 : 0.1;
        this.footstep(1.2);
      }
      this.airTime = 0;
    }

    // world edge: the sea pushes you back
    const r = Math.hypot(this.pos.x, this.pos.z);
    if (r > 640) { const k = (r - 640) / r; this.pos.x -= this.pos.x * k; this.pos.z -= this.pos.z * k; }
    if (this.pos.y < -40) this.teleport(0, 0);

    // footsteps by distance
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if ((this.grounded || this.swimming) && hs > 0.5) {
      this.stepDist += hs * dt;
      const stride = this.swimming ? 2.2 : this.sprinting ? 2.15 : wantCrouch ? 1.0 : 1.55;
      if (this.stepDist > stride) { this.stepDist = 0; this.footstep(this.sprinting ? 1.35 : wantCrouch ? 0.45 : 1); }
    }
    this.noise = this.grounded && hs > 0.5 ? (this.sprinting ? 1 : wantCrouch ? 0.08 : 0.35) : (this.airTime > 0 ? 0.3 : 0.02);

    // camera: eye height, bob, landing dip, sprint FOV
    this.bobAmt = damp(this.bobAmt, this.grounded && hs > 0.5 ? (this.sprinting ? 1 : 0.55) : 0, 8, dt);
    this.bobT += dt * hs * (this.sprinting ? 1.45 : 1.75);
    this.landDip = damp(this.landDip, 0, 6, dt);
    const eye = EYE + (EYE_CROUCH - EYE) * this.crouch;
    const bob = this.settings.bob ? this.bobAmt : this.bobAmt * 0.15;
    const by = Math.abs(Math.sin(this.bobT)) * 0.065 * bob - this.landDip;
    const bx = Math.cos(this.bobT) * 0.035 * bob;
    this.cam.position.set(this.pos.x, this.pos.y + eye + by, this.pos.z);
    this.cam.rotation.set(0, 0, 0);
    this.cam.rotateY(this.yaw);
    this.cam.rotateX(this.pitch);
    this.cam.rotateZ(-bx * 0.25 + Math.sin(gameTime * 0.8) * 0.002);
    this.cam.translateX(bx);
    const fovT = this.settings.fov + (this.sprinting ? 6 : 0) - this.fear * 4;
    this.cam.fov = damp(this.cam.fov, fovT, 4, dt);
    this.cam.updateProjectionMatrix();

    // breathing: running, then recovering; fear adds its own
    this.breath = damp(this.breath, this.sprinting ? 1 : 0, this.sprinting ? 1.2 : 0.6, dt);
    this.tired = damp(this.tired, Math.max(0, 0.75 - this.stamina) * 1.4 * (this.sprinting ? 0.4 : 1), 0.8, dt);
    this.audio.setLoop('breath_run', this.breath * 0.55, null, 'body');
    this.audio.setLoop('breath_tired', Math.min(0.6, this.tired * 0.7), null, 'body');
    this.audio.setLoop('breath_scared', Math.max(0, this.fear - 0.35) * 0.5, null, 'body');
    this.audio.setLoop('heartbeat', Math.max(0, this.fear - 0.2) * 0.75, 1 + this.fear * 0.35, 'body');
    this.audio.setLoop('amb_underwater', this.cam.position.y < WORLD.sea ? 0.8 : 0, null, 'amb');

    // flashlight
    if (input.pressed('KeyF') && !this.frozen) {
      this.flashOn = !this.flashOn;
      this.audio.play('flashlight', { bus: 'body', vol: 0.4 });
    }
    if (this.flashOn) this.battery = Math.max(0, this.battery - dt / 420);
    const flick = this.flashCut ? 0.02 : this.battery < 0.15 ? (Math.sin(gameTime * 31) * Math.sin(gameTime * 7.3) > 0.6 ? 0.2 : 1) : 1;
    this.flash.intensity = this.flashOn && this.battery > 0 ? 55 * flick * (0.4 + this.battery * 0.6) : 0;
    this.flash.shadow.autoUpdate = this.flash.intensity > 0;
  }

  step(dt) {
    const t = this.w.terrain, col = this.w.collision;
    this.pos.addScaledVector(this.vel, dt);
    // terrain
    const gy = t.height(this.pos.x, this.pos.z);
    if (this.pos.y <= gy) {
      const n = t.normal(this.pos.x, this.pos.z, _n);
      this.pos.y = gy;
      if (n.y > 0.62) { this.grounded = true; if (this.vel.y < 0) this.vel.y = 0; }
      else {
        // too steep: slide
        this.vel.x += n.x * 9 * dt; this.vel.z += n.z * 9 * dt;
        if (this.vel.y < 0) this.vel.y = 0;
      }
    }
    // structures
    this.seg.start.set(this.pos.x, this.pos.y + R, this.pos.z);
    this.seg.end.set(this.pos.x, this.pos.y + HEIGHT - R - this.crouch * 0.6, this.pos.z);
    const push = col.resolveCapsule(this.seg, R);
    if (push.lengthSq() > 1e-10) {
      this.pos.set(this.seg.start.x, this.seg.start.y - R, this.seg.start.z);
      const horiz = Math.hypot(push.x, push.z);
      if (push.y > 0 && push.y > horiz * 0.6) { this.grounded = true; this.onStructure = true; if (this.vel.y < 0) this.vel.y = 0; }
      else if (push.y < 0 && this.vel.y > 0) this.vel.y = 0; // head bump
      else if (horiz > 0 && this.tryStep(push, horiz)) { /* climbed a step */ }
      else if (horiz > 0) {
        // remove velocity into the wall
        const nx = push.x / horiz, nz = push.z / horiz;
        const into = this.vel.x * nx + this.vel.z * nz;
        if (into < 0) { this.vel.x -= into * nx; this.vel.z -= into * nz; }
      }
    }
  }

  /** Blocked while walking: is there a floor up to 0.45 m higher just ahead? Then step onto it. */
  tryStep(push, horiz) {
    const hv = Math.hypot(this.vel.x, this.vel.z);
    if (hv < 0.3 || this.vel.y > 1) return false;
    const dx = this.vel.x / hv, dz = this.vel.z / hv;
    // only when the push opposes the motion (we walked into something)
    if ((push.x * dx + push.z * dz) / horiz > -0.3) return false;
    const fx = this.pos.x + dx * (R + 0.12), fz = this.pos.z + dz * (R + 0.12);
    const s = this.w.collision.groundAt(fx, fz, this.pos.y + 0.5, this.pos.y + 0.02);
    const t = this.w.terrain.height(fx, fz);
    const top = Math.max(s ?? -1e9, t <= this.pos.y + 0.5 ? t : -1e9);
    if (top <= this.pos.y + 0.02 || top > this.pos.y + 0.46) return false;
    // move far enough that the feet are over the new floor: the edge lies somewhere in the 0.47 m
    // probed ahead; moving only 8 cm left the body over the lower ground, so the "stay on the
    // ground" snap pulled it straight back down, every frame (a jittering, stuck walk)
    let adv = 0.08;
    for (const f of [0.1, 0.18, 0.26, 0.34, 0.42]) {
      const g = this.w.collision.groundAt(this.pos.x + dx * f, this.pos.z + dz * f, this.pos.y + 0.5, this.pos.y + 0.02);
      if (g !== null && g > top - 0.03) { adv = f + 0.04; break; }
    }
    // is there head room at the new height?
    this.seg.start.set(fx, top + R + 0.02, fz);
    this.seg.end.set(fx, top + HEIGHT - R - this.crouch * 0.6, fz);
    const p2 = this.w.collision.resolveCapsule(this.seg, R - 0.05);
    if (p2.lengthSq() > 0.01) return false;
    this.pos.set(this.pos.x + dx * adv, top + 0.01, this.pos.z + dz * adv);
    this.grounded = true; this.onStructure = true;
    if (this.vel.y < 0) this.vel.y = 0;
    return true;
  }

  surface() {
    if (this.swimming || this.wading) return 'water';
    if (this.onStructure) return this.w.structureSurface(this.pos.x, this.pos.y, this.pos.z);
    return this.w.terrain.surface(this.pos.x, this.pos.z);
  }

  footstep(intensity) {
    const s = this.surface();
    this.audio.footstep(s, intensity * (s === 'water' ? 0.8 : 1));
  }
}

const _up = new THREE.Vector3(0, 1, 0), _n = new THREE.Vector3();
