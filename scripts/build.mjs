// Bundles src/ into app/build/game.js with esbuild.
//   node scripts/build.mjs           production bundle (minified)
//   node scripts/build.mjs --watch   rebuild on change
import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const watch = process.argv.includes('--watch');
// credits are shown in the game's Credits screen
for (const f of fs.readdirSync(root).filter((f) => /^CREDITS-.*\.md$/.test(f))) fs.copyFileSync(path.join(root, f), path.join(root, 'app', f));

const options = {
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  target: ['chrome130'],
  outfile: 'app/build/game.js',
  minify: !watch && !process.env.DEV,
  sourcemap: true,
  legalComments: 'none',
  logLevel: 'info',
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('[build] watching src/ ...');
} else {
  await esbuild.build(options);
}
