#!/usr/bin/env node
/**
 * Fetches curated overlapping MIT-licensed sculpted & refined GLB models
 * from `shoal-rat/majo-no-tabitabi` (MIT License) into `models/majo_sculpt/`
 * and `models/majo_refined/` for packing into `app/public/models/prefabs.glb`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCULPT_DIR = path.join(ROOT, 'models', 'majo_sculpt');
const REFINED_DIR = path.join(ROOT, 'models', 'majo_refined');
const BASE = 'https://raw.githubusercontent.com/shoal-rat/majo-no-tabitabi/main/assets/models';

const SCULPT_FILES = [
  // Trees
  'broadleaf_a', 'broadleaf_b', 'birch_a', 'maple_a', 'maple_b', 'ginkgo_a',
  'pine_a', 'pine_b', 'dead_a', 'dead_b', 'willow_a', 'ring_willow',
  'bamboo_a', 'bamboo_b', 'cherry_a', 'cherry_b',
  // Rocks, cliffs, standing stones, dolmen, crystals
  'rock_boulder_a', 'rock_boulder_b', 'rock_field', 'rock_cobble', 'rock_split',
  'rock_crag', 'rock_outcrop', 'rock_ledge', 'rock_shelf', 'rock_slab',
  'rock_standing', 'lm_standing_a', 'lm_standing_b', 'lm_dolmen',
  'crystal_spire', 'crystal_cluster_a', 'crystal_cluster_b', 'crystal_cluster_c', 'crystal_vein',
  // Logs, stumps, mushrooms, thicket
  'stump_a', 'log_a', 'log_fallen', 'log_moss',
  'shroom_small_a', 'shroom_small_b', 'shroom_a', 'shroom_b',
  // Camp props & chicken
  'bonfire', 'barrel', 'crate_a', 'handcart', 'hay_sheaf', 'rowboat', 'chicken',
];

const REFINED_FILES = [
  'ani_deer', 'ani_fox', 'ani_hedgehog', 'ani_cat', 'ani_cow', 'ani_frog',
  'plant_lilypad_1', 'plant_lilypad_2', 'plant_lotus_1',
];

async function downloadOne(url, outPath) {
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 256) return 'cached';
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error(`Invalid GLB from ${url}`);
  const tmp = outPath + '.tmp';
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, outPath);
  return 'fetched';
}

async function runPool(items, concurrency, fn) {
  let idx = 0;
  const results = [];
  const workers = Array.from({ length: concurrency }, async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  fs.mkdirSync(SCULPT_DIR, { recursive: true });
  fs.mkdirSync(REFINED_DIR, { recursive: true });

  // Preserve MIT License attribution from shoal-rat/majo-no-tabitabi
  const licenseText = `MIT License

Copyright (c) 2026 shoal-rat and contributors
Source: https://github.com/shoal-rat/majo-no-tabitabi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
  fs.writeFileSync(path.join(SCULPT_DIR, 'LICENSE.txt'), licenseText, 'utf8');
  fs.writeFileSync(path.join(REFINED_DIR, 'LICENSE.txt'), licenseText, 'utf8');

  const jobs = [
    ...SCULPT_FILES.map((name) => ({
      name: `sculpt/${name}`,
      url: `${BASE}/sculpt/${name}.glb`,
      out: path.join(SCULPT_DIR, `${name}.glb`),
    })),
    ...REFINED_FILES.map((name) => ({
      name: `refined/${name}`,
      url: `${BASE}/refined/${name}.glb`,
      out: path.join(REFINED_DIR, `${name}.glb`),
    })),
  ];

  const statuses = await runPool(jobs, 8, (job) => downloadOne(job.url, job.out));
  const fetched = statuses.filter((s) => s === 'fetched').length;
  const cached = statuses.filter((s) => s === 'cached').length;
  console.log(`[fetch-majo] OK: ${jobs.length} models ready (${fetched} fetched, ${cached} cached).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
