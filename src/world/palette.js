// Architectural materials. Frutiger Aero: glossy whites, sky blues and aqua greens with a
// clear-coat sheen, lots of glass, brushed chrome, pale marble and tiles, warm wood decks.
// Textures are the ambientCG sets (scripts/assets/build_textures.py).
import * as THREE from 'three';
import { loadPBR } from '../core/assets.js';
import { register, addHook } from '../render/materials.js';

export const M = {};

/** Box-projected UVs in metres (call on geometry that is already at its real size). */
export function worldUV(geo, scale = 1) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  if (!n) geo.computeVertexNormals();
  const nn = geo.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(nn.getX(i)), ay = Math.abs(nn.getY(i)), az = Math.abs(nn.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else if (ax >= az) { u = p.getZ(i); v = p.getY(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u / scale; uv[i * 2 + 1] = v / scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

function pbr(set, o = {}) {
  const mat = new (o.physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial)({
    map: set.map, normalMap: set.normalMap, roughnessMap: set.arm, metalnessMap: set.arm, aoMap: set.arm,
    color: o.color ?? 0xffffff, roughness: o.roughness ?? 1, metalness: o.metalness ?? 0,
    normalScale: new THREE.Vector2(o.normal ?? 1, o.normal ?? 1),
  });
  if (o.physical) { mat.clearcoat = o.clearcoat ?? 1; mat.clearcoatRoughness = o.clearcoatRoughness ?? 0.06; }
  if (o.envMapIntensity) mat.envMapIntensity = o.envMapIntensity;
  mat.aoMapIntensity = o.ao ?? 1;
  mat.name = o.name || '';
  return register(mat);
}

export async function buildPalette() {
  const [plastic, metal, marble, tiles, pool, concrete, wood, paving, leather, rug, carpet, sand, grass] = await Promise.all(
    ['plastic', 'metal', 'marble', 'tiles', 'pooltile', 'concrete', 'wood', 'paving', 'leather', 'rug', 'carpet', 'sand', 'grass'].map(loadPBR));
  // the plastic set is a fine white grain: reuse its normal/roughness under coloured glossy shells
  const glossy = (color, name) => pbr(plastic, { physical: true, color, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.05, normal: 0.25, name });
  M.white = glossy(0xf1f5f7, 'white');
  M.white.envMapIntensity = 0.5;
  M.pearl = glossy(0xe8f1f6, 'pearl');
  M.aqua = glossy(0x22c3c9, 'aqua');
  M.sky = glossy(0x3aa2f2, 'sky');
  M.lime = glossy(0x86d64a, 'lime');
  M.navy = glossy(0x1b4f86, 'navy');
  M.chrome = pbr(metal, { color: 0xdde6ee, roughness: 0.55, metalness: 1, name: 'chrome', envMapIntensity: 1.2 });
  M.steel = pbr(metal, { color: 0xb8c4cf, roughness: 1, metalness: 1, name: 'steel' });
  M.marble = pbr(marble, { roughness: 0.78, name: 'marble', envMapIntensity: 0.25, color: 0xe6e1d8 });
  M.tiles = pbr(tiles, { roughness: 0.9, name: 'tiles', color: 0xeef3f6 });
  M.pool = pbr(pool, { roughness: 0.8, color: 0xbfe8ff, name: 'pooltile' });
  M.concrete = pbr(concrete, { roughness: 1, name: 'concrete' });
  M.wood = pbr(wood, { roughness: 1, name: 'wood', color: 0xf2ece4 });
  // the wood set is a saturated red-brown: drain most of its colour toward a weathered teak/grey
  addHook(M.wood, 'woodDesat', (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      { float wl = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = min(mix(vec3(wl), diffuseColor.rgb, 0.32) * vec3(1.75, 1.62, 1.42), vec3(1.0)); }`);
  });
  M.paving = pbr(paving, { roughness: 1, name: 'paving' });

  M.glass = register(new THREE.MeshPhysicalMaterial({
    color: 0xc4ecff, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.2, envMapIntensity: 1.8,
    side: THREE.DoubleSide, depthWrite: false, clearcoat: 1, clearcoatRoughness: 0.02, name: 'glass',
  }));
  M.glassTint = register(new THREE.MeshPhysicalMaterial({
    color: 0x6fd0e6, metalness: 0.1, roughness: 0.05, transparent: true, opacity: 0.42, envMapIntensity: 2.0,
    side: THREE.DoubleSide, depthWrite: false, name: 'glassTint',
  }));
  M.mirror = register(new THREE.MeshStandardMaterial({ color: 0x9fd8f0, metalness: 1, roughness: 0.06, envMapIntensity: 1.5, name: 'mirror' }));
  M.emissiveWarm = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffd9a0, emissiveIntensity: 0, name: 'lampWarm' });
  M.emissiveCool = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x9fe8ff, emissiveIntensity: 0, name: 'lampCool' });
  register(M.emissiveWarm); register(M.emissiveCool);
  // walkways: satin white, so decks don't mirror the sky blue
  M.deck = pbr(plastic, { color: 0xf3f5f6, roughness: 0.75, normal: 0.3, name: 'deck' });
  M.deck.envMapIntensity = 0.45;
  // interiors
  M.leather = pbr(leather, { physical: true, color: 0xffffff, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.4, normal: 0.6, name: 'leather' });
  M.leather.map = null; M.leather.color.setHex(0xf3f2ee); // grain from the normal map, colour a clean off-white
  M.leather.userData.uvScale = 0.8;
  M.floorGloss = register(new THREE.MeshPhysicalMaterial({ color: 0xf8f7f3, roughness: 0.18, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.32, name: 'floorGloss' }));
  // ceilings glow softly: a stand-in for light bounced off white floors and walls
  M.ceilingPanel = register(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe8eef0, emissiveIntensity: 0.55, roughness: 0.9, name: 'ceilingPanel' }));
  M.rug = pbr(rug, { roughness: 1, name: 'rug', color: 0xb8c8ff });
  M.rug.userData.uvScale = 1.2;
  M.carpet = pbr(carpet, { roughness: 1, name: 'carpet' });
  M.grassRug = pbr(grass, { roughness: 1, name: 'grassRug', color: 0xd8ff9a });
  M.grassRug.userData.uvScale = 0.8;
  M.sand = pbr(sand, { roughness: 1, name: 'sand', color: 0xfff6e0 });
  M.sand.userData.uvScale = 1;
  const glassOf = (color, opacity, name) => register(new THREE.MeshPhysicalMaterial({ color, metalness: 0, roughness: 0.04, transparent: true, opacity, envMapIntensity: 2.2, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide, depthWrite: false, name }));
  M.greenGlass = glassOf(0x3fd65a, 0.62, 'greenGlass');
  M.aquaGlass = glassOf(0x55e8e0, 0.5, 'aquaGlass');
  M.blueGlass = glassOf(0x2f8cff, 0.55, 'blueGlass');
  M.cushion = glossy(0x7fd64a, 'cushion');
  M.cushion.roughness = 0.5;
  M.opal = register(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4e6, emissiveIntensity: 1.1, roughness: 0.3, name: 'opal' }));
  M.lightStrip = register(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf2fbff, emissiveIntensity: 3.2, roughness: 0.4, name: 'lightStrip' }));
  M.lightAqua = register(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x48d8ff, emissiveIntensity: 2.6, name: 'lightAqua' }));
  M.lightGreen = register(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x5cff8a, emissiveIntensity: 2.2, name: 'lightGreen' }));
  M.fabric = register(new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.95, name: 'fabric' }));
  M.screen = register(new THREE.MeshStandardMaterial({ color: 0x0b1820, roughness: 0.2, emissive: 0x2ad3ff, emissiveIntensity: 0.6, name: 'screen' }));
  return M;
}
