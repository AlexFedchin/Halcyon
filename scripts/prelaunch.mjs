// Used by the run scripts and VS Code: installs dependencies on first run, makes sure the
// Electron binary is present, then bundles the game. Safe to run repeatedly.
import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const need = ['three', 'three-mesh-bvh', 'esbuild', 'electron'].some((m) => !existsSync(path.join(root, 'node_modules', m)));
if (need) {
  console.log('[prelaunch] First run: installing dependencies (one time, about a minute)...');
  execSync('npm install --no-audit --no-fund', { stdio: 'inherit' });
}
try {
  execSync('node node_modules/electron/install.js', { stdio: 'inherit' });
} catch {
  console.error('[prelaunch] Could not download the Electron runtime - check the internet connection and retry.');
  process.exit(1);
}
console.log('[prelaunch] Bundling...');
execSync('node scripts/build.mjs', { stdio: 'inherit' });
console.log('[prelaunch] Ready.');
