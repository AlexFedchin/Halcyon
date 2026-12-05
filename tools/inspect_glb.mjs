// Lists a GLB's mesh nodes with world-space bounds (for working out how to place a model).
//   node tools/inspect_glb.mjs app/models/trees.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
const scene = doc.getRoot().getDefaultScene();
const depth = (n, d = 0) => { const p = n.getParentNode(); return p ? depth(p, d + 1) : d; };
scene.traverse((n) => {
  const m = n.getMesh();
  if (!m && n.listChildren().length === 0) return;
  const b = getBounds(n);
  const sz = b.max.map((v, i) => (v - b.min[i]).toFixed(2));
  const c = b.min.map((v, i) => ((v + b.max[i]) / 2).toFixed(1));
  const mats = m ? m.listPrimitives().map((p) => p.getMaterial()?.getName()).join(',') : '';
  console.log(`${'  '.repeat(depth(n))}${n.getName() || '(node)'}${m ? ' [mesh ' + m.listPrimitives().reduce((a, p) => a + (p.getIndices()?.getCount() || 0) / 3, 0) + ' tris] ' + mats : ''} size=${sz} c=${c}`);
});
