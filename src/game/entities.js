// What walks Halcyon at night.
//  Attendants (mannequins): glossy white figures. They only move while nobody is looking, and
//    freeze mid-pose the instant you do. From day 3 they stand around in daylight too, watching;
//    from day 4 those statues creep up on you when your back is turned. From dusk on day 3 they
//    hunt, and when one is close your flashlight stutters: in the dark beat, they move.
//  The creature (from dusk on day 4, all of day 5): shows itself first, standing far off with
//    glowing eyes, then charges. It hears you (sprinting is loud), comes to look, chases when it
//    sees you. It cannot climb: decks, ramps and walkways above the ground are safe from it.
import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGLB, normalizeScene } from '../core/assets.js';
import { registerTree } from '../render/materials.js';
import { rng } from '../core/noise.js';
import { log } from '../core/log.js';

const _v = new THREE.Vector3(), _d = new THREE.Vector3(), _h = new THREE.Vector3(), _ax = new THREE.Vector3(), _fw = new THREE.Vector3(), _up = new THREE.Vector3(), _q = new THREE.Quaternion(), _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4();

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,255,255,0.9)'); g.addColorStop(0.45, 'rgba(255,255,255,0.25)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function clipByName(gltf, name) {
  return gltf.animations.find((a) => a.name.toLowerCase().endsWith(name.toLowerCase()));
}

export class Entities {
  constructor(world, audio) {
    this.w = world; this.audio = audio;
    this.group = new THREE.Group(); this.group.name = 'entities';
    this.mannequins = [];
    this.creature = null;
    this.r = rng(666);
    this.active = false;
  }

  async load() {
    const [man, cre] = await Promise.all([loadGLB('mannequin'), loadGLB('creature')]);
    this.manG = man; this.creG = cre;
    const glossy = new THREE.MeshPhysicalMaterial({ color: 0xf4f6f8, roughness: 0.28, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 });
    for (let i = 0; i < 8; i++) {
      const src = SkeletonUtils.clone(man.scene);
      src.traverse((o) => { if (o.isMesh) { o.material = glossy; o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
      const obj = normalizeScene(src, 1.86);
      registerTree(obj);
      const mixer = new THREE.AnimationMixer(src);
      const pose = mixer.clipAction(clipByName(man, 'run') || man.animations[0]);
      pose.play();
      const walk = mixer.clipAction(clipByName(man, 'walk') || man.animations[0]);
      obj.visible = false;
      this.group.add(obj);
      this.mannequins.push({ obj, mixer, pose, walk, mode: 'off', seen: true, lastSeenT: 0, movedUnseen: 0 });
    }
    {
      const src = SkeletonUtils.clone(cre.scene);
      src.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
      const obj = normalizeScene(src, 2.35);
      registerTree(obj);
      const mixer = new THREE.AnimationMixer(src);
      const A = {};
      for (const n of ['idle', 'walk', 'Run', 'roar', 'attack_1', 'battle_idle']) { const c = clipByName(cre, n); if (c) A[n.toLowerCase()] = mixer.clipAction(c); }
      if (A.roar) { A.roar.setLoop(THREE.LoopOnce, 1); A.roar.clampWhenFinished = true; }
      if (A.attack_1) { A.attack_1.setLoop(THREE.LoopOnce, 1); }
      obj.visible = false;
      this.group.add(obj);
      // eyes: two small glowing points that show through the dark and the fog, so it can be seen far off
      const eyeM = new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false, toneMapped: false });
      eyeM.color.setRGB(2.6, 0.18, 0.05);
      const eyes = [0, 1].map(() => { const e = new THREE.Sprite(eyeM); e.visible = false; e.renderOrder = 5; this.group.add(e); return e; });
      const head = src.getObjectByName('Head_015') || src.getObjectByName('Head');
      this.creature = { obj, mixer, A, eyes, head, state: 'off', cur: null, target: new THREE.Vector3(), lostT: 0, roarT: 0, heardT: 0, speed: 0, growlT: 5, seenT: 0, stalkT: 0 };
      this.creEmitter = this.audio.emitter('static_loop', { x: 0, y: -100, z: 0 }, { ref: 3, max: 30, vol: 0 });
    }
    return this.group;
  }

  /** Configure for the current phase. phase: 'day' | 'dusk' | 'night' | 'off' ; day number 1..5 */
  setup(day, phase, player) {
    const W = this.w;
    // the hunt starts at dusk from day 3, and runs all of day 5 (the storm afternoon)
    const hunt = phase !== 'off' && ((day >= 3 && (phase === 'dusk' || phase === 'night')) || day >= 5);
    if (hunt && this.hunting === day) return;   // dusk → night: keep what is already out there
    this.hunting = hunt ? day : 0;
    this.day = day; this.phase = phase;
    for (const m of this.mannequins) { m.mode = 'off'; m.obj.visible = false; }
    const c = this.creature;
    if (c) { c.state = 'off'; c.obj.visible = false; c.chasing = false; c.eyes.forEach((e) => { e.visible = false; }); }
    const spots = W.mannequinSpots;
    const place = (m, s) => {
      m.obj.position.set(s.x, s.y, s.z);
      m.obj.rotation.y = s.ry ?? this.r() * Math.PI * 2;
      m.obj.visible = true;
      m.pose.time = this.r() * m.pose.getClip().duration;
      m.mixer.update(0);
    };
    if (phase === 'day' && day >= 3 && !hunt) {
      // statues standing in odd places, all facing where the player will come from
      const n = day >= 4 ? 6 : 3;
      const pick = [...spots].sort(() => this.r() - 0.5).slice(0, n);
      pick.forEach((s, i) => { place(this.mannequins[i], s); this.mannequins[i].mode = 'statue'; });
    }
    if (phase === 'night' || hunt) {
      if (day === 2) {
        // one watcher, far off, that is gone when you get close
        const s = spots[Math.floor(this.r() * spots.length)];
        place(this.mannequins[0], s);
        this.mannequins[0].mode = 'watcher';
      }
      if (hunt) {
        const n = day >= 5 ? 8 : day >= 4 ? 6 : 4;
        for (let i = 0; i < n; i++) this.respawnMannequin(this.mannequins[i], player, 45 + this.r() * 50);
        if (day >= 4 && c) this.stalkCreature(player, 55 + this.r() * 15);
      }
    }
    this.active = true;
    log.event('entities setup', { day, phase });
  }

  respawnMannequin(m, player, dist) {
    for (let tries = 0; tries < 30; tries++) {
      const a = this.r() * Math.PI * 2;
      const x = player.pos.x + Math.cos(a) * dist, z = player.pos.z + Math.sin(a) * dist;
      const y = this.w.terrain.height(x, z);
      if (y < 0.5 || Math.hypot(x, z) > 600) continue;
      m.obj.position.set(x, y, z);
      m.obj.visible = true;
      m.mode = 'hunt';
      m.pose.time = this.r() * m.pose.getClip().duration;
      m.mixer.update(0);
      return;
    }
  }

  spawnCreature(player, dist) {
    const c = this.creature;
    for (let tries = 0; tries < 40; tries++) {
      const a = this.r() * Math.PI * 2;
      const x = player.pos.x + Math.cos(a) * dist, z = player.pos.z + Math.sin(a) * dist;
      const y = this.w.terrain.height(x, z);
      if (y < 0.5 || Math.hypot(x, z) > 600) continue;
      c.obj.position.set(x, y, z);
      c.obj.visible = true;
      c.state = 'wander'; c.stalkT = 0; c.chasing = false;
      c.target.set(player.pos.x + (this.r() - 0.5) * 80, 0, player.pos.z + (this.r() - 0.5) * 80);
      this.anim(c, 'walk');
      return;
    }
  }

  /** Put the creature somewhere ahead of the player, out in the open, standing still and staring:
   *  the player gets to see it before it comes. */
  stalkCreature(player, dist) {
    const c = this.creature;
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    let best = null;
    for (let tries = 0; tries < 40; tries++) {
      const a = Math.atan2(fx, fz) + (this.r() - 0.5) * (tries < 24 ? 1.2 : 3.0);
      const dd = dist * (0.8 + this.r() * 0.4);
      const x = player.pos.x + Math.sin(a) * dd, z = player.pos.z + Math.cos(a) * dd;
      const y = this.w.terrain.height(x, z);
      if (y < 0.5 || Math.hypot(x, z) > 600) continue;
      best = [x, y, z];
      _v.set(x, y + 2, z);
      if (this.lineOfSight(_d.set(player.pos.x, player.pos.y + 1.6, player.pos.z).clone(), _v)) break;   // in plain view: take it
    }
    if (!best) return this.spawnCreature(player, dist);
    c.obj.position.set(...best);
    c.obj.rotation.y = Math.atan2(player.pos.x - best[0], player.pos.z - best[2]);
    c.obj.visible = true;
    c.state = 'stalk'; c.seenT = 0; c.stalkT = 0; c.speed = 0;
    this.anim(c, c.A.battle_idle ? 'battle_idle' : 'idle', 0);
    log.event('creature stalk', { d: +Math.hypot(player.pos.x - best[0], player.pos.z - best[2]).toFixed(1) });
  }

  /** Two glowing points on the creature's face; they grow with distance so they still read far off. */
  placeEyes(c, d, cam = this.cam) {
    if (!c.head) return;
    // in the head bone's frame: +Y runs out along the snout, -Z is up, X is across
    c.head.getWorldPosition(_h);
    c.head.getWorldQuaternion(_q);
    _ax.set(1, 0, 0).applyQuaternion(_q); _fw.set(0, 1, 0).applyQuaternion(_q); _up.set(0, 0, -1).applyQuaternion(_q);
    const sz = Math.min(1.1, 0.06 + d * 0.022) * (c.state === 'chase' ? 1.2 : 1);
    const sep = 0.075 + Math.min(0.2, d * 0.003);
    c.eyes.forEach((e, i) => {
      const side = (i ? 1 : -1) * sep;
      e.position.copy(_h).addScaledVector(_fw, 0.3).addScaledVector(_up, 0.1).addScaledVector(_ax, side);
      if (cam) e.position.addScaledVector(_v.subVectors(cam.position, e.position).normalize(), 0.18);   // out of the skull, toward the viewer
      e.scale.setScalar(sz);
      e.visible = true;
    });
  }

  anim(c, name, fade = 0.35) {
    const a = c.A[name];
    if (!a || c.cur === a) return;
    a.reset().fadeIn(fade).play();
    if (c.cur) c.cur.fadeOut(fade);
    c.cur = a;
  }

  /** Can the camera see this point (in view and not blocked)? */
  visible(cam, p, height = 1.4) {
    _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_pm);
    _v.set(p.x, p.y + height, p.z);
    if (!_frustum.containsPoint(_v)) {
      _v.y = p.y + 0.3;
      if (!_frustum.containsPoint(_v)) return false;
    }
    return this.lineOfSight(cam.position, _v);
  }

  lineOfSight(a, b) {
    _d.subVectors(b, a);
    const dist = _d.length();
    _d.normalize();
    const hit = this.w.collision.raycast(a, _d, dist);
    if (hit && hit.distance < dist - 0.4) return false;
    // terrain occlusion: sample along the line
    for (let k = 1; k < 8; k++) {
      const t = k / 8;
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
      if (this.w.terrain.height(x, z) > y + 0.2) return false;
    }
    return true;
  }

  update(dt, t, player, cam, env) {
    player.flashCut = false;
    // frozen (paused, reading a note, journal open): nothing moves and nothing can catch you
    if (!this.active || dt <= 0) return { fear: this.lastFear || 0, chasing: !!this.creature?.chasing };
    let fear = 0;
    const ppos = player.pos;
    const dark = env.night;
    // flashlight stutter: when an attendant is close and hunting, the light cuts out now and then
    let near = 1e9;
    for (const m of this.mannequins) if (m.mode === 'hunt' || (m.mode === 'statue' && this.day >= 4)) near = Math.min(near, m.obj.position.distanceTo(ppos));
    this.cutT = (this.cutT ?? 3) - dt;
    if (near < 16 && player.flashOn && dark > 0.5) {
      if (this.cutT < 0) { this.cutT = 1.6 + this.r() * 2.4; this.cutLen = 0.25 + this.r() * 0.3; this.audio.play('flicker', { vol: 0.5 }); }
    }
    if (this.cutLen > 0) { this.cutLen -= dt; player.flashCut = true; }
    const lightOn = player.flashOn && !player.flashCut && player.battery > 0;
    // ── mannequins ──
    for (const m of this.mannequins) {
      if (m.mode === 'off') continue;
      const p = m.obj.position;
      const dx = ppos.x - p.x, dz = ppos.z - p.z, d = Math.hypot(dx, dz);
      const seen = d < (lightOn ? 60 : dark > 0.6 ? (player.flashCut ? 3 : 18) : 120) && this.visible(cam, p);
      if (m.mode === 'statue') {
        // statues turn to face you while you're not looking; from day 4 they also step closer
        if (!seen) {
          m.obj.rotation.y = Math.atan2(dx, dz);
          if (this.day >= 4 && d < 18 && d > 0.5) {
            const step = Math.min(d - 0.6, 3.2 * dt);
            if (step > 0) {
              p.x += dx / d * step; p.z += dz / d * step;
              const g = this.w.terrain.height(p.x, p.z), s = this.w.collision.groundAt(p.x, p.z, p.y + 1.5, p.y - 3);
              p.y = Math.max(g, s ?? -1e9);
              m.movedUnseen += step;
              m.pose.time = (m.pose.time + dt * 2) % m.pose.getClip().duration; m.mixer.update(0);
            }
          }
        } else {
          if (m.movedUnseen > 1.5 && d < 20) this.audio.play('creak', { pos: { x: p.x, y: p.y + 1, z: p.z }, ref: 3, max: 40, vol: 0.8, rate: 0.7 + Math.random() * 0.3 });
          m.movedUnseen = 0;
        }
        if (this.day >= 4 && d < 1.3 && Math.abs(ppos.y - p.y) < 1.8) return { fear: 1, caught: 'attendant' };
        if (d < 30) fear = Math.max(fear, this.day >= 4 && d < 12 ? 0.5 : 0.15);
        continue;
      }
      if (m.mode === 'watcher') {
        if (seen && d < 22) { m.obj.visible = false; m.mode = 'off'; this.audio.play('static_burst', { vol: 0.5 }); env.glitch?.(0.6); }
        else if (!seen) m.obj.rotation.y = Math.atan2(dx, dz);
        continue;
      }
      // hunt
      if (seen) {
        if (m.movedUnseen > 1.5 && d < 25) { this.audio.play('creak', { pos: { x: p.x, y: p.y + 1, z: p.z }, ref: 3, max: 40, vol: 0.9, rate: 0.7 + Math.random() * 0.3 }); }
        m.movedUnseen = 0;
        fear = Math.max(fear, d < 10 ? 0.75 : d < 25 ? 0.45 : 0.2);
      } else {
        // move toward the player, fast, along the ground
        const sp = (this.day >= 5 ? 8.5 : this.day >= 4 ? 7.5 : 6.5) * (d > 50 ? 2.5 : 1);
        const step = Math.min(d - 0.6, sp * dt);
        if (step > 0) {
          let nx = p.x + dx / d * step, nz = p.z + dz / d * step;
          // can't go through walls
          _v.set(p.x, p.y + 1, p.z); _d.set(dx / d, 0, dz / d);
          const hit = this.w.collision.raycast(_v, _d, 1.2);
          if (hit) { nx = p.x - dz / d * step; nz = p.z + dx / d * step; }
          p.x = nx; p.z = nz;
          const g = this.w.terrain.height(p.x, p.z);
          const s = this.w.collision.groundAt(p.x, p.z, p.y + 1.5, p.y - 3);
          p.y = Math.max(g, s ?? -1e9);
          m.movedUnseen += step;
          m.obj.rotation.y = Math.atan2(dx, dz);
          // change pose while unseen: a different frozen frame each time you look back
          m.pose.time = (m.pose.time + dt * 3) % m.pose.getClip().duration;
          m.mixer.update(0);
        }
        if (d > 140) this.respawnMannequin(m, player, 60);
      }
      if (d < 1.4 && Math.abs(ppos.y - p.y) < 1.8) return { fear: 1, caught: 'attendant' };
      if (d < 45) fear = Math.max(fear, 0.1);
    }

    // ── creature ──
    const c = this.creature;
    if (c && c.state !== 'off') {
      const p = c.obj.position;
      const dx = ppos.x - p.x, dz = ppos.z - p.z, d = Math.hypot(dx, dz);
      const elevated = player.onStructure && ppos.y > this.w.terrain.height(ppos.x, ppos.z) + 3;
      const eye = _v.set(p.x, p.y + 2.0, p.z);
      const canSee = d < 60 && this.lineOfSight(eye, new THREE.Vector3(ppos.x, ppos.y + 1.2, ppos.z)) && (dark < 0.9 || lightOn || player.sprinting || d < 30);
      if (c.state === 'stalk') {
        // standing far off, staring. Once you've had a good look (or come close), it comes for you.
        const spotted = this.visible(cam, p, 1.8);
        if (spotted) c.seenT += dt;
        c.stalkT += dt;
        const want = Math.atan2(dx, dz);
        let dr = want - c.obj.rotation.y; dr = Math.atan2(Math.sin(dr), Math.cos(dr));
        c.obj.rotation.y += dr * Math.min(1, dt * 2);
        if (c.seenT > 1.4 || d < 28 || player.noise * 70 > d) {
          if (elevated) { c.state = 'wander'; c.target.set(ppos.x, 0, ppos.z); }
          else c.stalkT = -1;   // charge (below)
        } else if (c.stalkT > 30) { c.state = 'wander'; c.target.set(ppos.x + (this.r() - 0.5) * 30, 0, ppos.z + (this.r() - 0.5) * 30); }
      }
      // hearing
      if (player.noise * 70 > d && c.state !== 'chase' && c.state !== 'stalk') { c.state = 'investigate'; c.target.set(ppos.x, 0, ppos.z); c.heardT = 8; }
      if ((canSee && !elevated && c.state !== 'stalk') || (c.state === 'stalk' && c.stalkT < 0)) {
        if (c.state !== 'chase') {
          c.state = 'chase'; c.roarT = 1.6;
          this.anim(c, 'roar', 0.2);
          this.audio.play('roar', { pos: { x: p.x, y: p.y + 2, z: p.z }, ref: 8, max: 160, vol: 1 });
          env.glitch?.(0.5);
          log.event('creature chase', { d: +d.toFixed(1) });
        }
        c.lostT = 0; c.target.set(ppos.x, 0, ppos.z);
      } else if (c.state === 'chase') {
        c.lostT += dt;
        if (elevated) c.target.set(ppos.x + Math.cos(t) * 6, 0, ppos.z + Math.sin(t) * 6); // circles below
        if (c.lostT > 7) { c.state = 'investigate'; c.heardT = 8; }
      }
      // it loses interest only briefly: after a while out of sight it shows itself again
      if (c.state === 'wander') {
        c.stalkT += dt;
        if (c.stalkT > 50 && !elevated && !this.visible(cam, p, 1.8)) { this.stalkCreature(player, 50 + this.r() * 15); }
      } else if (c.state !== 'stalk') c.stalkT = 0;
      let speed = 0, anim = 'idle';
      if (c.roarT > 0) { c.roarT -= dt; speed = 0; anim = 'roar'; }
      else if (c.state === 'stalk') { speed = 0; anim = c.A.battle_idle ? 'battle_idle' : 'idle'; }
      else if (c.state === 'chase') { speed = this.day >= 5 ? 7.2 : 6.6; anim = 'run'; }
      else if (c.state === 'investigate') {
        speed = 4.2; anim = 'run';
        c.heardT -= dt;
        if (Math.hypot(c.target.x - p.x, c.target.z - p.z) < 3 || c.heardT < 0) { c.state = 'wander'; c.target.set(ppos.x + (this.r() - 0.5) * 70, 0, ppos.z + (this.r() - 0.5) * 70); }
      } else {
        speed = 2.6; anim = 'walk';
        if (Math.hypot(c.target.x - p.x, c.target.z - p.z) < 4) c.target.set(ppos.x + (this.r() - 0.5) * 40, 0, ppos.z + (this.r() - 0.5) * 40);
        if (d > 150) this.spawnCreature(player, 90);
      }
      if (speed > 0) {
        const tx = c.target.x - p.x, tz = c.target.z - p.z, tl = Math.hypot(tx, tz) || 1;
        let vx = tx / tl, vz = tz / tl;
        _v.set(p.x, p.y + 1.2, p.z); _d.set(vx, 0, vz);
        const hit = this.w.collision.raycast(_v, _d, 2.5);
        if (hit) { const s = Math.sin(t * 0.3) > 0 ? 1 : -1; const ox = vx; vx = -vz * s; vz = ox * s; }
        c.speed += (speed - c.speed) * Math.min(1, dt * 3);
        p.x += vx * c.speed * dt; p.z += vz * c.speed * dt;
        p.y = this.w.terrain.height(p.x, p.z);
        const want = Math.atan2(vx, vz);
        let dr = want - c.obj.rotation.y; dr = Math.atan2(Math.sin(dr), Math.cos(dr));
        c.obj.rotation.y += dr * Math.min(1, dt * 6);
      }
      this.anim(c, anim);
      if (c.cur) c.cur.timeScale = anim === 'run' ? 0.9 + c.speed / 10 : 1;
      if (d < 160) c.mixer.update(dt);
      this.placeEyes(c, d, cam);
      // sound: low growls nearby, distant roars now and then
      c.growlT -= dt;
      if (c.growlT < 0) {
        c.growlT = 6 + this.r() * 10;
        if (d < 50) this.audio.play('growl', { pos: { x: p.x, y: p.y + 1.8, z: p.z }, ref: 4, max: 70, vol: 0.9, rate: 0.85 + this.r() * 0.2 });
        else this.audio.play('roar_far', { pos: { x: p.x, y: p.y + 10, z: p.z }, ref: 40, max: 600, vol: 0.5, rate: 0.8 });
      }
      if (this.creEmitter) { this.audio.moveEmitter(this.creEmitter, p.x, p.y + 1.5, p.z); this.creEmitter.vol = 0.35; }
      fear = Math.max(fear, c.state === 'chase' ? (d < 15 ? 1 : 0.8) : d < 40 ? 0.45 : d < 80 ? 0.2 : 0);
      c.chasing = c.state === 'chase';
      if (d < 1.7 && !elevated && c.roarT <= 0) return { fear: 1, caught: 'creature' };
    } else {
      if (this.creEmitter) this.creEmitter.vol = 0;
      if (c) c.eyes.forEach((e) => { e.visible = false; });
    }
    this.lastFear = fear;
    return { fear, chasing: !!(c && c.chasing) };
  }

  /** Daytime calm, or after being caught: move threats away. */
  scatter(player) {
    for (const m of this.mannequins) if (m.mode === 'hunt') this.respawnMannequin(m, player, 90);
    if (this.creature && this.creature.state !== 'off') this.spawnCreature(player, 150);
  }
}
