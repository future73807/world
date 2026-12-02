/**
 * Runs one of the Blender asset pipelines headlessly with the Blender it finds.
 *
 *   node scripts/run-blender.mjs prefabs         rebuild the prefab library
 *                                                 (models/prefabs.blend → app/public/models)
 *   node scripts/run-blender.mjs terrain         build the birth terrain      (terrain/terrain.blend → app/public/terrain)
 *   node scripts/run-blender.mjs terrain-export  re-export a hand-edited terrain.blend without rebuilding it
 *   node scripts/run-blender.mjs gui             open the prefab project in a Blender window instead
 *
 * Set BLENDER_PATH if Blender is not in a standard install folder.
 */
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBlender } from '../../server/blender.mjs';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(app, '..');
const modelsBlenderDir = path.join(root, 'models', 'blender');
const terrainBlenderDir = path.join(root, 'terrain', 'blender');
const which = process.argv[2] || 'prefabs';

const found = findBlender(process.env.BLENDER_PATH || '');
if (!found) {
  console.error('Blender not found. Install it, or set BLENDER_PATH to blender.exe.');
  process.exit(1);
}
const exe = found.path;

const jobs = {
  prefabs: () => ['-b', '--factory-startup', '--python-exit-code', '1', '--python', path.join(modelsBlenderDir, 'build_prefabs.py')],
  terrain: () => ['-b', '--factory-startup', '--python-exit-code', '1', '--python', path.join(terrainBlenderDir, 'build_terrain.py')],
  // the open project's chunk meshes are exported as they are (sculpted or edited)
  'terrain-export': () => ['-b', path.join(root, 'terrain', 'terrain.blend'), '--python-exit-code', '1', '--python', path.join(terrainBlenderDir, 'build_terrain.py'), '--', '--export-only'],
};

if (which === 'gui') {
  console.log(`opening ${path.join(root, 'models', 'prefabs.blend')} in ${exe}`);
  const child = spawn(exe, [path.join(root, 'models', 'prefabs.blend')], { detached: true, stdio: 'ignore' });
  child.unref();
  process.exit(0);
}

const args = jobs[which]?.();
if (!args) {
  console.error(`unknown pipeline "${which}" — use prefabs, terrain, terrain-export or gui`);
  process.exit(1);
}
console.log(`> ${exe} ${args.join(' ')}`);
const t0 = Date.now();
const r = spawnSync(exe, args, { stdio: 'inherit' });
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s, exit ${r.status}`);
process.exit(r.status ?? 1);
