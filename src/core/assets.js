// Asset loading: PBR texture sets (ambientCG), Sketchfab GLBs, and helpers that turn a model
// pack into normalised "variants" (one object each, base at the origin, baked geometry) that
// can be instanced.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { log } from './log.js';

const texLoader = new THREE.TextureLoader();
const gltfLoader = new GLTFLoader();
let anisotropy = 8;
export function setAnisotropy(a) { anisotropy = a; }

const progress = { done: 0, total: 0, onChange: null };
export const loadProgress = progress;
function track(p) {
  progress.total++;
  progress.onChange?.(progress);
  return p.finally(() => { progress.done++; progress.onChange?.(progress); });
}

export function loadTexture(url, { srgb = false, repeat = true } = {}) {
  return track(new Promise((res, rej) => texLoader.load(url, (t) => {
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
    res(t);
  }, undefined, (e) => { log.error('asset', 'texture failed: ' + url); rej(e); })));
}

/** ambientCG set built by scripts/assets/build_textures.py: colour, normal, AO/rough/metal. */
export async function loadPBR(name) {
  const [map, normalMap, arm] = await Promise.all([
    loadTexture(`textures/${name}_c.jpg`, { srgb: true }),
    loadTexture(`textures/${name}_n.jpg`),
    loadTexture(`textures/${name}_arm.jpg`),
  ]);
  return { map, normalMap, arm };
}

/** Raw image (for building array textures). */
export function loadImage(url) {
  return track(new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; }));
}

const gltfCache = new Map();
export function loadGLB(name) {
  if (!gltfCache.has(name)) {
    gltfCache.set(name, track(new Promise((res, rej) => gltfLoader.load(`models/${name}.glb`, res, undefined, (e) => {
      log.error('asset', 'model failed: ' + name, { err: String(e) });
      rej(e);
    }))));
  }
  return gltfCache.get(name);
}

/**
 * Split a loaded model into variants. `pick(node)` decides which nodes are objects (default: the
 * children of the deepest single-child chain). Each variant becomes { parts: [{geometry, material}],
 * height, radius, name } with geometry baked into the variant's local space, its base centred at 0.
 */
export function extractVariants(gltf, { pick, exclude = [], minSize = 0.001, whole = false } = {}) {
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  let objects;
  if (whole) objects = [root];
  else if (pick) {
    objects = [];
    root.traverse((n) => { if (pick(n)) objects.push(n); });
  } else {
    let node = root;
    while (node.children.length === 1 && !node.isMesh) node = node.children[0];
    objects = node.isMesh || !node.children.length ? [node] : node.children;
  }
  const variants = [];
  for (const obj of objects) {
    if (exclude.some((e) => (obj.name || '').includes(e))) continue;
    const parts = [];
    const box = new THREE.Box3();
    obj.updateMatrixWorld(true);
    obj.traverse((m) => {
      if (!m.isMesh || exclude.some((e) => (m.name || '').includes(e))) return;
      const g = m.geometry.clone();
      g.applyMatrix4(m.matrixWorld);
      g.computeBoundingBox();
      const s = new THREE.Vector3(); g.boundingBox.getSize(s);
      if (Math.max(s.x, s.y, s.z) < minSize) return;
      box.union(g.boundingBox);
      parts.push({ geometry: g, material: m.material });
    });
    if (!parts.length) continue;
    const c = new THREE.Vector3(); box.getCenter(c);
    const size = new THREE.Vector3(); box.getSize(size);
    for (const p of parts) { p.geometry.translate(-c.x, -box.min.y, -c.z); p.geometry.computeBoundingSphere(); }
    variants.push({ name: obj.name, parts, height: size.y, radius: Math.max(size.x, size.z) / 2, size });
  }
  return variants;
}

/** Uniformly scale a variant's geometry so it is `h` tall (returns the same variant). */
export function scaleVariant(v, h) {
  const s = h / v.height;
  for (const p of v.parts) { p.geometry.scale(s, s, s); p.geometry.computeBoundingSphere(); p.geometry.computeBoundingBox(); }
  v.height = h; v.radius *= s; v.size.multiplyScalar(s);
  return v;
}

/** A Group holding a variant's meshes (for one-off placement). */
export function variantMesh(v, { cast = true, receive = true } = {}) {
  const g = new THREE.Group();
  for (const p of v.parts) {
    const m = new THREE.Mesh(p.geometry, p.material);
    m.castShadow = cast; m.receiveShadow = receive;
    g.add(m);
  }
  return g;
}

/** Normalise a whole glTF scene: centre its base on the origin and scale it to `height`. */
export function normalizeScene(scene, height) {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const size = new THREE.Vector3(); box.getSize(size);
  const s = height / size.y;
  const wrap = new THREE.Group();
  const c = new THREE.Vector3(); box.getCenter(c);
  scene.position.set(-c.x, -box.min.y, -c.z);
  wrap.add(scene);
  wrap.scale.setScalar(s);
  const outer = new THREE.Group();
  outer.add(wrap);
  return outer;
}
