// Builds the island and runs its environment: sun/moon (cascaded shadows), sky + image-based
// light, fog, wind, ambience emitters and every world system's per-frame update.
import * as THREE from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { Terrain } from './terrain.js';
import { Collision } from './collision.js';
import { buildOcean, buildCreek } from './water.js';
import { buildGrass } from './grass.js';
import { buildPalette, M } from './palette.js';
import { buildStructures, getPads, SKY, DOME, SPIRE, LODGE } from './structures.js';
import { loadFloraKinds, Flora, floraStageFix } from './flora.js';
import { buildProps, updateProps, drawSign } from './props.js';
import { FX } from './fx.js';
import { Interiors } from './interiors.js';
import { Builder } from './builder.js';
import { Fountain } from './fountain.js';
import { Bubbles } from './bubbles.js';
import { Fauna } from './fauna.js';
import { Sky } from '../render/sky.js';
import { attachCSM, shared, registerTree } from '../render/materials.js';
import { PLACES, WORLD, DAYS, FALLS_STREAM } from './map.js';
import { log } from '../core/log.js';
import { clamp, smooth, lerp } from '../core/noise.js';

export class World {
  constructor(renderer, scene, camera, quality) {
    this.renderer = renderer; this.scene = scene; this.camera = camera; this.q = quality;
    this.M = M;
  }

  async build(progress) {
    const step = async (label, frac, fn) => { progress(frac, label); await new Promise((r) => setTimeout(r, 0)); const t0 = performance.now(); const r = await fn(); log.info('boot', `${label} ${Math.round(performance.now() - t0)} ms`); return r; };
    const scene = this.scene;
    this.collision = new Collision();
    this.sky = new Sky();
    scene.add(this.sky.mesh);

    this.terrain = await step('Shaping the island', 0.08, () => new Terrain(getPads()));
    await step('Painting the ground', 0.14, async () => { this.terrain.makeTextures(); await this.terrain.loadLayers(1024); this.terrain.buildMaterial(); scene.add(this.terrain.buildMesh()); });
    await step('Filling the sea', 0.24, () => { this.ocean = buildOcean(this.terrain); scene.add(this.ocean); this.creek = buildCreek(this.terrain); scene.add(this.creek);
      this.fallsStream = buildCreek(this.terrain, FALLS_STREAM, { width: 2.6, lift: 0.55, name: 'fallsStream' }); scene.add(this.fallsStream); });
    await step('Polishing the glass', 0.3, () => buildPalette());
    this.structs = await step('Raising Halcyon', 0.38, () => buildStructures({ scene, collision: this.collision, terrain: this.terrain }));
    this.props = await step('Placing the furniture', 0.48, () => buildProps({ scene, terrain: this.terrain, collision: this.collision }, this.structs));
    this.structs.lamps.push(...this.props.lamps);
    this.structs.streetLED = this.props.streetLED;
    const kinds = await step('Growing the gardens', 0.58, () => loadFloraKinds());
    await step('Planting', 0.7, () => {
      const ex = [
        { x: PLACES.plaza.x, z: PLACES.plaza.z, r: 46 }, { x: LODGE.x, z: LODGE.z, r: 16 },
        ...SKY.towers.map((t) => ({ x: t.x, z: t.z, r: t.r + 6 })), { x: SKY.towers[3].x, z: SKY.towers[3].z, r: 22 }, { x: SKY.hub.x, z: SKY.hub.z, r: 9 },
        { x: DOME.x, z: DOME.z, r: DOME.R + 3 }, { x: SPIRE.x, z: SPIRE.z, r: 22 }, { x: PLACES.amphi.x, z: PLACES.amphi.z, r: 34 },
        { x: 158, z: 214, r: 6 }, { x: 70, z: -40, r: 18 },
        ...this.props.turbines.map((t) => ({ x: t.x, z: t.z, r: 5 })),
        ...DAYS.flatMap((D) => D.orbs.map(([x, z]) => ({ x, z, r: 3 }))),   // orbs stay in the open
        ...(this.structs.pier?.pts || []).map(([x, , z]) => ({ x, z, r: 3.4 })),   // nothing grows on the pier (a palm stood in the middle of it)
      ];
      if (this.structs.cliff) ex.push({ x: this.structs.cliff.ex - 9, z: this.structs.cliff.zc - 16, r: 10 });
      this.flora = floraStageFix(new Flora(kinds, this.terrain, ex));
      this.flora.populate(this.structs);
      this.flora.addDeadTwins();
    });
    await step('Furnishing the rooms', 0.74, async () => {
      const B2 = new Builder(this.collision);
      this.interiors = new Interiors({ scene, collision: this.collision, terrain: this.terrain, structs: this.structs, B: B2, flora: this.flora, terrainGrassMat: M.grassRug });
      await this.interiors.build();
      B2.build(scene);
    });
    await step('Planting', 0.76, () => {
      scene.add(this.flora.build(this.q));
      for (const c of this.flora.colliders) if (c.r > 0.2) this.collision.addCylinder(c.x, c.y, c.z, c.r, c.h, 8);
    });
    await step('Waking the wildlife', 0.8, async () => { this.fauna = new Fauna(); scene.add(await this.fauna.build(this.terrain, this.structs)); });
    await step('Turning on the water', 0.86, () => {
      this.fx = new FX(scene, this.terrain, this.structs, this.q);
      this.fountains = (this.structs.fountains || []).map((f) => new Fountain(scene, this.terrain, f));
      this.bubbles = new Bubbles(scene, this.terrain, this.q);
    });
    await step('Growing grass', 0.9, () => { this.grass = buildGrass(this.terrain, this.q); for (const g of this.grass) scene.add(g.mesh); });
    await step('Solidifying', 0.93, () => this.collision.build());
    log.info('boot', 'collision triangles ' + this.collision.triangles);
    this.mannequinSpots = this.makeMannequinSpots();
    this.setupLights();
    registerTree(scene);
    return this;
  }

  makeMannequinSpots() {
    const spots = [];
    const add = (x, z, ry) => { const y = this.terrain.height(x, z); const s = this.collision.groundAt(x, z, y + 40, y - 1); spots.push({ x, z, y: s !== null && s < y + 30 ? Math.max(s, y) : y, ry }); };
    [[12, -60], [40, 30], [-30, -30], [160, 30], [230, -130], [300, 80], [180, 240], [-120, 0], [-250, -40], [-320, 60], [-20, 160], [-280, -200], [90, 120], [250, -200], [-200, 280], [-20, 260]].forEach(([x, z]) => add(x, z));
    return spots;
  }

  setupLights() {
    const q = this.q;
    this.csm = new CSM({
      maxFar: q.shadowFar, cascades: q.cascades, shadowMapSize: q.shadowMap, lightDirection: new THREE.Vector3(-0.5, -1, -0.3).normalize(),
      camera: this.camera, parent: this.scene, lightIntensity: 3, mode: 'practical', shadowBias: -0.0002, lightMargin: 120, lightFar: 2000,
    });
    this.csm.fade = true;
    for (const l of this.csm.lights) { l.shadow.normalBias = 0.04; l.castShadow = true; }
    attachCSM(this.csm);
    this.hemi = new THREE.HemisphereLight(0xcfeaff, 0x5a6a40, 0.0);
    this.scene.add(this.hemi);
    this.scene.fog = new THREE.FogExp2(0xbfe3ff, 0.0012);
  }

  structureSurface(x, y, z) {
    // decks, bridges and the pier are wood; everything else built is stone/tile
    const pier = this.structs.pier;
    if (pier && Math.abs(y - pier.deckY) < 0.6 && x > 180 && z > 240) return 'wood';
    if (Math.hypot(x - LODGE.x, z - (LODGE.z + 6)) < 9 && Math.abs(y - LODGE.y) < 1) return 'wood';
    if (Math.abs(x + 318) < 30 && y > 1) return 'wood';
    if (y > this.terrain.height(x, z) + 3) return 'metal';
    return 'concrete';
  }

  /** Environment for a clock hour (0..27) and the day's settings. */
  applyTime(hour, set, dt, t, env) {
    t = t || 0;   // the first call during boot comes before the game clock exists (wind went NaN)
    const h = hour % 24;
    // sun path: rises ~6:00 in the east, sets ~19:30 in the west
    const dayT = (h - 6) / 13.5;
    const elev = Math.sin(clamp(dayT, -0.25, 1.25) * Math.PI) * 0.92;
    const az = lerp(-1.1, 1.1, clamp(dayT, 0, 1)) + Math.PI * 0.05;
    const sun = new THREE.Vector3(Math.sin(az) * Math.cos(Math.asin(elev)), elev, -Math.cos(az) * Math.cos(Math.asin(elev)) * 0.6 - 0.3).normalize();
    const moon = new THREE.Vector3(-0.35, 0.62, 0.55).normalize();
    const night = smooth(0.05, -0.18, sun.y);         // 0 day .. 1 night
    const golden = smooth(0.4, 0.02, sun.y) * (1 - night);
    const storm = set.storm * (env.stormBoost ?? 1);
    // sky
    const su = this.sky.uniforms;
    su.uSun.value.copy(sun); su.uMoon.value.copy(moon);
    su.uTime.value = t; su.uNight.value = night; su.uDecay.value = set.decay; su.uCover.value = set.cover; su.uStorm.value = storm;
    su.uTint.value.setRGB(1, 1 - set.decay * 0.15, 1 - set.decay * 0.25);
    // key light: the sun by day, the moon by night (one CSM light rig)
    const useMoon = night > 0.5;
    const dir = (useMoon ? moon : sun).clone().negate();
    this.csm.lightDirection.copy(dir);
    const sunCol = new THREE.Color().setRGB(1, 0.955, 0.86).lerp(new THREE.Color(1, 0.62, 0.35), golden);
    const sunInt = smooth(-0.02, 0.15, sun.y) * 3.3 * (1 - storm * 0.75) * (1 - set.cover * 0.35);
    const moonCol = new THREE.Color(0.55, 0.65, 1.0);
    const moonInt = night * 0.5 * (1 - storm * 0.7) * (1 - set.decay * 0.5);
    for (const l of this.csm.lights) {
      l.color.copy(useMoon ? moonCol : sunCol);
      l.intensity = useMoon ? moonInt : sunInt;
    }
    this.sunColor = sunCol; this.sunDir = sun;
    // image-based light from the sky
    this.scene.environmentIntensity = lerp(0.55, 0.22, night) * (1 - storm * 0.35);
    this.sky.updateEnv(this.renderer, this.scene, false, t);
    // daylight fill: soft sky from above and a warm green bounce from the lawns (no blue-grey shadows)
    const dayK = 1 - night;
    this.hemi.color.setRGB(lerp(0.35, 0.97, dayK), lerp(0.45, 0.98, dayK), lerp(0.75, 1.0, dayK));
    this.hemi.groundColor.setRGB(lerp(0.1, 0.62, dayK), lerp(0.1, 0.66, dayK), lerp(0.12, 0.34, dayK));
    this.hemi.intensity = night * 0.32 + dayK * 1.05 * (1 - set.decay * 0.6);
    // fog: aerial perspective by day, thick dark haze late
    const fogDay = new THREE.Color(0.58, 0.84, 1.0).lerp(new THREE.Color(1.0, 0.72, 0.5), golden * 0.6);
    const fogNight = new THREE.Color(0.02, 0.03, 0.05);
    const fc = fogDay.lerp(fogNight, night);
    const grey = (fc.r + fc.g + fc.b) / 3;
    fc.lerp(new THREE.Color(grey, grey * 1.02, grey * 0.98), set.decay * 0.7);
    // under storm clouds the haze is as dark as the sky behind it (it stayed day-bright: the whole
    // distance turned white against a charcoal sky)
    fc.multiplyScalar(1 - storm * 0.58 - set.cover * 0.1);
    this.scene.fog.color.copy(fc);
    this.scene.fog.density = (0.00035 + set.decay * 0.0022 + night * 0.004 * (0.3 + set.decay)) * set.fog * (1 + storm * 0.6);
    // wind
    shared.uWindStrength.value = set.wind * (1 + storm * 0.8);
    shared.uWind.value.set(Math.cos(t * 0.03) * 1.0, Math.sin(t * 0.021) * 0.6 + 0.3);
    shared.uNight.value = night;
    shared.uDecay.value = set.decay;
    this.sunLight = sunInt / 3.3;   // 0..1: how much direct sun there is (grass translucency uses it)
    return { sun, night, golden, storm, sunInt };
  }

  update(dt, t, env) {
    const cam = this.camera.position;
    this.terrain.update(cam, this.q.lod);
    this.ocean.position.set(Math.round(cam.x / 8) * 8, WORLD.sea, Math.round(cam.z / 8) * 8);   // the wave grid stays dense under the player
    this.flora.update(cam, this.camera);
    const sc = this._sc || (this._sc = new THREE.Color());
    sc.copy(this.sunColor || sc.set(1, 1, 1)).multiplyScalar(this.sunLight ?? 1);   // no sun, no glow through the blades at night
    for (const g of this.grass) g.update(cam, this.sunDir || new THREE.Vector3(0, 1, 0), sc, this.camera);
    updateProps(this.props, dt, t, env.decay, env.day, cam);
    this.fx.update(dt, t, { ...env, cam });
    for (const f of this.fountains) f.update(dt, env.decay < 0.95 && Math.hypot(cam.x - f.f.x, cam.z - f.f.z) < 400);
    this.bubbles.update(dt, t, { ...env, cam, camera: this.camera, sunDir: this.sunDir, onGrass: true });
    this.fauna.update(dt, t, { ...env, cam, terrain: this.terrain });
    this.interiors?.update(t, cam);
    this.csm.update();
  }

  setDay(day, set) {
    this.flora.applyStage(day >= 5 ? 2 : day >= 4 ? 1 : 0);
    for (const s of this.props.signs) drawSign(s, day);
  }
}

export { WORLD };
