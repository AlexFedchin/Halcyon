// Turns the downloaded Sketchfab glTF archives (scripts/assets/.cache/models/<name>/) into
// compact game-ready GLBs in app/models/<name>.glb: duplicate data merged, unused data
// pruned, textures resized to the size models.json asks for and re-encoded as WebP.
// Also writes app/models/index.json (bounds, nodes, animations) and CREDITS-models.md.
//
//   node scripts/assets/optimize_models.mjs [name ...]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, textureCompress, getBounds, weld, metalRough } from '@gltf-transform/functions';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const CACHE = path.join(HERE, '.cache', 'models');
const OUT = path.join(ROOT, 'app', 'models');
const manifest = JSON.parse(fs.readFileSync(path.join(HERE, 'models.json'), 'utf8'));
delete manifest._note;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
fs.mkdirSync(OUT, { recursive: true });
const indexPath = path.join(OUT, 'index.json');
const index = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')) : {};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(manifest);
for (const name of names) {
  const dir = path.join(CACHE, name);
  const src = ['scene.gltf', 'scene.glb'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
  if (!src) { console.log('missing', name); continue; }
  const doc = await io.read(src);
  const size = manifest[name].texSize || 1024;
  await doc.transform(
    metalRough(),
    dedup(),
    weld(),
    prune({ keepAttributes: false }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality: 88 }),
  );
  const root = doc.getRoot();
  const scene = root.getDefaultScene() || root.listScenes()[0];
  const b = getBounds(scene);
  const info = {
    bounds: { min: b.min.map((v) => +v.toFixed(3)), max: b.max.map((v) => +v.toFixed(3)) },
    meshes: root.listMeshes().length,
    materials: root.listMaterials().map((m) => m.getName()),
    animations: root.listAnimations().map((a) => a.getName()),
    skins: root.listSkins().length,
    topNodes: scene.listChildren().flatMap((n) => [n.getName(), ...n.listChildren().map((c) => '  ' + c.getName())]).slice(0, 40),
  };
  const out = path.join(OUT, name + '.glb');
  await io.write(out, doc);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'source.json'), 'utf8'));
  index[name] = { ...info, credit: meta };
  console.log(`${name}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB, bounds ${JSON.stringify(info.bounds)}, anims ${info.animations.length}`);
}
fs.writeFileSync(indexPath, JSON.stringify(index, null, 1));

// credits
const lines = ['# 3D model credits', '', 'All models from Sketchfab, used under Creative Commons Attribution 4.0 (CC BY 4.0) unless noted.', ''];
for (const [k, v] of Object.entries(index)) {
  const c = v.credit;
  lines.push(`- **${c.title}** by [${c.author}](${c.authorUrl || 'https://sketchfab.com/' + c.author}) - ${c.url} - ${c.license} (used as \`${k}\`)`);
}
fs.writeFileSync(path.join(ROOT, 'CREDITS-models.md'), lines.join('\n') + '\n');
