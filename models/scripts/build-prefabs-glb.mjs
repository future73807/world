#!/usr/bin/env node
/**
 * Builds and packs `app/public/models/prefabs.glb` + updates `app/public/models/prefabs.json`
 * directly in Node.js (zero external dependencies, no Blender binary required).
 *
 * Craft pipeline (following `shoal-rat/majo-no-tabitabi`, MIT License):
 *   1. Imports curated overlapping sculpted SDF models (`models/majo_sculpt/*.glb`) and
 *      subdivided AO-baked models (`models/majo_refined/*.glb`) with authored smooth/crease
 *      NORMALs, full glTF node hierarchy transforms, multi-primitive material baseColor
 *      baking, and pre-built LOD1/LOD2 pairing.
 *   2. Sculpts Ghibli-style cloud-puff bushes (with outward spherical canopy normals),
 *      storybook multi-petal wildflowers, curved grass/ferns/reeds/wheat, and refined
 *      subdivided stone arches so ground flora matches the sculpted trees seamlessly.
 *   3. Sculpts all 14 bespoke biome models (palms, fluted cacti, stratified mesa, rune
 *      obelisk, whale ribs, magma volcanic vent, glowing-gill swamp mushrooms, reef corals,
 *      starfish) with crease-split normals, baked contact AO, and painterly color gradients.
 *   4. Exports POSITION + NORMAL + COLOR_0 (Uint16 normalized) for all 156 models (328 meshes).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..', '..');
const CC0_DIR = path.join(ROOT, 'models', 'cc0');
const SCULPT_DIR = path.join(ROOT, 'models', 'majo_sculpt');
const REFINED_DIR = path.join(ROOT, 'models', 'majo_refined');
const OUT_GLB = path.join(ROOT, 'app', 'public', 'models', 'prefabs.glb');
const OUT_MANIFEST = path.join(ROOT, 'app', 'public', 'models', 'prefabs.json');

const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// 1. Target Heights & Asset Source Routing
// ---------------------------------------------------------------------------
const TARGET_HEIGHT = {
  cc0_deer: 1.55,
  cc0_fox: 0.72,
  cc0_hedgehog: 0.26,
  cc0_cat: 0.48,
  cc0_chicken: 0.42,
  cc0_cow: 1.45,
  cc0_frog: 0.12,
  cc0_barrel_a: 0.95,
  cc0_crate_a: 0.68,
  cc0_cart: 1.05,
  cc0_hay: 0.80,
  cc0_boat: 0.60,
  cc0_campfire: 0.55,
};

/**
 * High-craft routing for the 101 `cc0_*` slots:
 * - `sculpt`: loads MIT sculpted GLB from `models/majo_sculpt/` (with built-in LOD1/LOD2!)
 * - `refined`: loads MIT subdivided/AO-baked GLB from `models/majo_refined/`
 * - `proc`: original high-craft procedural Ghibli sculpture (bushes, flowers, grass, ferns, reeds, crops)
 * - `refineCc0`: loads raw `models/cc0/` + midpoint subdivision + crease normals + AO bake (e.g. rock arch, vines)
 */
const CC0_ROUTE = {
  // Trees -> MIT sculpted SDF trees
  cc0_broadleaf_a: { kind: 'sculpt', file: 'broadleaf_a', h: 6.4 },
  cc0_broadleaf_b: { kind: 'sculpt', file: 'broadleaf_b', h: 6.0 },
  cc0_broadleaf_c: { kind: 'sculpt', file: 'broadleaf_a', h: 5.8, foliageTint: [0.03, 1.06, 1.08], flipX: true },
  cc0_broadleaf_d: { kind: 'sculpt', file: 'broadleaf_b', h: 6.5, foliageTint: [-0.02, 0.94, 1.04], flipX: true },
  cc0_birch: { kind: 'sculpt', file: 'birch_a', h: 6.6 },
  cc0_maple_a: { kind: 'sculpt', file: 'maple_a', h: 6.8 },
  cc0_maple_b: { kind: 'sculpt', file: 'maple_b', h: 6.2 },
  cc0_ginkgo_a: { kind: 'sculpt', file: 'ginkgo_a', h: 6.6 },
  cc0_ginkgo_b: { kind: 'sculpt', file: 'ginkgo_a', h: 5.9, foliageTint: [0.015, 1.12, 1.12], flipX: true },
  cc0_pine_a: { kind: 'sculpt', file: 'pine_a', h: 7.4 },
  cc0_pine_b: { kind: 'sculpt', file: 'pine_b', h: 6.6 },
  cc0_pine_c: { kind: 'sculpt', file: 'pine_a', h: 7.8, foliageTint: [0.05, 0.96, 0.92], flipX: true },
  cc0_pine_snow: { kind: 'sculpt', file: 'pine_a', h: 7.4, snowCap: 0.78 },
  cc0_broadleaf_snow: { kind: 'sculpt', file: 'broadleaf_b', h: 6.1, snowCap: 0.85 },
  cc0_dead_snow: { kind: 'sculpt', file: 'dead_b', h: 5.2, snowCap: 0.70 },
  cc0_dead_a: { kind: 'sculpt', file: 'dead_a', h: 5.2 },
  cc0_dead_b: { kind: 'sculpt', file: 'dead_b', h: 4.8 },
  cc0_dead_c: { kind: 'sculpt', file: 'dead_a', h: 4.4, flipX: true },
  cc0_willow_a: { kind: 'sculpt', file: 'willow_a', h: 6.4 },
  cc0_willow_b: { kind: 'sculpt', file: 'willow_a', h: 6.9, foliageTint: [0.025, 1.05, 1.06], flipX: true },
  cc0_bamboo_a: { kind: 'sculpt', file: 'bamboo_a', h: 7.4 },
  cc0_bamboo_b: { kind: 'sculpt', file: 'bamboo_b', h: 6.8 },
  cc0_cherry: { kind: 'sculpt', file: 'cherry_a', h: 6.6 },
  cc0_ancient: { kind: 'sculpt', file: 'broadleaf_a', h: 10.6, wide: 1.18, foliageTint: [-0.015, 1.04, 1.08] },

  // Rocks, cliffs, standing stones, arch -> watertight chiseled solid rocks (zero fissures/gaps) + refined arch
  cc0_boulder_a: { kind: 'proc', fn: () => sculptSolidRock({ seed: 11, h: 1.45, rx: 1.25, ry: 0.92, rz: 1.08, style: 'granite', planes: 9 }) },
  cc0_boulder_b: { kind: 'proc', fn: () => sculptSolidRock({ seed: 23, h: 1.35, rx: 1.18, ry: 0.96, rz: 1.02, style: 'warmstone', planes: 8 }) },
  cc0_boulder_c: { kind: 'proc', fn: () => sculptSolidRock({ seed: 37, h: 1.15, rx: 1.32, ry: 0.84, rz: 1.14, style: 'granite', mossCap: 0.35, planes: 7 }) },
  cc0_boulder_d: { kind: 'proc', fn: () => sculptSolidRock({ seed: 53, h: 0.92, rx: 1.12, ry: 0.78, rz: 0.95, style: 'slate', planes: 7 }) },
  cc0_boulder_e: { kind: 'proc', fn: () => sculptSolidRock({ seed: 71, h: 1.28, rx: 1.28, ry: 0.90, rz: 1.06, style: 'warmstone', mossCap: 0.28, planes: 9 }) },
  cc0_cliff_a: { kind: 'proc', fn: () => sculptSolidRock({ seed: 89, h: 3.1, rx: 1.15, ry: 1.65, rz: 0.95, style: 'slate', mossCap: 0.3, planes: 11 }) },
  cc0_cliff_b: { kind: 'proc', fn: () => sculptSolidRock({ seed: 103, h: 2.8, rx: 1.25, ry: 1.48, rz: 1.05, style: 'basalt', planes: 10 }) },
  cc0_cliff_c: { kind: 'proc', fn: () => sculptSolidRock({ seed: 127, h: 2.4, rx: 1.35, ry: 1.25, rz: 0.98, style: 'slate', snowCap: 0.4, planes: 9 }) },
  cc0_cliff_d: { kind: 'proc', fn: () => sculptSolidRock({ seed: 149, h: 2.2, rx: 1.42, ry: 1.12, rz: 1.02, style: 'slate', snowCap: 0.45, planes: 9 }) },
  cc0_mossrock_a: { kind: 'proc', fn: () => sculptSolidRock({ seed: 163, h: 1.32, rx: 1.22, ry: 0.92, rz: 1.08, style: 'granite', mossCap: 0.82, planes: 8 }) },
  cc0_mossrock_b: { kind: 'proc', fn: () => sculptSolidRock({ seed: 181, h: 1.12, rx: 1.42, ry: 0.68, rz: 1.18, style: 'warmstone', mossCap: 0.86, planes: 8 }) },
  cc0_snowrock_a: { kind: 'proc', fn: () => sculptSolidRock({ seed: 197, h: 1.38, rx: 1.20, ry: 0.94, rz: 1.04, style: 'slate', snowCap: 0.84, planes: 8 }) },
  cc0_snowrock_b: { kind: 'proc', fn: () => sculptSolidRock({ seed: 211, h: 2.15, rx: 1.12, ry: 1.35, rz: 0.96, style: 'slate', snowCap: 0.82, planes: 10 }) },
  cc0_standing_a: { kind: 'proc', fn: () => sculptSolidRock({ seed: 229, h: 3.1, rx: 0.68, ry: 1.95, rz: 0.62, style: 'basalt', planes: 9 }) },
  cc0_standing_b: { kind: 'proc', fn: () => sculptSolidRock({ seed: 239, h: 2.85, rx: 0.74, ry: 1.82, rz: 0.66, style: 'granite', mossCap: 0.32, planes: 10 }) },
  cc0_standing_c: { kind: 'proc', fn: () => sculptSolidRock({ seed: 241, h: 2.55, rx: 0.78, ry: 1.68, rz: 0.70, style: 'warmstone', mossCap: 0.28, planes: 9 }) },
  cc0_painted_rock: { kind: 'proc', fn: () => sculptSolidRock({ seed: 251, h: 2.3, rx: 1.24, ry: 1.32, rz: 1.05, style: 'sandstone', planes: 10 }) },
  cc0_rock_arch: { kind: 'proc', fn: () => sculptRockArch({ seed: 263, h: 4.8, mossCap: 0.58 }) },

  // Bushes -> Original Ghibli sculpted cloud-puff bushes with spherical normals
  cc0_bush_a: { kind: 'proc', fn: () => sculptGhibliBush('a') },
  cc0_bush_b: { kind: 'proc', fn: () => sculptGhibliBush('b') },
  cc0_bush_c: { kind: 'proc', fn: () => sculptGhibliBush('c') },
  cc0_bush_d: { kind: 'proc', fn: () => sculptGhibliBush('d') },
  cc0_bush_e: { kind: 'proc', fn: () => sculptGhibliBush('e') },
  cc0_bush_berries: { kind: 'proc', fn: () => sculptGhibliBush('berries') },
  cc0_bush_snow: { kind: 'proc', fn: () => sculptGhibliBush('snow') },

  // Ground flora -> Original lush curved multi-blade grass, arched ferns, vibrant multi-petal flowers
  cc0_fern_a: { kind: 'proc', fn: () => sculptFern('a') },
  cc0_fern_b: { kind: 'proc', fn: () => sculptFern('b') },
  cc0_grass_a: { kind: 'proc', fn: () => sculptGrassTuft('a') },
  cc0_grass_b: { kind: 'proc', fn: () => sculptGrassTuft('b') },
  cc0_grass_c: { kind: 'proc', fn: () => sculptGrassTuft('c') },
  cc0_reed_a: { kind: 'proc', fn: () => sculptReeds('a') },
  cc0_reed_b: { kind: 'proc', fn: () => sculptReeds('b') },
  cc0_flower_a: { kind: 'proc', fn: () => sculptWildflower('daisy') },
  cc0_flower_b: { kind: 'proc', fn: () => sculptWildflower('sakura') },
  cc0_rice: { kind: 'proc', fn: () => sculptGrainCrop('rice') },
  cc0_wheat_a: { kind: 'proc', fn: () => sculptGrainCrop('wheat_a') },
  cc0_wheat_b: { kind: 'proc', fn: () => sculptGrainCrop('wheat_b') },
  cc0_vine: { kind: 'refineCc0', file: 'plant_vine_1', h: 1.4, subdiv: 1, crease: 70 },
  cc0_vine_b: { kind: 'refineCc0', file: 'plant_vine_2', h: 1.5, subdiv: 1, crease: 70 },

  // Mushrooms, logs, stumps, water plants -> MIT sculpted / refined
  cc0_mushroom_s: { kind: 'sculpt', file: 'shroom_small_a', h: 0.42 },
  cc0_mushroom_m: { kind: 'sculpt', file: 'shroom_small_b', h: 0.56 },
  cc0_giant_mushroom_a: { kind: 'sculpt', file: 'shroom_a', h: 2.85 },
  cc0_giant_mushroom_b: { kind: 'sculpt', file: 'shroom_b', h: 2.55 },
  cc0_stump: { kind: 'sculpt', file: 'stump_a', h: 0.85 },
  cc0_snow_stump: { kind: 'sculpt', file: 'stump_a', h: 0.85, snowCap: 0.85 },
  cc0_log: { kind: 'sculpt', file: 'log_a', h: 0.68 },
  cc0_log_long: { kind: 'sculpt', file: 'log_fallen', h: 0.92 },
  cc0_log_b: { kind: 'sculpt', file: 'log_a', h: 0.62, flipX: true },
  cc0_log_moss: { kind: 'sculpt', file: 'log_moss', h: 0.72 },
  cc0_snow_log: { kind: 'sculpt', file: 'log_fallen', h: 0.86, snowCap: 0.82 },
  cc0_lilypad_a: { kind: 'refined', file: 'plant_lilypad_1', h: 0.14 },
  cc0_lilypad_b: { kind: 'refined', file: 'plant_lilypad_2', h: 0.16 },
  cc0_lotus: { kind: 'refined', file: 'plant_lotus_1', h: 0.34 },

  // Crystals -> MIT sculpted crystal clusters & spires with distinct mineral palettes
  cc0_crystal_a: { kind: 'sculpt', file: 'crystal_spire', h: 1.55, crystalHue: 0.55 },
  cc0_crystal_b: { kind: 'sculpt', file: 'crystal_cluster_a', h: 1.75, crystalHue: 0.53 },
  cc0_crystal_c: { kind: 'sculpt', file: 'crystal_cluster_b', h: 1.85, crystalHue: 0.76 },
  cc0_crystal_d: { kind: 'sculpt', file: 'crystal_spire', h: 1.45, crystalHue: 0.82, flipX: true },
  cc0_crystal_d_cluster: { kind: 'sculpt', file: 'crystal_cluster_c', h: 1.95, crystalHue: 0.79 },
  cc0_crystal_e: { kind: 'sculpt', file: 'crystal_cluster_a', h: 2.1, crystalHue: 0.48, flipX: true },
  cc0_mineral: { kind: 'sculpt', file: 'crystal_vein', h: 1.35, crystalHue: 0.12 },
  cc0_crystal_f: { kind: 'sculpt', file: 'crystal_spire', h: 1.65, crystalHue: 0.38 },
  cc0_crystal_g: { kind: 'sculpt', file: 'crystal_vein', h: 1.5, crystalHue: 0.92 },
  cc0_crystal_h: { kind: 'sculpt', file: 'crystal_cluster_b', h: 1.7, crystalHue: 0.58, flipX: true },
  cc0_crystal_i: { kind: 'sculpt', file: 'crystal_cluster_c', h: 1.9, crystalHue: 0.08 },

  // Wildlife -> Original smooth organic storybook sculpted animals (zero blocky/voxel geometry)
  cc0_deer: { kind: 'proc', fn: () => sculptDeer(TARGET_HEIGHT.cc0_deer) },
  cc0_fox: { kind: 'proc', fn: () => sculptFox(TARGET_HEIGHT.cc0_fox) },
  cc0_hedgehog: { kind: 'proc', fn: () => sculptHedgehog(TARGET_HEIGHT.cc0_hedgehog) },
  cc0_cat: { kind: 'proc', fn: () => sculptCat(TARGET_HEIGHT.cc0_cat) },
  cc0_chicken: { kind: 'proc', fn: () => sculptChicken(TARGET_HEIGHT.cc0_chicken) },
  cc0_cow: { kind: 'proc', fn: () => sculptCow(TARGET_HEIGHT.cc0_cow) },
  cc0_frog: { kind: 'proc', fn: () => sculptFrog(TARGET_HEIGHT.cc0_frog) },

  // Camp & village props -> MIT sculpted SDF props
  cc0_campfire: { kind: 'sculpt', file: 'bonfire', h: TARGET_HEIGHT.cc0_campfire },
  cc0_barrel_a: { kind: 'sculpt', file: 'barrel', h: TARGET_HEIGHT.cc0_barrel_a },
  cc0_crate_a: { kind: 'sculpt', file: 'crate_a', h: TARGET_HEIGHT.cc0_crate_a },
  cc0_cart: { kind: 'sculpt', file: 'handcart', h: TARGET_HEIGHT.cc0_cart },
  cc0_hay: { kind: 'sculpt', file: 'hay_sheaf', h: TARGET_HEIGHT.cc0_hay },
  cc0_boat: { kind: 'sculpt', file: 'rowboat', h: TARGET_HEIGHT.cc0_boat },
};

// ---------------------------------------------------------------------------
// 2. Colour, Vector, Matrix & Mesh Utilities
// ---------------------------------------------------------------------------
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexCol(hex) {
  const h = hex.replace('#', '');
  return [
    srgbToLinear(parseInt(h.slice(0, 2), 16) / 255),
    srgbToLinear(parseInt(h.slice(2, 4), 16) / 255),
    srgbToLinear(parseInt(h.slice(4, 6), 16) / 255),
  ];
}

function mixCol(a, b, t) {
  const f = clamp01(t);
  return [a[0] * (1 - f) + b[0] * f, a[1] * (1 - f) + b[1] * f, a[2] * (1 - f) + b[2] * f];
}

function mulCol(c, k) {
  return [clamp01(c[0] * k), clamp01(c[1] * k), clamp01(c[2] * k)];
}

function hash1(x) {
  const s = Math.sin(x * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a || 1e-9));
  return t * t * (3 - 2 * t);
}

function rgbToHls(r, g, b) {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) * 0.5;
  if (mx === mn) return [0, l, 0];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h;
  if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0));
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, l, s];
}

function hlsToRgb(h, l, s) {
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return clamp01(l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

function createMesh(positions, colors, indices, normals = null) {
  const pos = positions instanceof Float32Array ? positions : new Float32Array(positions);
  const col = colors instanceof Float32Array ? colors : new Float32Array(colors);
  const idx = indices instanceof Uint32Array ? indices : new Uint32Array(indices);
  const nrm = normals
    ? (normals instanceof Float32Array ? normals : new Float32Array(normals))
    : computeSmoothNormalsArray(pos, idx);
  return { positions: pos, normals: nrm, colors: col, indices: idx };
}

function cloneMesh(m) {
  return createMesh(
    new Float32Array(m.positions),
    new Float32Array(m.colors),
    new Uint32Array(m.indices),
    m.normals ? new Float32Array(m.normals) : null,
  );
}

function meshBounds(m) {
  const p = m.positions;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
  };
}

function groundMesh(m, centerXZ = false) {
  const b = meshBounds(m);
  const dx = centerXZ ? -(b.min[0] + b.max[0]) * 0.5 : 0;
  const dy = -b.min[1];
  const dz = centerXZ ? -(b.min[2] + b.max[2]) * 0.5 : 0;
  const p = m.positions;
  for (let i = 0; i < p.length; i += 3) {
    p[i] += dx;
    p[i + 1] += dy;
    p[i + 2] += dz;
  }
  return m;
}

function scaleMesh(m, sx, sy = sx, sz = sx) {
  const p = m.positions;
  const n = m.normals;
  const flip = sx * sy * sz < 0;
  for (let i = 0; i < p.length; i += 3) {
    p[i] *= sx;
    p[i + 1] *= sy;
    p[i + 2] *= sz;
    if (n) {
      let nx = n[i] / (sx || 1);
      let ny = n[i + 1] / (sy || 1);
      let nz = n[i + 2] / (sz || 1);
      const len = Math.hypot(nx, ny, nz) || 1;
      n[i] = nx / len;
      n[i + 1] = ny / len;
      n[i + 2] = nz / len;
    }
  }
  if (flip) {
    const idx = m.indices;
    for (let i = 0; i < idx.length; i += 3) {
      const tmp = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = tmp;
    }
  }
  return m;
}

function scaleToHeight(m, targetH, centerXZ = true) {
  const b = meshBounds(m);
  const h = b.size[1];
  if (h > 1e-6) {
    const k = targetH / h;
    scaleMesh(m, k, k, k);
  }
  return groundMesh(m, centerXZ);
}

function recolorMeshHls(m, fn) {
  const c = m.colors;
  for (let i = 0; i < c.length; i += 3) {
    const [h, l, s] = rgbToHls(c[i], c[i + 1], c[i + 2]);
    const [nh, nl, ns] = fn(h, l, s, i / 3);
    const [r, g, b] = hlsToRgb(((nh % 1) + 1) % 1, clamp01(nl), clamp01(ns));
    c[i] = r; c[i + 1] = g; c[i + 2] = b;
  }
  return m;
}

function mergeMeshes(list) {
  let vTotal = 0;
  let iTotal = 0;
  for (const m of list) {
    vTotal += m.positions.length / 3;
    iTotal += m.indices.length;
  }
  const positions = new Float32Array(vTotal * 3);
  const normals = new Float32Array(vTotal * 3);
  const colors = new Float32Array(vTotal * 3);
  const indices = new Uint32Array(iTotal);
  let vOff = 0;
  let iOff = 0;
  for (const m of list) {
    positions.set(m.positions, vOff * 3);
    normals.set(m.normals || computeSmoothNormalsArray(m.positions, m.indices), vOff * 3);
    colors.set(m.colors, vOff * 3);
    for (let k = 0; k < m.indices.length; k++) {
      indices[iOff + k] = m.indices[k] + vOff;
    }
    vOff += m.positions.length / 3;
    iOff += m.indices.length;
  }
  return createMesh(positions, colors, indices, normals);
}

// ---------------------------------------------------------------------------
// 3. Smooth & Crease-Angle Normals, Subdivision & Baked Vertex AO
// ---------------------------------------------------------------------------
function computeSmoothNormalsArray(positions, indices) {
  const vCount = positions.length / 3;
  const normals = new Float32Array(vCount * 3);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3;
    const ib = indices[i + 1] * 3;
    const ic = indices[i + 2] * 3;
    const ux = positions[ib] - positions[ia];
    const uy = positions[ib + 1] - positions[ia + 1];
    const uz = positions[ib + 2] - positions[ia + 2];
    const vx = positions[ic] - positions[ia];
    const vy = positions[ic + 1] - positions[ia + 1];
    const vz = positions[ic + 2] - positions[ia + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    normals[ia] += nx; normals[ia + 1] += ny; normals[ia + 2] += nz;
    normals[ib] += nx; normals[ib + 1] += ny; normals[ib + 2] += nz;
    normals[ic] += nx; normals[ic + 1] += ny; normals[ic + 2] += nz;
  }
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const len = Math.hypot(normals[o], normals[o + 1], normals[o + 2]);
    if (len > 1e-8) {
      normals[o] /= len;
      normals[o + 1] /= len;
      normals[o + 2] /= len;
    } else {
      normals[o] = 0;
      normals[o + 1] = 1;
      normals[o + 2] = 0;
    }
  }
  return normals;
}

/**
 * Computes crease-angle split vertex normals (welding coincident spatial positions
 * first so open seams smooth cleanly, while hard edges > creaseDeg stay crisp).
 */
function computeCreaseNormals(mesh, creaseDeg = 55) {
  const b = meshBounds(mesh);
  const span = Math.max(b.size[0], b.size[1], b.size[2], 1e-4);
  const eps = span * 5e-4;
  const invEps = 1 / eps;
  const p = mesh.positions;
  const c = mesh.colors;
  const idx = mesh.indices;
  const tCount = idx.length / 3;
  const cosThresh = Math.cos((creaseDeg * Math.PI) / 180);

  // Face normals (area-weighted + unit)
  const fNrm = new Float32Array(tCount * 3);
  const fAreaNrm = new Float32Array(tCount * 3);
  for (let t = 0; t < tCount; t++) {
    const ia = idx[t * 3] * 3;
    const ib = idx[t * 3 + 1] * 3;
    const ic = idx[t * 3 + 2] * 3;
    const ux = p[ib] - p[ia], uy = p[ib + 1] - p[ia + 1], uz = p[ib + 2] - p[ia + 2];
    const vx = p[ic] - p[ia], vy = p[ic + 1] - p[ia + 1], vz = p[ic + 2] - p[ia + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    fAreaNrm[t * 3] = nx; fAreaNrm[t * 3 + 1] = ny; fAreaNrm[t * 3 + 2] = nz;
    const len = Math.hypot(nx, ny, nz) || 1;
    fNrm[t * 3] = nx / len; fNrm[t * 3 + 1] = ny / len; fNrm[t * 3 + 2] = nz / len;
  }

  // Group triangles by welded spatial vertex key
  const posKeyOfVert = new Array(p.length / 3);
  const adj = new Map();
  for (let i = 0; i < p.length / 3; i++) {
    const kx = Math.round(p[i * 3] * invEps);
    const ky = Math.round(p[i * 3 + 1] * invEps);
    const kz = Math.round(p[i * 3 + 2] * invEps);
    const k = `${kx},${ky},${kz}`;
    posKeyOfVert[i] = k;
  }
  for (let t = 0; t < tCount; t++) {
    for (let k = 0; k < 3; k++) {
      const key = posKeyOfVert[idx[t * 3 + k]];
      let arr = adj.get(key);
      if (!arr) { arr = []; adj.set(key, arr); }
      arr.push(t);
    }
  }

  const outPos = [];
  const outNrm = [];
  const outCol = [];
  const outIdx = new Uint32Array(idx.length);
  const vMap = new Map();

  for (let t = 0; t < tCount; t++) {
    const fnx = fNrm[t * 3], fny = fNrm[t * 3 + 1], fnz = fNrm[t * 3 + 2];
    for (let k = 0; k < 3; k++) {
      const vi = idx[t * 3 + k];
      const neighbors = adj.get(posKeyOfVert[vi]);
      let sx = 0, sy = 0, sz = 0;
      for (let ni = 0; ni < neighbors.length; ni++) {
        const nt = neighbors[ni];
        const dot = fnx * fNrm[nt * 3] + fny * fNrm[nt * 3 + 1] + fnz * fNrm[nt * 3 + 2];
        if (dot >= cosThresh) {
          sx += fAreaNrm[nt * 3];
          sy += fAreaNrm[nt * 3 + 1];
          sz += fAreaNrm[nt * 3 + 2];
        }
      }
      const len = Math.hypot(sx, sy, sz);
      if (len > 1e-8) { sx /= len; sy /= len; sz /= len; }
      else { sx = fnx; sy = fny; sz = fnz; }

      const vx = p[vi * 3], vy = p[vi * 3 + 1], vz = p[vi * 3 + 2];
      const cr = c[vi * 3], cg = c[vi * 3 + 1], cb = c[vi * 3 + 2];
      const dedupKey = `${vi}|${Math.round(sx * 50)},${Math.round(sy * 50)},${Math.round(sz * 50)}`;
      let nv = vMap.get(dedupKey);
      if (nv === undefined) {
        nv = outPos.length / 3;
        vMap.set(dedupKey, nv);
        outPos.push(vx, vy, vz);
        outNrm.push(sx, sy, sz);
        outCol.push(cr, cg, cb);
      }
      outIdx[t * 3 + k] = nv;
    }
  }
  return createMesh(outPos, outCol, outIdx, outNrm);
}

/**
 * Simple midpoint 1-to-4 triangle subdivision with gentle organic Laplacian smoothing
 * for upgrading coarse CC0 rock/vine geometry (e.g., rock_arch_1).
 */
function subdivideMidpoint(mesh, smoothStrength = 0.28) {
  const pos = Array.from(mesh.positions);
  const col = Array.from(mesh.colors);
  const outIdx = [];
  const edgeMid = new Map();

  const getMid = (a, b) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    let m = edgeMid.get(key);
    if (m !== undefined) return m;
    m = pos.length / 3;
    edgeMid.set(key, m);
    pos.push(
      (pos[a * 3] + pos[b * 3]) * 0.5,
      (pos[a * 3 + 1] + pos[b * 3 + 1]) * 0.5,
      (pos[a * 3 + 2] + pos[b * 3 + 2]) * 0.5,
    );
    col.push(
      (col[a * 3] + col[b * 3]) * 0.5,
      (col[a * 3 + 1] + col[b * 3 + 1]) * 0.5,
      (col[a * 3 + 2] + col[b * 3 + 2]) * 0.5,
    );
    return m;
  };

  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i];
    const b = mesh.indices[i + 1];
    const c = mesh.indices[i + 2];
    const ab = getMid(a, b);
    const bc = getMid(b, c);
    const ca = getMid(c, a);
    outIdx.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
  }

  // Gentle Laplacian relaxation by welded spatial position so seams don't split
  const vCount = pos.length / 3;
  if (smoothStrength > 0) {
    const b = meshBounds(mesh);
    const eps = Math.max(b.size[0], b.size[1], b.size[2], 1e-4) * 5e-4;
    const inv = 1 / eps;
    const keyOf = new Array(vCount);
    const groups = new Map();
    for (let i = 0; i < vCount; i++) {
      const k = `${Math.round(pos[i * 3] * inv)},${Math.round(pos[i * 3 + 1] * inv)},${Math.round(pos[i * 3 + 2] * inv)}`;
      keyOf[i] = k;
      let g = groups.get(k);
      if (!g) { g = { verts: [], nbrs: new Set() }; groups.set(k, g); }
      g.verts.push(i);
    }
    for (let i = 0; i < outIdx.length; i += 3) {
      const ka = keyOf[outIdx[i]], kb = keyOf[outIdx[i + 1]], kc = keyOf[outIdx[i + 2]];
      groups.get(ka).nbrs.add(kb); groups.get(ka).nbrs.add(kc);
      groups.get(kb).nbrs.add(ka); groups.get(kb).nbrs.add(kc);
      groups.get(kc).nbrs.add(ka); groups.get(kc).nbrs.add(kb);
    }
    const nextPos = new Float32Array(pos);
    for (const g of groups.values()) {
      if (!g.nbrs.size) continue;
      let ax = 0, ay = 0, az = 0;
      for (const nk of g.nbrs) {
        const rep = groups.get(nk).verts[0];
        ax += pos[rep * 3]; ay += pos[rep * 3 + 1]; az += pos[rep * 3 + 2];
      }
      ax /= g.nbrs.size; ay /= g.nbrs.size; az /= g.nbrs.size;
      for (const vi of g.verts) {
        nextPos[vi * 3] = pos[vi * 3] + (ax - pos[vi * 3]) * smoothStrength;
        nextPos[vi * 3 + 1] = pos[vi * 3 + 1] + (ay - pos[vi * 3 + 1]) * smoothStrength;
        nextPos[vi * 3 + 2] = pos[vi * 3 + 2] + (az - pos[vi * 3 + 2]) * smoothStrength;
      }
    }
    return createMesh(nextPos, col, outIdx);
  }
  return createMesh(pos, col, outIdx);
}

/**
 * Bakes subtle ground-contact AO + warm sunlit crown lift + cool underside shading
 * directly into vertex colors (matches `majo-no-tabitabi/tools/refine-models.mjs`).
 */
function bakeVertexShading(mesh, { ground = true, groundStrength = 0.24, sunLift = 0.10, undersideCool = 0.08 } = {}) {
  const b = meshBounds(mesh);
  const H = Math.max(b.size[1], 1e-4);
  const p = mesh.positions;
  const n = mesh.normals;
  const c = mesh.colors;
  const vCount = p.length / 3;
  for (let i = 0; i < vCount; i++) {
    const hgt = clamp01((p[i * 3 + 1] - b.min[1]) / H);
    const ny = n[i * 3 + 1];
    let shade = 1.0;
    if (ground) shade *= (1 - groundStrength) + groundStrength * smoothstep(0.0, 0.24, hgt);
    shade *= (1 - sunLift * 0.3) + sunLift * hgt;
    shade *= 0.94 + 0.12 * clamp01(ny * 0.5 + 0.5);
    const cool = undersideCool * clamp01(-ny);
    c[i * 3] = clamp01(c[i * 3] * shade * (1 - cool * 0.5));
    c[i * 3 + 1] = clamp01(c[i * 3 + 1] * shade * (1 - cool * 0.15));
    c[i * 3 + 2] = clamp01(c[i * 3 + 2] * shade * (1 + cool * 0.55));
  }
  return mesh;
}

/**
 * Applies normal-driven snow cap, moss cap, sandstone strata, foliage tint, or crystal hue
 * to sculpted MIT assets so biome variants stay 100% cohesive.
 */
function applyStyleFinish(mesh, opts = {}) {
  const b = meshBounds(mesh);
  const H = Math.max(b.size[1], 1e-4);
  const p = mesh.positions;
  const n = mesh.normals;
  const c = mesh.colors;
  const vCount = p.length / 3;

  if (opts.foliageTint) {
    const [dh, dl, ds] = opts.foliageTint;
    for (let i = 0; i < vCount; i++) {
      const [h, l, s] = rgbToHls(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]);
      // Only shift leafy greens/autumn crowns, leave brown bark trunks intact
      if (s > 0.18 && (h > 0.11 || h < 0.04)) {
        const [r, g, b2] = hlsToRgb(((h + dh) % 1 + 1) % 1, clamp01(l * dl), clamp01(s * ds));
        c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b2;
      }
    }
  }

  if (opts.crystalHue !== undefined) {
    const targetH = opts.crystalHue;
    for (let i = 0; i < vCount; i++) {
      const [h, l, s] = rgbToHls(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]);
      // Shift saturated crystal prisms, keep rocky base neutral
      if (s > 0.14 || l > 0.25) {
        const hgt = clamp01((p[i * 3 + 1] - b.min[1]) / H);
        const [r, g, b2] = hlsToRgb(
          ((targetH + (hgt - 0.5) * 0.04) % 1 + 1) % 1,
          clamp01(Math.max(0.14, l * (0.95 + 0.35 * hgt))),
          clamp01(Math.max(0.42, s * 1.1)),
        );
        c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b2;
      }
    }
  }

  if (opts.sandstone) {
    const bands = [hexCol('#9e4a29'), hexCol('#c96a3a'), hexCol('#d98d52'), hexCol('#7e3622'), hexCol('#e2aa6f')];
    for (let i = 0; i < vCount; i++) {
      const hgt = clamp01((p[i * 3 + 1] - b.min[1]) / H);
      const wave = hgt * 4.2 + Math.sin(p[i * 3] * 1.4 + p[i * 3 + 2] * 1.1) * 0.22;
      const bi = Math.abs(Math.floor(wave)) % bands.length;
      const next = (bi + 1) % bands.length;
      const f = smoothstep(0.15, 0.85, wave - Math.floor(wave));
      const bandCol = mixCol(bands[bi], bands[next], f);
      // Preserve baked AO luminance from sculpted rock
      const lum = Math.max(0.45, Math.min(1.25, (c[i * 3] + c[i * 3 + 1] + c[i * 3 + 2]) * 1.35));
      c[i * 3] = clamp01(bandCol[0] * lum);
      c[i * 3 + 1] = clamp01(bandCol[1] * lum);
      c[i * 3 + 2] = clamp01(bandCol[2] * lum);
    }
  }

  if (opts.mossCap) {
    const mossDeep = hexCol('#3f6e2e');
    const mossSun = hexCol('#7ca644');
    for (let i = 0; i < vCount; i++) {
      const hgt = clamp01((p[i * 3 + 1] - b.min[1]) / H);
      const ny = n[i * 3 + 1];
      const nNoise = Math.sin(p[i * 3] * 3.1 + p[i * 3 + 2] * 2.7) * 0.12;
      const mask = smoothstep(0.42, 0.78, ny + nNoise) * smoothstep(0.18, 0.55, hgt) * opts.mossCap;
      if (mask > 0.01) {
        const mc = mixCol(mossDeep, mossSun, clamp01(ny * 0.6 + hgt * 0.4));
        c[i * 3] = c[i * 3] * (1 - mask) + mc[0] * mask;
        c[i * 3 + 1] = c[i * 3 + 1] * (1 - mask) + mc[1] * mask;
        c[i * 3 + 2] = c[i * 3 + 2] * (1 - mask) + mc[2] * mask;
      }
    }
  }

  if (opts.snowCap) {
    const snowShadow = hexCol('#bfd6ee');
    const snowSun = hexCol('#eef6ff');
    for (let i = 0; i < vCount; i++) {
      const hgt = clamp01((p[i * 3 + 1] - b.min[1]) / H);
      const ny = n[i * 3 + 1];
      const nNoise = Math.sin(p[i * 3] * 2.5 - p[i * 3 + 2] * 2.9) * 0.10;
      const mask = smoothstep(0.36, 0.74, ny + nNoise) * smoothstep(0.14, 0.45, hgt) * opts.snowCap;
      if (mask > 0.01) {
        const sc = mixCol(snowShadow, snowSun, clamp01(ny * 0.7 + hgt * 0.3));
        c[i * 3] = c[i * 3] * (1 - mask) + sc[0] * mask;
        c[i * 3 + 1] = c[i * 3 + 1] * (1 - mask) + sc[1] * mask;
        c[i * 3 + 2] = c[i * 3 + 2] * (1 - mask) + sc[2] * mask;
      }
    }
  }
  return mesh;
}

// ---------------------------------------------------------------------------
// 4. Full glTF 2.0 GLB Reader (Node Hierarchy, Multi-Primitive, Normals & LODs)
// ---------------------------------------------------------------------------
function mat4Identity() {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function mat4Mul(a, b) {
  const out = new Array(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function mat4FromNode(node) {
  if (node.matrix && node.matrix.length === 16) return node.matrix.slice();
  const [tx, ty, tz] = node.translation || [0, 0, 0];
  const [qx, qy, qz, qw] = node.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale || [1, 1, 1];
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

function transformPoint(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function transformNormal(m, x, y, z) {
  // Inverse-transpose of upper-left 3x3 (exact for non-uniform scale & rotation)
  const a00 = m[0], a01 = m[4], a02 = m[8];
  const a10 = m[1], a11 = m[5], a12 = m[9];
  const a20 = m[2], a21 = m[6], a22 = m[10];
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  const det = a00 * b01 + a01 * b11 + a02 * b21;
  if (Math.abs(det) < 1e-12) return [0, 1, 0];
  const inv = 1 / det;
  // Cofactor matrix (already transposed for inverse-transpose)
  const c00 = b01 * inv, c01 = b11 * inv, c02 = b21 * inv;
  const c10 = (-a22 * a01 + a02 * a21) * inv;
  const c11 = (a22 * a00 - a02 * a20) * inv;
  const c12 = (-a21 * a00 + a01 * a20) * inv;
  const c20 = (a12 * a01 - a02 * a11) * inv;
  const c21 = (-a12 * a00 + a02 * a10) * inv;
  const c22 = (a11 * a00 - a01 * a10) * inv;
  const nx = c00 * x + c01 * y + c02 * z;
  const ny = c10 * x + c11 * y + c12 * z;
  const nz = c20 * x + c21 * y + c22 * z;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/**
 * Authentic `majo-no-tabitabi` per-primitive linear palette tinting for MIT sculpted GLBs.
 * In `majo-no-tabitabi`, `leaves`, `leaves_dark`, `moss`, `cap`, `crystal`, and `Rock_rock`
 * store a greyscale baked AO/value ramp in COLOR_0 so biomes can tint them cleanly.
 */
const SCULPT_PALETTES = {
  broadleaf_a: { leaves: '#69bc46', trunkLift: 0.64 },
  broadleaf_b: { leaves: '#52a63f', trunkLift: 0.64 },
  birch_a: { leaves: '#8fd04e', trunk: '#ece6da', trunkBirch: true },
  cherry_a: { leaves_dark: '#fab4cc', trunkLift: 0.66 },
  cherry_b: { leaves_dark: '#fcc2d6', trunkLift: 0.66 },
  maple_a: { leaves: '#e85a34', trunkLift: 0.66 },
  maple_b: { leaves: '#f29534', trunkLift: 0.66 },
  ginkgo_a: { leaves: '#f7c93e', trunkLift: 0.68 },
  pine_a: { leaves_dark: '#40864d', trunkLift: 0.64 },
  pine_b: { leaves_dark: '#377a49', trunkLift: 0.64 },
  willow_a: { leaves: '#78be52', leaves_dark: '#589c42', trunkLift: 0.66 },
  bamboo_a: { trunk: '#78b549', leaves: '#5ea840' },
  bamboo_b: { trunk: '#70ad43', leaves: '#569f3c' },
  dead_a: { trunkLift: 0.62 },
  dead_b: { trunkLift: 0.62 },
  stump_a: { moss: '#68a844', trunkLift: 0.66 },
  log_a: { moss: '#68a844', cap: '#e6923c', trunkLift: 0.66 },
  log_fallen: { moss: '#68a844', trunkLift: 0.64 },
  log_moss: { moss: '#68a844', cap: '#de783a', trunkLift: 0.64 },
  shroom_a: { cap: '#dc483a' },
  shroom_b: { cap: '#be62ae' },
  shroom_small_a: { cap: '#dc4c3c' },
  shroom_small_b: { cap: '#ec9a40' },
  rock_boulder_a: { Rock_rock: '#c4c0b4' },
  rock_boulder_b: { Rock_rock: '#bebcb2' },
  rock_cobble: { Rock_rock: '#c6c2b6', Moss_none: '#6da848' },
  rock_crag: { Rock_rock: '#b6b8b8', Moss_none: '#639e44' },
  rock_field: { Rock_rock: '#c2beb2', Moss_none: '#6ba647' },
  rock_ledge: { Rock_rock: '#bcbab2', Moss_none: '#649e44' },
  rock_outcrop: { Rock_rock: '#beb8ac' },
  rock_shelf: { Rock_rock: '#c0bcb0', Moss_none: '#68a246' },
  rock_slab: { Rock_rock: '#b8b8b0' },
  rock_split: { Rock_rock: '#c2beb4', Moss_none: '#6aa446' },
  rock_standing: { Rock_rock: '#b8bab8' },
  lm_dolmen: { Stone: '#c4bfb2', Moss: '#6ba648' },
  lm_standing_a: { Stone: '#c0bcb0' },
  lm_standing_b: { Stone: '#bcb8ac' },
  crystal_spire: { crystal: '#72dcff', rock: '#989da6' },
  crystal_cluster_a: { crystal: '#72dcff', rock: '#989da6' },
  crystal_cluster_b: { crystal: '#bc82ff', rock: '#9597a4' },
  crystal_cluster_c: { crystal: '#ffb05a', rock: '#9c989b' },
  crystal_vein: { crystal: '#6ce4bc', rock: '#969ca4' },
  bonfire: { trunkLift: 0.68 },
  barrel: { trunkLift: 0.72 },
  handcart: { trunkLift: 0.70 },
  rowboat: { trunkLift: 0.70 },
};

function readGlbAllMeshes(filePath, primPalette = null) {
  const buf = fs.readFileSync(filePath);
  if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error(`Not a GLB file: ${filePath}`);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binOff = 20 + jsonLen + 8;

  const readAccessor = (idx) => {
    const acc = gltf.accessors[idx];
    const bv = gltf.bufferViews[acc.bufferView];
    const byteOff = binOff + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const numComp = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type];
    const stride = bv.byteStride || 0;
    const compSize = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[acc.componentType];
    const step = stride || numComp * compSize;
    const out = new Float32Array(acc.count * numComp);
    for (let i = 0; i < acc.count; i++) {
      const base = byteOff + i * step;
      for (let c = 0; c < numComp; c++) {
        const o = base + c * compSize;
        let val;
        if (acc.componentType === 5126) val = buf.readFloatLE(o);
        else if (acc.componentType === 5123) val = acc.normalized ? buf.readUInt16LE(o) / 65535 : buf.readUInt16LE(o);
        else if (acc.componentType === 5121) val = acc.normalized ? buf.readUInt8(o) / 255 : buf.readUInt8(o);
        else if (acc.componentType === 5125) val = buf.readUInt32LE(o);
        else if (acc.componentType === 5122) val = acc.normalized ? Math.max(-1, buf.readInt16LE(o) / 32767) : buf.readInt16LE(o);
        else if (acc.componentType === 5120) val = acc.normalized ? Math.max(-1, buf.readInt8(o) / 127) : buf.readInt8(o);
        else val = 0;
        out[i * numComp + c] = val;
      }
    }
    return { data: out, numComp, count: acc.count };
  };

  // Compute world matrix for every node in the default scene
  const nodeWorlds = new Array((gltf.nodes || []).length).fill(null);
  const visit = (ni, parentM) => {
    const node = gltf.nodes[ni];
    const world = mat4Mul(parentM, mat4FromNode(node));
    nodeWorlds[ni] = world;
    if (node.children) for (const ci of node.children) visit(ci, world);
  };
  const scene = (gltf.scenes || [])[gltf.scene ?? 0];
  if (scene && scene.nodes) {
    for (const rootIdx of scene.nodes) visit(rootIdx, mat4Identity());
  }

  // Find world matrix for each mesh index
  const meshWorld = new Map();
  (gltf.nodes || []).forEach((n, ni) => {
    if (n.mesh !== undefined && !meshWorld.has(n.mesh)) {
      meshWorld.set(n.mesh, nodeWorlds[ni] || mat4FromNode(n));
    }
  });

  const out = [];
  (gltf.meshes || []).forEach((gm, mi) => {
    const world = meshWorld.get(mi) || mat4Identity();
    const det3 =
      world[0] * (world[5] * world[10] - world[6] * world[9]) -
      world[4] * (world[1] * world[10] - world[2] * world[9]) +
      world[8] * (world[1] * world[6] - world[2] * world[5]);
    const negScale = det3 < 0;
    const parts = [];
    for (const prim of gm.primitives) {
      const posAcc = readAccessor(prim.attributes.POSITION);
      const nrmAcc = prim.attributes.NORMAL !== undefined ? readAccessor(prim.attributes.NORMAL) : null;
      const colAcc = prim.attributes.COLOR_0 !== undefined ? readAccessor(prim.attributes.COLOR_0) : null;
      const idxAcc = prim.indices !== undefined ? readAccessor(prim.indices) : null;
      const mat = prim.material !== undefined ? (gltf.materials || [])[prim.material] : null;
      const matName = mat?.name || '';
      const bc = mat?.pbrMetallicRoughness?.baseColorFactor || [1, 1, 1, 1];
      const tintHex = primPalette && typeof primPalette[matName] === 'string' ? primPalette[matName] : null;
      const tintCol = tintHex ? hexCol(tintHex) : null;
      const trunkLift = primPalette?.trunkLift || 0;
      const isBirchTrunk = Boolean(primPalette?.trunkBirch && matName === 'trunk');
      const isStoneMat = matName === 'Rock_rock' || matName === 'Stone' || matName === 'rock';

      // Pre-scan luminance range for tinted primitives so dark-baked assets (e.g. rock_boulder_a)
      // normalize cleanly onto the same sunlit AO curve as bright-baked assets (e.g. rock_field).
      let minV = Infinity;
      let maxV = -Infinity;
      if (tintCol && colAcc) {
        const nc = colAcc.numComp;
        for (let i = 0; i < posAcc.count; i++) {
          const vl = (clamp01(colAcc.data[i * nc] * bc[0]) + clamp01(colAcc.data[i * nc + 1] * bc[1]) + clamp01(colAcc.data[i * nc + 2] * bc[2])) / 3;
          if (vl < minV) minV = vl;
          if (vl > maxV) maxV = vl;
        }
      }
      const vSpan = maxV - minV;

      const positions = new Float32Array(posAcc.count * 3);
      const normals = nrmAcc ? new Float32Array(posAcc.count * 3) : null;
      const colors = new Float32Array(posAcc.count * 3);
      for (let i = 0; i < posAcc.count; i++) {
        const [px, py, pz] = transformPoint(world, posAcc.data[i * 3], posAcc.data[i * 3 + 1], posAcc.data[i * 3 + 2]);
        positions[i * 3] = px;
        positions[i * 3 + 1] = py;
        positions[i * 3 + 2] = pz;
        if (nrmAcc && normals) {
          const [nx, ny, nz] = transformNormal(world, nrmAcc.data[i * 3], nrmAcc.data[i * 3 + 1], nrmAcc.data[i * 3 + 2]);
          normals[i * 3] = nx;
          normals[i * 3 + 1] = ny;
          normals[i * 3 + 2] = nz;
        }
        let r, g, b2;
        if (colAcc) {
          const nc = colAcc.numComp;
          r = clamp01(colAcc.data[i * nc] * bc[0]);
          g = clamp01(colAcc.data[i * nc + 1] * bc[1]);
          b2 = clamp01(colAcc.data[i * nc + 2] * bc[2]);
        } else {
          r = clamp01(bc[0]);
          g = clamp01(bc[1]);
          b2 = clamp01(bc[2]);
        }

        if (isBirchTrunk) {
          // Preserve crisp silver-white birch bark + dark lenticel stripes
          const v = Math.pow(Math.max(0.001, (r + g + b2) / 3), 0.42);
          const stripe = smoothstep(0.28, 0.56, v);
          const c = mixCol(hexCol('#3f3b36'), hexCol('#efe9de'), stripe);
          r = c[0]; g = c[1]; b2 = c[2];
        } else if (tintCol) {
          // Recover normalized authored AO ramp and multiply by calibrated species/stone tint
          const vLin = Math.max(0.001, (r + g + b2) / 3);
          const normV = colAcc && vSpan > 0.015 ? clamp01((vLin - minV) / vSpan) : 0.65;
          const ramp = isStoneMat
            ? 0.58 + 0.52 * Math.pow(normV, 0.78)
            : 0.44 + 0.68 * Math.pow(normV, 0.72);
          r = clamp01(tintCol[0] * ramp);
          g = clamp01(tintCol[1] * ramp);
          b2 = clamp01(tintCol[2] * ramp);
        } else if (trunkLift > 0) {
          // Brighten overly dark linear wood/bark so trunks read warm in midday sun
          r = clamp01(Math.pow(r, trunkLift));
          g = clamp01(Math.pow(g, trunkLift));
          b2 = clamp01(Math.pow(b2, trunkLift));
        }

        colors[i * 3] = r;
        colors[i * 3 + 1] = g;
        colors[i * 3 + 2] = b2;
      }
      let indices;
      if (idxAcc) {
        indices = new Uint32Array(idxAcc.count);
        for (let i = 0; i < idxAcc.count; i++) indices[i] = idxAcc.data[i];
      } else {
        indices = new Uint32Array(posAcc.count);
        for (let i = 0; i < posAcc.count; i++) indices[i] = i;
      }
      if (negScale) {
        for (let i = 0; i < indices.length; i += 3) {
          const tmp = indices[i + 1];
          indices[i + 1] = indices[i + 2];
          indices[i + 2] = tmp;
        }
      }
      parts.push(createMesh(positions, colors, indices, normals));
    }
    const merged = parts.length === 1 ? parts[0] : mergeMeshes(parts);
    out.push({ name: gm.name || `mesh_${mi}`, mesh: merged, tris: merged.indices.length / 3 });
  });
  return out;
}

/**
 * Loads a MIT sculpted GLB from `models/majo_sculpt/` and selects the optimal
 * near/far LOD pair (uses full LOD0 up to 6200 tris so sculpted SDF trees and
 * hero props keep their crisp multi-thousand-triangle silhouette, paired with LOD1 far).
 */
function loadSculptPair(fileBase, opts = {}) {
  const list = readGlbAllMeshes(path.join(SCULPT_DIR, `${fileBase}.glb`), SCULPT_PALETTES[fileBase] || null);
  const lod0 = list.find((m) => /_LOD0$/i.test(m.name)) || list[0];
  const lod1 = list.find((m) => /_LOD1$/i.test(m.name)) || null;
  const lod2 = list.find((m) => /_LOD2$/i.test(m.name)) || null;

  let near, far;
  if (lod0.tris > 6200 && lod1) {
    near = cloneMesh(lod1.mesh);
    far = lod2 ? cloneMesh(lod2.mesh) : makeLod(near, 0.30);
  } else {
    near = cloneMesh(lod0.mesh);
    far = lod1 ? cloneMesh(lod1.mesh) : makeLod(near, 0.30);
  }

  const applyTransform = (m) => {
    if (opts.flipX) scaleMesh(m, -1, 1, 1);
    if (opts.h) scaleToHeight(m, opts.h, true);
    else groundMesh(m, true);
    if (opts.wide) scaleMesh(m, opts.wide, 1, opts.wide);
    applyStyleFinish(m, opts);
    return m;
  };
  applyTransform(near);
  applyTransform(far);
  // Ensure far LOD never exceeds near tris
  if (far.indices.length > near.indices.length) far = makeLod(near, 0.32);
  return { near, far };
}

/**
 * Smooths vertex normals across coincident multi-material seam edges (e.g. belly/leg
 * material splits on refined animals) while preserving crisp corners below `cosThresh`.
 */
function weldSeamNormals(mesh, cosThresh = 0.2) {
  const b = meshBounds(mesh);
  const span = Math.max(b.size[0], b.size[1], b.size[2], 1e-4);
  const eps = span * 1.2e-3;
  const inv = 1 / eps;
  const p = mesh.positions;
  const n = mesh.normals;
  if (!n) return mesh;
  const vCount = p.length / 3;
  const buckets = new Map();
  for (let i = 0; i < vCount; i++) {
    const k = `${Math.round(p[i * 3] * inv)},${Math.round(p[i * 3 + 1] * inv)},${Math.round(p[i * 3 + 2] * inv)}`;
    let arr = buckets.get(k);
    if (!arr) { arr = []; buckets.set(k, arr); }
    arr.push(i);
  }
  const out = new Float32Array(n);
  for (const verts of buckets.values()) {
    if (verts.length < 2) continue;
    for (let a = 0; a < verts.length; a++) {
      const ia = verts[a] * 3;
      const ax = n[ia], ay = n[ia + 1], az = n[ia + 2];
      let sx = ax, sy = ay, sz = az;
      for (let c = 0; c < verts.length; c++) {
        if (a === c) continue;
        const ic = verts[c] * 3;
        const dot = ax * n[ic] + ay * n[ic + 1] + az * n[ic + 2];
        if (dot >= cosThresh) {
          sx += n[ic]; sy += n[ic + 1]; sz += n[ic + 2];
        }
      }
      const l = Math.hypot(sx, sy, sz) || 1;
      out[ia] = sx / l; out[ia + 1] = sy / l; out[ia + 2] = sz / l;
    }
  }
  mesh.normals = out;
  return mesh;
}

function loadRefined(fileBase, opts = {}) {
  const list = readGlbAllMeshes(path.join(REFINED_DIR, `${fileBase}.glb`));
  const near = cloneMesh(list[0].mesh);
  weldSeamNormals(near, 0.15);
  if (opts.flipX) scaleMesh(near, -1, 1, 1);
  if (opts.h) scaleToHeight(near, opts.h, true);
  else groundMesh(near, true);
  applyStyleFinish(near, opts);
  return { near, far: makeLod(near, 0.32) };
}

function loadRefinedCc0(fileBase, opts = {}) {
  const list = readGlbAllMeshes(path.join(CC0_DIR, `${fileBase}.glb`));
  let near = cloneMesh(list[0].mesh);
  for (let s = 0; s < (opts.subdiv || 1); s++) {
    near = subdivideMidpoint(near, 0.24);
  }
  near = computeCreaseNormals(near, opts.crease ?? 50);
  if (opts.h) scaleToHeight(near, opts.h, true);
  else groundMesh(near, true);
  bakeVertexShading(near, { ground: true, groundStrength: 0.20, sunLift: 0.08 });
  applyStyleFinish(near, opts);
  return { near, far: makeLod(near, 0.30) };
}

// ---------------------------------------------------------------------------
// 5. Color- & Normal-Preserving Spatial Vertex Clustering LOD Decimator
// ---------------------------------------------------------------------------
function clusterDecimate(mesh, gridDiv) {
  const b = meshBounds(mesh);
  const span = Math.max(b.size[0], b.size[1], b.size[2], 1e-4);
  const cell = span / gridDiv;
  const invCell = 1 / cell;
  const vCount = mesh.positions.length / 3;

  const cellMap = new Map();
  const vertToCluster = new Int32Array(vCount);
  const sumPos = [];
  const sumNrm = [];
  const sumCol = [];
  const counts = [];

  for (let i = 0; i < vCount; i++) {
    const x = mesh.positions[i * 3];
    const y = mesh.positions[i * 3 + 1];
    const z = mesh.positions[i * 3 + 2];
    const gx = Math.floor((x - b.min[0]) * invCell);
    const gy = Math.floor((y - b.min[1]) * invCell);
    const gz = Math.floor((z - b.min[2]) * invCell);
    const key = `${gx},${gy},${gz}`;
    let cid = cellMap.get(key);
    if (cid === undefined) {
      cid = counts.length;
      cellMap.set(key, cid);
      sumPos.push(0, 0, 0);
      sumNrm.push(0, 0, 0);
      sumCol.push(0, 0, 0);
      counts.push(0);
    }
    vertToCluster[i] = cid;
    sumPos[cid * 3] += x;
    sumPos[cid * 3 + 1] += y;
    sumPos[cid * 3 + 2] += z;
    sumNrm[cid * 3] += mesh.normals[i * 3];
    sumNrm[cid * 3 + 1] += mesh.normals[i * 3 + 1];
    sumNrm[cid * 3 + 2] += mesh.normals[i * 3 + 2];
    sumCol[cid * 3] += mesh.colors[i * 3];
    sumCol[cid * 3 + 1] += mesh.colors[i * 3 + 1];
    sumCol[cid * 3 + 2] += mesh.colors[i * 3 + 2];
    counts[cid]++;
  }

  const outIdx = [];
  const seenTri = new Set();
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = vertToCluster[mesh.indices[i]];
    const b2 = vertToCluster[mesh.indices[i + 1]];
    const c = vertToCluster[mesh.indices[i + 2]];
    if (a === b2 || b2 === c || c === a) continue;
    const k = a < b2 && a < c ? `${a},${b2},${c}` : b2 < c ? `${b2},${c},${a}` : `${c},${a},${b2}`;
    if (seenTri.has(k)) continue;
    seenTri.add(k);
    outIdx.push(a, b2, c);
  }
  if (outIdx.length < 12) return null;

  const remap = new Int32Array(counts.length).fill(-1);
  const newPos = [];
  const newNrm = [];
  const newCol = [];
  let nextId = 0;
  for (let i = 0; i < outIdx.length; i++) {
    const old = outIdx[i];
    if (remap[old] === -1) {
      remap[old] = nextId++;
      const inv = 1 / counts[old];
      newPos.push(sumPos[old * 3] * inv, sumPos[old * 3 + 1] * inv, sumPos[old * 3 + 2] * inv);
      const nx = sumNrm[old * 3], ny = sumNrm[old * 3 + 1], nz = sumNrm[old * 3 + 2];
      const nlen = Math.hypot(nx, ny, nz) || 1;
      newNrm.push(nx / nlen, ny / nlen, nz / nlen);
      newCol.push(sumCol[old * 3] * inv, sumCol[old * 3 + 1] * inv, sumCol[old * 3 + 2] * inv);
    }
    outIdx[i] = remap[old];
  }
  return createMesh(newPos, newCol, outIdx, newNrm);
}

function makeLod(mesh, ratio = 0.28) {
  const nearTris = mesh.indices.length / 3;
  if (nearTris <= 28) return cloneMesh(mesh);
  const targetTris = Math.max(10, Math.round(nearTris * ratio));
  let lo = 3, hi = 64, best = null, bestErr = Infinity;
  for (let iter = 0; iter < 8; iter++) {
    const mid = Math.round((lo + hi) * 0.5);
    const cand = clusterDecimate(mesh, mid);
    if (!cand) { lo = mid + 1; continue; }
    const t = cand.indices.length / 3;
    if (t <= nearTris) {
      const err = Math.abs(t - targetTris);
      if (err < bestErr) { bestErr = err; best = cand; }
    }
    if (t > targetTris) hi = mid - 1;
    else lo = mid + 1;
  }
  return best || cloneMesh(mesh);
}

// ---------------------------------------------------------------------------
// 6. Procedural High-Craft Sculpting Builder (Smooth/Spherical/Crease Normals)
// ---------------------------------------------------------------------------
class Builder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.idx = [];
  }

  addVert(x, y, z, col, nrm = null) {
    const id = this.pos.length / 3;
    this.pos.push(x, y, z);
    this.col.push(clamp01(col[0]), clamp01(col[1]), clamp01(col[2]));
    if (nrm) this.nrm.push(nrm[0], nrm[1], nrm[2]);
    else this.nrm.push(0, 1, 0);
    return id;
  }

  addTri(a, b, c) {
    this.idx.push(a, b, c);
  }

  addQuad(a, b, c, d) {
    this.idx.push(a, b, c, a, c, d);
  }

  /**
   * Loft rows of [x, y, z, col, optNrm] in Y-up coordinates.
   */
  loft(rows, closed = true, capBottom = null, capTop = null) {
    const ringIds = rows.map((row) => row.map((v) => this.addVert(v[0], v[1], v[2], v[3], v[4] || null)));
    const nCols = rows[0].length;
    for (let r = 0; r < rows.length - 1; r++) {
      const a = ringIds[r];
      const b = ringIds[r + 1];
      const count = closed ? nCols : nCols - 1;
      for (let j = 0; j < count; j++) {
        const jn = (j + 1) % nCols;
        this.addQuad(a[j], a[jn], b[jn], b[j]);
      }
    }
    if (capBottom && closed) {
      const cid = this.addVert(capBottom[0], capBottom[1], capBottom[2], capBottom[3], [0, -1, 0]);
      const bot = ringIds[0];
      for (let j = 0; j < nCols; j++) this.addTri(cid, bot[(j + 1) % nCols], bot[j]);
    }
    if (capTop && closed) {
      const cid = this.addVert(capTop[0], capTop[1], capTop[2], capTop[3], [0, 1, 0]);
      const top = ringIds[ringIds.length - 1];
      for (let j = 0; j < nCols; j++) this.addTri(cid, top[j], top[(j + 1) % nCols]);
    }
  }

  /**
   * Smooth parallel-transport (Bishop frame) tube along Y-up control points.
   * Optional fluteFn(angle, t) adds organic ribs/rings (cacti, ringed palm trunks, bark).
   */
  addTube(pts, segs, colorFn, capEnds = true, fluteFn = null) {
    const nPts = pts.length;
    const rows = [];
    let prevT = null;
    let prevB = null;
    for (let i = 0; i < nPts; i++) {
      const p = pts[i];
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(nPts - 1, i + 1)];
      let tx = next[0] - prev[0], ty = next[1] - prev[1], tz = next[2] - prev[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;

      let bx, by, bz;
      if (!prevT) {
        let upx = 0, upy = 1, upz = 0;
        if (Math.abs(ty) > 0.92) { upx = 1; upy = 0; upz = 0; }
        bx = ty * upz - tz * upy;
        by = tz * upx - tx * upz;
        bz = tx * upy - ty * upx;
      } else {
        const dot = prevB[0] * tx + prevB[1] * ty + prevB[2] * tz;
        bx = prevB[0] - dot * tx;
        by = prevB[1] - dot * ty;
        bz = prevB[2] - dot * tz;
      }
      const bl = Math.hypot(bx, by, bz) || 1;
      bx /= bl; by /= bl; bz /= bl;
      prevT = [tx, ty, tz];
      prevB = [bx, by, bz];
      const nx = ty * bz - tz * by;
      const ny = tz * bx - tx * bz;
      const nz = tx * by - ty * bx;

      const t = i / Math.max(1, nPts - 1);
      const rBase = p[3];
      const row = [];
      for (let j = 0; j < segs; j++) {
        const a = (j / segs) * TAU;
        const r = fluteFn ? rBase * fluteFn(a, t) : rBase;
        const ca = Math.cos(a), sa = Math.sin(a);
        const rx = (bx * ca + nx * sa);
        const ry = (by * ca + ny * sa);
        const rz = (bz * ca + nz * sa);
        const vx = p[0] + rx * r;
        const vy = p[1] + ry * r;
        const vz = p[2] + rz * r;
        row.push([vx, vy, vz, colorFn(t, j, vx, vy, vz, a), [rx, ry, rz]]);
      }
      rows.push(row);
    }
    const p0 = pts[0], p1 = pts[nPts - 1];
    this.loft(
      rows,
      true,
      capEnds ? [p0[0], p0[1], p0[2], colorFn(0, 0, p0[0], p0[1], p0[2], 0)] : null,
      capEnds ? [p1[0], p1[1], p1[2], colorFn(1, 0, p1[0], p1[1], p1[2], 0)] : null,
    );
  }

  /**
   * Smooth organic puff / cloud-lobe sphere with optional spherical outward normals
   * (essential for Ghibli bush & foliage canopy clusters).
   */
  addOrganicPuff(cx, cy, cz, rx, ry, rz, latSegs, lonSegs, colorFn, deformFn = null, sphericalCenter = null) {
    const rings = [];
    for (let i = 1; i < latSegs; i++) {
      const phi = (i / latSegs) * Math.PI;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      const row = [];
      for (let j = 0; j < lonSegs; j++) {
        const theta = (j / lonSegs) * TAU;
        const dx = sinP * Math.cos(theta);
        const dy = cosP;
        const dz = sinP * Math.sin(theta);
        const k = deformFn ? deformFn(dx, dy, dz) : 1.0;
        const vx = cx + dx * rx * k;
        const vy = cy + dy * ry * k;
        const vz = cz + dz * rz * k;
        let nx = dx, ny = dy, nz = dz;
        if (sphericalCenter) {
          nx = vx - sphericalCenter[0];
          ny = (vy - sphericalCenter[1]) * 1.15 + 0.18;
          nz = vz - sphericalCenter[2];
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl; ny /= nl; nz /= nl;
        }
        row.push([vx, vy, vz, colorFn(dx, dy, dz, vx, vy, vz), [nx, ny, nz]]);
      }
      rings.push(row);
    }
    const topK = deformFn ? deformFn(0, 1, 0) : 1.0;
    const botK = deformFn ? deformFn(0, -1, 0) : 1.0;
    const topPos = [cx, cy + ry * topK, cz];
    const botPos = [cx, cy - ry * botK, cz];
    const topId = this.addVert(topPos[0], topPos[1], topPos[2], colorFn(0, 1, 0, ...topPos), [0, 1, 0]);
    const botId = this.addVert(botPos[0], botPos[1], botPos[2], colorFn(0, -1, 0, ...botPos), [0, -1, 0]);

    const ringIds = rings.map((r) => r.map((v) => this.addVert(v[0], v[1], v[2], v[3], v[4])));
    for (let r = 0; r < ringIds.length - 1; r++) {
      for (let j = 0; j < lonSegs; j++) {
        const jn = (j + 1) % lonSegs;
        this.addQuad(ringIds[r][j], ringIds[r][jn], ringIds[r + 1][jn], ringIds[r + 1][j]);
      }
    }
    for (let j = 0; j < lonSegs; j++) {
      const jn = (j + 1) % lonSegs;
      this.addTri(topId, ringIds[0][jn], ringIds[0][j]);
      this.addTri(botId, ringIds[ringIds.length - 1][j], ringIds[ringIds.length - 1][jn]);
    }
  }

  /**
   * Curved tapered ribbon blade (grass, fern pinna, palm leaflet, flower leaf).
   */
  addCurvedBlade({ x = 0, y = 0, z = 0, yaw = 0, lean = 0.35, droop = 0.45, length = 0.65, width = 0.08, segs = 5, colBase, colTip, normalUpBias = 0.55 }) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const px = -sy, pz = cy; // side vector
    const ids = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const dist = length * (t * Math.sin(lean) + t * t * droop * 0.6);
      const h = length * (t * Math.cos(lean) - t * t * droop * 0.55);
      const w = width * Math.sin(Math.pow(1 - t, 0.72) * Math.PI * 0.5) * (0.25 + 0.75 * (1 - t * 0.75));
      const c = mixCol(colBase, colTip, Math.pow(t, 0.85));
      // Smooth upward-biased normal so blades catch sunlight like painterly grass
      let nx = cy * (0.4 + 0.4 * t), ny = normalUpBias + 0.45 * t, nz = sy * (0.4 + 0.4 * t);
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      const cx2 = x + cy * dist;
      const cy2 = y + h;
      const cz2 = z + sy * dist;
      if (i === segs) {
        ids.push([this.addVert(cx2, cy2, cz2, colTip, [nx, ny, nz])]);
      } else {
        const lId = this.addVert(cx2 - px * w, cy2, cz2 - pz * w, c, [nx, ny, nz]);
        const rId = this.addVert(cx2 + px * w, cy2, cz2 + pz * w, c, [nx, ny, nz]);
        ids.push([lId, rId]);
      }
    }
    for (let i = 0; i < segs - 1; i++) {
      this.addQuad(ids[i][0], ids[i][1], ids[i + 1][1], ids[i + 1][0]);
    }
    this.addTri(ids[segs - 1][0], ids[segs - 1][1], ids[segs][0]);
  }

  build(keepAuthoredNormals = false, creaseDeg = null) {
    const m = createMesh(this.pos, this.col, this.idx, keepAuthoredNormals ? this.nrm : null);
    if (creaseDeg !== null && !keepAuthoredNormals) {
      return computeCreaseNormals(m, creaseDeg);
    }
    return m;
  }
}

// ---------------------------------------------------------------------------
// 6b. Watertight Chiseled Solid Rocks (Zero Fissures / Zero Open Seams)
// ---------------------------------------------------------------------------
function sculptSolidRock(opts = {}) {
  const {
    seed = 17,
    h = 1.3,
    rx = 1.2,
    ry = 0.9,
    rz = 1.05,
    style = 'granite',
    mossCap = 0,
    snowCap = 0,
    planes = 9,
  } = opts;

  const palettes = {
    granite: { dark: hexCol('#62686c'), mid: hexCol('#9fa5a2'), light: hexCol('#cbc8bc') },
    warmstone: { dark: hexCol('#6e665c'), mid: hexCol('#aba193'), light: hexCol('#d4cab9') },
    slate: { dark: hexCol('#545e68'), mid: hexCol('#8c96a0'), light: hexCol('#b9c3cc') },
    sandstone: { dark: hexCol('#8a4e32'), mid: hexCol('#c47c4c'), light: hexCol('#e4b078') },
    basalt: { dark: hexCol('#34373e'), mid: hexCol('#50545d'), light: hexCol('#72767e') },
  };
  const pal = palettes[style] || palettes.granite;
  const mossDark = hexCol('#3c7232');
  const mossBright = hexCol('#7db84e');
  const snowCol = hexCol('#f0f6fc');

  // Build watertight subdivided icosphere (subdiv=2 => 320 tris, 100% closed manifold)
  const phi = (1 + Math.sqrt(5)) / 2;
  let verts = [
    [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
    [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
    [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1],
  ].map((v) => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l];
  });
  let tris = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let s = 0; s < 2; s++) {
    const midMap = new Map();
    const mid = (a, b) => {
      const k = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (midMap.has(k)) return midMap.get(k);
      const va = verts[a], vb = verts[b];
      const x = va[0] + vb[0], y = va[1] + vb[1], z = va[2] + vb[2];
      const l = Math.hypot(x, y, z) || 1;
      const idx = verts.length;
      verts.push([x / l, y / l, z / l]);
      midMap.set(k, idx);
      return idx;
    };
    const next = [];
    for (const [a, b, c] of tris) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    tris = next;
  }

  // Deterministic cleavage planes to chisel stylized Ghibli rock facets
  const cuts = [];
  for (let i = 0; i < planes; i++) {
    const u = hash1(seed * 13 + i * 7.3) * TAU;
    const v = hash1(seed * 29 + i * 11.7) * 1.7 - 0.55;
    const cv = Math.cos(v);
    cuts.push({
      nx: Math.cos(u) * cv,
      ny: Math.sin(v),
      nz: Math.sin(u) * cv,
      dist: 0.72 + hash1(seed * 41 + i * 5.1) * 0.24,
    });
  }

  const deformed = verts.map((v) => {
    let r = 1.0;
    // Soft-min planar chiseling: creates crisp natural rock faces with zero gaps
    for (const c of cuts) {
      const proj = v[0] * c.nx + v[1] * c.ny + v[2] * c.nz;
      if (proj > 0.15) {
        const limit = c.dist / Math.max(0.2, proj);
        if (limit < r) r = r * 0.28 + limit * 0.72;
      }
    }
    // Gentle organic macro lumps (never self-intersecting)
    const n1 = Math.sin(v[0] * 3.1 + seed) * Math.cos(v[1] * 2.7 - seed * 0.5) * Math.sin(v[2] * 3.3 + seed * 0.3);
    const n2 = Math.cos(v[0] * 5.7 - v[2] * 4.9 + seed * 1.7) * 0.045;
    r *= 0.94 + n1 * 0.11 + n2;
    let x = v[0] * rx * r;
    let y = v[1] * ry * r;
    let z = v[2] * rz * r;
    // Flatten underside softly so boulder sits solidly into terrain
    if (y < -ry * 0.42) y = -ry * 0.42 + (y + ry * 0.42) * 0.22;
    return [x, y, z];
  });

  // Compute vertex normals for shading & cap placement
  const vNorms = Array.from({ length: deformed.length }, () => [0, 0, 0]);
  for (const [a, b, c] of tris) {
    const p0 = deformed[a], p1 = deformed[b], p2 = deformed[c];
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    vNorms[a][0] += nx; vNorms[a][1] += ny; vNorms[a][2] += nz;
    vNorms[b][0] += nx; vNorms[b][1] += ny; vNorms[b][2] += nz;
    vNorms[c][0] += nx; vNorms[c][1] += ny; vNorms[c][2] += nz;
  }

  let minY = Infinity, maxY = -Infinity;
  for (const p of deformed) {
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const spanY = Math.max(0.01, maxY - minY);
  const scale = h / spanY;

  const pos = [];
  const col = [];
  const idx = [];
  for (let i = 0; i < deformed.length; i++) {
    const p = deformed[i];
    const x = p[0] * scale;
    const y = (p[1] - minY) * scale;
    const z = p[2] * scale;
    pos.push(x, y, z);

    const nm = vNorms[i];
    const nl = Math.hypot(nm[0], nm[1], nm[2]) || 1;
    const ny = nm[1] / nl;
    const ht = clamp01((p[1] - minY) / spanY);
    const strata = style === 'sandstone' ? Math.sin(ht * 18 + seed) * 0.5 + 0.5 : 0;

    let c = mixCol(pal.dark, pal.mid, clamp01(ht * 0.72 + ny * 0.35 + 0.15));
    c = mixCol(c, pal.light, clamp01(ny * 0.55 + ht * 0.35 - 0.18));
    if (style === 'sandstone') {
      c = mixCol(c, pal.dark, strata * 0.28);
    }
    if (mossCap > 0 && ny > 0.34 && ht > 0.32) {
      const mk = clamp01((ny - 0.34) * 2.4) * clamp01((ht - 0.32) * 2.2) * mossCap;
      c = mixCol(c, mixCol(mossDark, mossBright, clamp01(ht * 0.8 + ny * 0.3)), mk);
    }
    if (snowCap > 0 && ny > 0.38 && ht > 0.36) {
      const sk = clamp01((ny - 0.38) * 2.6) * clamp01((ht - 0.36) * 2.4) * snowCap;
      c = mixCol(c, snowCol, sk);
    }
    // Ground contact AO
    const ao = 0.72 + 0.28 * clamp01(ht * 2.4);
    col.push(clamp01(c[0] * ao), clamp01(c[1] * ao), clamp01(c[2] * ao));
  }
  for (const [a, b, c] of tris) idx.push(a, b, c);
  const mesh = createMesh(pos, col, idx);
  return computeCreaseNormals(mesh, 46);
}

/**
 * Watertight chiseled monolithic natural stone arch (zero split shards or gaps).
 * Built as a continuous lofted rocky bridge sweeping cleanly from one solid footed
 * pillar over the span to the other, with organic chiseled facets and mossy crown.
 */
function sculptRockArch(opts = {}) {
  const { seed = 263, h = 4.8, mossCap = 0.58 } = opts;
  const b = new Builder();
  const dark = hexCol('#5d6268');
  const mid = hexCol('#969c9a');
  const light = hexCol('#c6c3b6');
  const mossDark = hexCol('#3c7232');
  const mossBright = hexCol('#7db84e');

  const steps = 24;
  const ringSegs = 14;
  const halfSpan = h * 0.66;
  const archH = h * 0.90;
  const rows = [];

  for (let i = 0; i <= steps; i++) {
    const u = i / steps; // 0 = left foot, 0.5 = keystone crown, 1 = right foot
    const ang = u * Math.PI;
    const cx = -Math.cos(ang) * halfSpan;
    const cy = Math.sin(ang) * archH;
    const cz = Math.sin(ang * 2) * 0.14;

    // Tangent along arch curve
    let tx = Math.sin(ang) * halfSpan;
    let ty = Math.cos(ang) * archH;
    let tz = Math.cos(ang * 2) * 0.28;
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;

    // Outward normal in XY plane + binormal along Z
    const nx = ty, ny = -tx, nz = 0;
    const bx = 0, by = 0, bz = 1;

    // Flared solid rock feet tapering organically toward the keystone bridge
    const footFlare = 1 + 0.62 * Math.pow(Math.abs(u - 0.5) * 2, 2.2);
    const radXY = h * 0.145 * footFlare;
    const radZ = h * 0.165 * footFlare;

    const row = [];
    for (let j = 0; j < ringSegs; j++) {
      const a = (j / ringSegs) * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      // Faceted stone displacement (continuous in both u and angle — zero seams!)
      const facet =
        1.0 +
        0.13 * Math.cos(a * 3 + u * 7.5 + seed) +
        0.08 * Math.sin(a * 5 - u * 11.2 + seed * 0.7) +
        0.05 * Math.cos(u * 14 + a * 2);
      const lx = ca * radXY * facet;
      const lz = sa * radZ * facet;
      let vx = cx + nx * lx + bx * lz;
      let vy = cy + ny * lx + by * lz;
      let vz = cz + nz * lx + bz * lz;
      if (i === 0 || i === steps) vy = Math.min(vy, 0);
      if (vy < 0) vy = 0;

      // Outward radial approx normal for shading & moss placement
      let rnx = nx * ca + bx * sa;
      let rny = ny * ca + by * sa;
      let rnz = nz * ca + bz * sa;
      const rnl = Math.hypot(rnx, rny, rnz) || 1;
      rnx /= rnl; rny /= rnl; rnz /= rnl;

      const ht = clamp01(vy / h);
      let c = mixCol(dark, mid, clamp01(ht * 0.65 + rny * 0.35 + 0.18));
      c = mixCol(c, light, clamp01(rny * 0.55 + ht * 0.35 - 0.2));
      if (mossCap > 0 && rny > 0.36 && ht > 0.35) {
        const mk = clamp01((rny - 0.36) * 2.2) * clamp01((ht - 0.35) * 2.0) * mossCap;
        c = mixCol(c, mixCol(mossDark, mossBright, clamp01(ht * 0.7 + rny * 0.3)), mk);
      }
      const ao = 0.74 + 0.26 * clamp01(ht * 2.5);
      row.push([vx, vy, vz, [clamp01(c[0] * ao), clamp01(c[1] * ao), clamp01(c[2] * ao)]]);
    }
    rows.push(row);
  }
  b.loft(rows, true, [-halfSpan, 0, 0, dark], [halfSpan, 0, 0, dark]);
  const m = b.build(false, 48);
  return scaleToHeight(m, h, true);
}

function sculptVolcanoRock(targetH = 1.05) {
  const near = sculptSolidRock({ seed: 449, h: targetH, rx: 1.22, ry: 0.94, rz: 1.08, style: 'basalt', planes: 9 });
  const glowB = new Builder();
  const hot = hexCol('#ff8c2b');
  const core = hexCol('#ffe07a');
  const b = meshBounds(near);
  const rx = Math.max(0.14, b.size[0] * 0.20);
  const rz = Math.max(0.14, b.size[2] * 0.20);
  glowB.addOrganicPuff(0, targetH * 0.48, 0, rx, targetH * 0.14, rz, 5, 8, (_dx, dy) => mixCol(hot, core, clamp01(dy * 0.5 + 0.55)));
  return { near, far: makeLod(near, 0.34), glow: glowB.build(false, 75) };
}

// ---------------------------------------------------------------------------
// 7. Ghibli Cloud-Puff Bushes, Wildflowers, Grass, Ferns, Reeds & Crops
// ---------------------------------------------------------------------------
function sculptGhibliBush(variant) {
  const b = new Builder();
  const palettes = {
    a: { deep: hexCol('#244e23'), mid: hexCol('#498834'), sun: hexCol('#8cc04e'), h: 1.05, w: 1.30 },
    b: { deep: hexCol('#1f4828'), mid: hexCol('#3d7c3b'), sun: hexCol('#79b352'), h: 1.18, w: 1.42 },
    c: { deep: hexCol('#2c5322'), mid: hexCol('#5b8f34'), sun: hexCol('#a0c650'), h: 0.92, w: 1.36 },
    d: { deep: hexCol('#365227'), mid: hexCol('#64823a'), sun: hexCol('#9eb556'), h: 1.00, w: 1.24 },
    e: { deep: hexCol('#244832'), mid: hexCol('#447849'), sun: hexCol('#7eb066'), h: 1.12, w: 1.40 },
    berries: { deep: hexCol('#1f4626'), mid: hexCol('#3e7b3a'), sun: hexCol('#7ab352'), h: 1.08, w: 1.35, berries: true },
    snow: { deep: hexCol('#2e5256'), mid: hexCol('#567c7d'), sun: hexCol('#e2f0fa'), h: 1.08, w: 1.34, snow: true },
    desert: { deep: hexCol('#48502c'), mid: hexCol('#747b44'), sun: hexCol('#aba968'), h: 0.95, w: 1.26 },
  };
  const pal = palettes[variant] || palettes.a;
  const seed = variant.split('').reduce((s, ch) => s + ch.charCodeAt(0) * 19, 7);
  const barkDark = hexCol('#4c3626');
  const barkLight = hexCol('#73543b');

  // Woody gnarled base branches peeking from underneath
  for (let s = 0; s < 4; s++) {
    const a = (s / 4) * TAU + hash1(seed + s) * 0.6;
    const pts = [
      [Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05, 0.055],
      [Math.cos(a) * 0.19, 0.22, Math.sin(a) * 0.19, 0.038],
      [Math.cos(a) * 0.34, 0.45, Math.sin(a) * 0.34, 0.022],
    ];
    b.addTube(pts, 5, (t) => mixCol(barkDark, barkLight, t), false);
  }

  // Compact shadowed mossy inner volume (prevents hollow gaps without looking like smooth balloons)
  const wScale = pal.w / 1.34;
  const hScale = pal.h / 1.06;
  const coreNodes = [
    [0.0, 0.44, 0.0, 0.36, 0.30, 0.36],
    [0.24, 0.36, 0.12, 0.26, 0.22, 0.25],
    [-0.22, 0.37, 0.16, 0.26, 0.22, 0.25],
    [0.05, 0.35, -0.24, 0.26, 0.21, 0.25],
  ];
  const center = [0, 0.34 * hScale, 0];
  for (const [cx, cy, cz, rx, ry, rz] of coreNodes) {
    b.addOrganicPuff(
      cx * wScale, cy * hScale, cz * wScale,
      rx * wScale, ry * hScale, rz * wScale,
      5, 7,
      (_dx, dy) => mixCol(pal.deep, pal.mid, clamp01(dy * 0.4 + 0.35)),
      null, center,
    );
  }

  // Helper: adds a sculpted 3-leaflet curved Ghibli foliage sprig pointing outward!
  const addLeafSprig = (ox, oy, oz, dirX, dirY, dirZ, size, tierT, isSnowLeaf = false) => {
    const dl = Math.hypot(dirX, dirY, dirZ) || 1;
    const fx = dirX / dl, fy = dirY / dl, fz = dirZ / dl;
    let sx = -fz, sy = 0, sz = fx;
    const sl = Math.hypot(sx, sy, sz);
    if (sl < 1e-4) { sx = 1; sz = 0; } else { sx /= sl; sz /= sl; }
    const ux = sy * fz - sz * fy;
    const uy = sz * fx - sx * fz;
    const uz = sx * fy - sy * fx;

    const baseCol = isSnowLeaf
      ? hexCol('#cfe3f5')
      : mixCol(pal.deep, pal.mid, clamp01(tierT * 0.85 + 0.1));
    const tipCol = isSnowLeaf
      ? hexCol('#f4faff')
      : mixCol(pal.mid, pal.sun, clamp01(tierT * 0.95 + 0.15));

    // Spherical outward canopy normal so overlapping sprigs shade like a cohesive painted cloud
    let nx = ox + fx * size * 0.5 - center[0];
    let ny = (oy + fy * size * 0.5 - center[1]) * 1.2 + 0.22;
    let nz = oz + fz * size * 0.5 - center[2];
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;

    // 3 fanned leaflets per sprig (-38 deg, 0 deg, +38 deg)
    const angles = [-0.66, 0, 0.66];
    for (let k = 0; k < 3; k++) {
      const ang = angles[k];
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const lx = fx * ca + sx * sa;
      const ly = fy * ca + sy * sa + (k === 1 ? 0.08 : -0.04);
      const lz = fz * ca + sz * sa;
      const px2 = -fx * sa + sx * ca;
      const py2 = -fy * sa + sy * ca;
      const pz2 = -fz * sa + sz * ca;
      const len = size * (k === 1 ? 1.08 : 0.86);
      const w = len * 0.44;
      const arch = len * 0.22;

      const v0 = b.addVert(ox, oy, oz, baseCol, [nx, ny, nz]);
      const midX = ox + lx * (len * 0.52) + ux * arch;
      const midY = oy + ly * (len * 0.52) + uy * arch;
      const midZ = oz + lz * (len * 0.52) + uz * arch;
      const vL = b.addVert(midX - px2 * w, midY - py2 * w, midZ - pz2 * w, mixCol(baseCol, tipCol, 0.58), [nx, ny, nz]);
      const vR = b.addVert(midX + px2 * w, midY + py2 * w, midZ + pz2 * w, mixCol(baseCol, tipCol, 0.58), [nx, ny, nz]);
      const tipX = ox + lx * len - ux * (arch * 0.35);
      const tipY = oy + ly * len - uy * (arch * 0.35);
      const tipZ = oz + lz * len - uz * (arch * 0.35);
      const vTip = b.addVert(tipX, tipY, tipZ, tipCol, [nx, ny, nz]);
      b.addQuad(v0, vR, vTip, vL);
    }
  };

  // 3 organic tiers of overlapping leafy sprigs (52 sprigs total -> crisp ruffled Ghibli foliage silhouette!)
  const tiers = [
    { count: 20, yBase: 0.26, rad: 0.44, pitch: 0.14, size: 0.34, t: 0.18 },
    { count: 18, yBase: 0.50, rad: 0.36, pitch: 0.42, size: 0.33, t: 0.56 },
    { count: 12, yBase: 0.72, rad: 0.20, pitch: 0.82, size: 0.30, t: 0.92 },
  ];
  const berryAnchors = [];
  tiers.forEach((tier, ti) => {
    for (let i = 0; i < tier.count; i++) {
      const a = (i / tier.count) * TAU + ti * 0.52 + (hash1(seed + ti * 31 + i * 7.3) - 0.5) * 0.28;
      const rJit = tier.rad * (0.86 + hash1(seed + ti * 19 + i * 5.1) * 0.28) * wScale;
      const yJit = (tier.yBase + (hash1(seed + ti * 13 + i * 9.7) - 0.5) * 0.10) * hScale;
      const ox = Math.cos(a) * rJit;
      const oz = Math.sin(a) * rJit;
      const dirX = Math.cos(a) * Math.cos(tier.pitch);
      const dirY = Math.sin(tier.pitch) + 0.12;
      const dirZ = Math.sin(a) * Math.cos(tier.pitch);
      const sz = tier.size * (0.88 + hash1(seed + i * 11.3 + ti) * 0.24) * wScale;
      const snowTop = Boolean(pal.snow && (ti === 2 || (ti === 1 && i % 2 === 0)));
      addLeafSprig(ox, yJit, oz, dirX, dirY, dirZ, sz, tier.t, snowTop);

      if (pal.berries && ti === 1 && i % 2 === 0 && berryAnchors.length < 9) {
        berryAnchors.push([ox + dirX * sz * 0.62, yJit + dirY * sz * 0.62 + 0.02, oz + dirZ * sz * 0.62, a]);
      }
    }
  });
  // Crown tuft at top
  addLeafSprig(0, 0.80 * hScale, 0, 0.15, 0.95, 0.10, 0.28 * wScale, 1.0, Boolean(pal.snow));

  // Tight clusters of 3 tiny glossy berries nestled neatly on the outer leaf sprigs
  if (pal.berries) {
    const berryDark = hexCol('#991928');
    const berryBright = hexCol('#f24952');
    for (const [bx, by, bz, a] of berryAnchors) {
      const offsets = [
        [0, 0.025, 0],
        [Math.cos(a + 1.1) * 0.042, -0.012, Math.sin(a + 1.1) * 0.042],
        [Math.cos(a - 1.1) * 0.042, -0.015, Math.sin(a - 1.1) * 0.042],
      ];
      for (const [ox, oy, oz] of offsets) {
        b.addOrganicPuff(
          bx + ox, by + oy, bz + oz, 0.032, 0.032, 0.032, 4, 6,
          (_dx, dy) => mixCol(berryDark, berryBright, clamp01(dy * 0.55 + 0.55)),
        );
      }
    }
  }

  return groundMesh(b.build(true), true);
}

function sculptWildflower(style) {
  const b = new Builder();
  const styles = {
    daisy: { petalA: hexCol('#fffaf0'), petalB: hexCol('#ffe9b8'), core: hexCol('#f4a825'), count: 6, h: 0.44 },
    sakura: { petalA: hexCol('#ffbed4'), petalB: hexCol('#ff7aa8'), core: hexCol('#ffd56b'), count: 6, h: 0.46 },
    bluebell: { petalA: hexCol('#a8d8ff'), petalB: hexCol('#5c96f0'), core: hexCol('#fff099'), count: 6, h: 0.44 },
    buttercup: { petalA: hexCol('#ffe670'), petalB: hexCol('#f5a623'), core: hexCol('#d96b18'), count: 6, h: 0.42 },
    lavender: { petalA: hexCol('#d6b6ff'), petalB: hexCol('#8e64d6'), core: hexCol('#ffe082'), count: 6, h: 0.48 },
  };
  const cfg = styles[style] || styles.daisy;
  const leafDark = hexCol('#366e28');
  const leafBright = hexCol('#7eb848');
  const stemCol = hexCol('#4c8633');

  // Lush basal rosette of upward-cupped leaves (never drooping below ground on hills)
  for (let i = 0; i < 9; i++) {
    const yaw = (i / 9) * TAU + (i % 2) * 0.22;
    b.addCurvedBlade({
      x: Math.cos(yaw) * 0.02, y: 0.01, z: Math.sin(yaw) * 0.02,
      yaw, lean: 0.46, droop: 0.24,
      length: 0.20 + (i % 3) * 0.035, width: 0.052, segs: 4,
      colBase: leafDark, colTip: leafBright,
    });
  }

  // Organically splayed arched stems topped with outward-tilted cupped 5-petal blossoms
  for (let f = 0; f < cfg.count; f++) {
    const a = (f / cfg.count) * TAU + 0.35 + (hash1(f * 13.7) - 0.5) * 0.35;
    const spread = 0.14 + hash1(f * 7.1) * 0.13;
    const fh = cfg.h * (0.64 + hash1(f * 5.3) * 0.44);
    const ca0 = Math.cos(a), sa0 = Math.sin(a);
    const fx = ca0 * spread;
    const fz = sa0 * spread;
    const pts = [
      [fx * 0.12, 0, fz * 0.12, 0.015],
      [fx * 0.46, fh * 0.56, fz * 0.46, 0.012],
      [fx * 0.85, fh * 0.88, fz * 0.85, 0.010],
      [fx, fh, fz, 0.009],
    ];
    b.addTube(pts, 5, (t) => mixCol(leafDark, stemCol, t), false);

    // Local tilted blossom frame (faces slightly outward along stem lean instead of flat horizontal)
    const tilt = 0.28 + (f % 3) * 0.10;
    const upX = ca0 * Math.sin(tilt), upY = Math.cos(tilt), upZ = sa0 * Math.sin(tilt);
    const rX = -sa0, rY = 0, rZ = ca0;
    const fwdX = upY * rZ - upZ * rY;
    const fwdY = upZ * rX - upX * rZ;
    const fwdZ = upX * rY - upY * rX;

    // Golden blossom center
    b.addOrganicPuff(
      fx + upX * 0.016, fh + upY * 0.016, fz + upZ * 0.016,
      0.034, 0.022, 0.034, 4, 6,
      (_dx, dy) => mulCol(cfg.core, 0.86 + 0.24 * clamp01(dy * 0.5 + 0.5)),
    );

    // 5 cupped rounded petals oriented in the blossom's tilted local plane
    const petals = 5;
    for (let p = 0; p < petals; p++) {
      const pa = (p / petals) * TAU + f * 0.6;
      const cp = Math.cos(pa), sp = Math.sin(pa);
      const dx = fwdX * cp + rX * sp;
      const dy = fwdY * cp + rY * sp;
      const dz = fwdZ * cp + rZ * sp;
      const px = -fwdX * sp + rX * cp;
      const py = -fwdY * sp + rY * cp;
      const pz = -fwdZ * sp + rZ * cp;
      const pLen = 0.092 + (f % 2) * 0.014;
      const pW = 0.042;
      const nrm = [upX, upY, upZ];
      const v0 = b.addVert(fx + dx * 0.02, fh + dy * 0.02, fz + dz * 0.02, cfg.petalB, nrm);
      const mX = fx + dx * (pLen * 0.56) + upX * 0.024;
      const mY = fh + dy * (pLen * 0.56) + upY * 0.024;
      const mZ = fz + dz * (pLen * 0.56) + upZ * 0.024;
      const v1 = b.addVert(mX - px * pW, mY - py * pW, mZ - pz * pW, cfg.petalA, nrm);
      const v2 = b.addVert(mX + px * pW, mY + py * pW, mZ + pz * pW, cfg.petalA, nrm);
      const v3 = b.addVert(fx + dx * pLen + upX * 0.014, fh + dy * pLen + upY * 0.014, fz + dz * pLen + upZ * 0.014, cfg.petalA, nrm);
      b.addQuad(v0, v2, v3, v1);
    }
  }
  return groundMesh(b.build(true), true);
}

function sculptGrassTuft(variant) {
  const b = new Builder();
  const cfg = {
    a: { base: hexCol('#3a732a'), tip: hexCol('#96cb50'), count: 12, h: 0.44, w: 0.044 },
    b: { base: hexCol('#326928'), tip: hexCol('#84bf48'), count: 14, h: 0.56, w: 0.048 },
    c: { base: hexCol('#626e2e'), tip: hexCol('#beb858'), count: 12, h: 0.50, w: 0.044 },
    desert: { base: hexCol('#7d6f35'), tip: hexCol('#d4b862'), count: 11, h: 0.54, w: 0.042 },
  }[variant] || { base: hexCol('#3a732a'), tip: hexCol('#96cb50'), count: 12, h: 0.46, w: 0.044 };
  const seed = variant.charCodeAt(0) * 13;
  for (let i = 0; i < cfg.count; i++) {
    const yaw = (i / cfg.count) * TAU + (hash1(seed + i * 3.7) - 0.5) * 0.42;
    // Compact clump base + healthy upward curve so blades never clip under terrain slopes
    const r = 0.015 + hash1(seed + i * 5.3) * 0.075;
    const len = cfg.h * (0.76 + hash1(seed + i * 7.1) * 0.42);
    b.addCurvedBlade({
      x: Math.cos(yaw) * r, y: 0, z: Math.sin(yaw) * r,
      yaw,
      lean: 0.16 + hash1(seed + i * 2.9) * 0.28,
      droop: 0.14 + hash1(seed + i * 4.3) * 0.20,
      length: len,
      width: cfg.w * (0.85 + hash1(seed + i) * 0.28),
      segs: 4,
      colBase: cfg.base,
      colTip: cfg.tip,
    });
  }
  return groundMesh(b.build(true), true);
}

function sculptFern(variant) {
  const b = new Builder();
  const dark = variant === 'a' ? hexCol('#2a5c28') : hexCol('#34682d');
  const bright = variant === 'a' ? hexCol('#72ae46') : hexCol('#88c252');
  const fronds = variant === 'a' ? 8 : 10;
  for (let i = 0; i < fronds; i++) {
    const yaw = (i / fronds) * TAU + (i % 2) * 0.18;
    const len = (variant === 'a' ? 0.56 : 0.68) * (0.84 + (i % 3) * 0.10);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const px = -sy, pz = cy;
    // Main arched frond spine staying gracefully lifted above ground on hills
    const segs = 6;
    let prevL = null, prevR = null;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const dist = len * (t * 0.68 + t * t * 0.28);
      const h = len * (0.52 * Math.sin(t * Math.PI * 0.72) + 0.18 * t) + 0.02;
      const w = (0.125 * Math.sin(Math.pow(t, 0.65) * Math.PI)) * (1 - 0.14 * (s % 2));
      const c = mixCol(dark, bright, Math.pow(t, 0.75));
      const nrm = [cy * 0.25, 0.94, sy * 0.25];
      const cx2 = cy * dist, cz2 = sy * dist;
      const l = b.addVert(cx2 - px * w, h, cz2 - pz * w, c, nrm);
      const r = b.addVert(cx2 + px * w, h, cz2 + pz * w, c, nrm);
      if (prevL !== null) b.addQuad(prevL, prevR, r, l);
      prevL = l; prevR = r;
    }
  }
  return groundMesh(b.build(true), true);
}

function sculptReeds(variant) {
  const b = new Builder();
  const stemBase = hexCol('#365e2a');
  const stemTip = hexCol('#7ba646');
  const headDark = hexCol('#5b321b');
  const headLight = hexCol('#8c512c');
  const stalks = variant === 'a' ? 6 : 8;
  for (let i = 0; i < stalks; i++) {
    const a = (i / stalks) * TAU + i * 0.4;
    const r = 0.08 + (i % 3) * 0.09;
    const h = (variant === 'a' ? 1.55 : 1.85) * (0.78 + hash1(i * 9.3) * 0.32);
    const lx = Math.cos(a) * 0.16;
    const lz = Math.sin(a) * 0.16;
    const x0 = Math.cos(a) * r, z0 = Math.sin(a) * r;
    b.addTube([
      [x0, 0, z0, 0.022],
      [x0 + lx * 0.4, h * 0.48, z0 + lz * 0.4, 0.017],
      [x0 + lx, h, z0 + lz, 0.011],
    ], 5, (t) => mixCol(stemBase, stemTip, t), false);
    // Velvety cattail cylinder on 60% of stalks
    if (i % 2 === 0 || variant === 'b') {
      const cy = h * 0.76;
      const cx2 = x0 + lx * 0.76, cz2 = z0 + lz * 0.76;
      b.addOrganicPuff(cx2, cy, cz2, 0.036, 0.14, 0.036, 5, 7, (_dx, dy) => mixCol(headDark, headLight, clamp01(dy * 0.5 + 0.55)));
    }
    // Arching sword leaves at base
    b.addCurvedBlade({
      x: x0, y: 0, z: z0, yaw: a + 0.5, lean: 0.35, droop: 0.5,
      length: h * 0.62, width: 0.055, segs: 4, colBase: stemBase, colTip: stemTip,
    });
  }
  return groundMesh(b.build(true), true);
}

function sculptGrainCrop(variant) {
  const b = new Builder();
  const isRice = variant === 'rice';
  const baseCol = isRice ? hexCol('#467a2a') : hexCol('#8c7a30');
  const tipCol = isRice ? hexCol('#c6cc58') : hexCol('#e8c252');
  const headCol = isRice ? hexCol('#ebd976') : hexCol('#f8d86c');
  const stalks = 10;
  for (let i = 0; i < stalks; i++) {
    const a = (i / stalks) * TAU + i * 0.55;
    const r = 0.04 + (i % 3) * 0.065;
    const h = (isRice ? 0.78 : 0.86) * (0.80 + hash1(i * 4.7) * 0.30);
    const x0 = Math.cos(a) * r, z0 = Math.sin(a) * r;
    const ca = Math.cos(a), sa = Math.sin(a);
    const px = -sa, pz = ca;
    const reach = 0.28 + hash1(i * 3.1) * 0.14;
    // Gracefully nodding arched stalk
    const pts = [
      [x0, 0, z0, 0.013],
      [x0 + ca * reach * 0.35, h * 0.56, z0 + sa * reach * 0.35, 0.010],
      [x0 + ca * reach * 0.82, h * 0.92, z0 + sa * reach * 0.82, 0.008],
      [x0 + ca * reach * 1.25, h * 0.84, z0 + sa * reach * 1.25, 0.006],
    ];
    b.addTube(pts, 5, (t) => mixCol(baseCol, tipCol, t), false);

    // Layered serrated golden grain ear along the nodding tip (no smooth cotton-swab capsules!)
    const sx = pts[2][0], sy = pts[2][1], sz = pts[2][2];
    const ex = pts[3][0] + ca * 0.08, ey = pts[3][1] - 0.04, ez = pts[3][2] + sa * 0.08;
    const earSegs = 4;
    for (let s = 0; s < earSegs; s++) {
      const t0 = s / earSegs;
      const t1 = (s + 1) / earSegs;
      const mx = sx + (ex - sx) * t0, my = sy + (ey - sy) * t0, mz = sz + (ez - sz) * t0;
      const nx = sx + (ex - sx) * t1, ny = sy + (ey - sy) * t1, nz = sz + (ez - sz) * t1;
      const w = 0.036 * (1 - t0 * 0.45);
      const cA = mixCol(tipCol, headCol, t0);
      const cB = mixCol(tipCol, headCol, t1);
      const v0 = b.addVert(mx, my, mz, cA, [0, 1, 0]);
      const vL = b.addVert(mx + (nx - mx) * 0.5 - px * w, my + (ny - my) * 0.5 + 0.012, mz + (nz - mz) * 0.5 - pz * w, cB, [0, 1, 0]);
      const vR = b.addVert(mx + (nx - mx) * 0.5 + px * w, my + (ny - my) * 0.5 + 0.012, mz + (nz - mz) * 0.5 + pz * w, cB, [0, 1, 0]);
      const v1 = b.addVert(nx, ny, nz, headCol, [0, 1, 0]);
      b.addQuad(v0, vR, v1, vL);
    }

    // Arching narrow grass leaves around base
    b.addCurvedBlade({
      x: x0, y: 0, z: z0, yaw: a + 0.35, lean: 0.45, droop: 0.55,
      length: h * 0.56, width: 0.036, segs: 4, colBase: baseCol, colTip: tipCol,
    });
  }
  return groundMesh(b.build(true), true);
}

// ---------------------------------------------------------------------------
// 8. High-Craft Bespoke Biome Models (14 models, smooth/creased + AO-baked)
// ---------------------------------------------------------------------------
function sculptPalm(variant) {
  const b = new Builder();
  const isB = variant === 'b';
  const H = isB ? 5.9 : 5.2;
  const leanX = isB ? 1.05 : 0.72;
  const leanZ = isB ? -0.45 : 0.34;
  const barkDark = hexCol('#5e4028');
  const barkLight = hexCol('#966d48');

  // Ringed gracefully curved trunk with flared root collar
  const segsY = 14;
  const pts = [];
  for (let i = 0; i <= segsY; i++) {
    const t = i / segsY;
    const x = Math.sin(t * Math.PI * 0.72) * leanX + (isB ? -0.18 * t * t : 0.12 * t);
    const y = t * H;
    const z = Math.sin(t * Math.PI * 0.65) * leanZ;
    const flare = t < 0.12 ? 1 + (1 - t / 0.12) * 0.48 : 1;
    const r = (0.28 * (1 - t * 0.56) + 0.03) * flare;
    pts.push([x, y, z, r]);
  }
  b.addTube(
    pts, 9,
    (t) => {
      const ring = 0.5 + 0.5 * Math.sin(t * 14 * TAU);
      return mixCol(barkDark, barkLight, 0.25 + 0.45 * ring + 0.25 * t);
    },
    true,
    (_a, t) => 1 + 0.065 * Math.sin(t * 14 * TAU),
  );

  const top = pts[pts.length - 1];
  const crownX = top[0], crownY = top[1], crownZ = top[2];

  // Cluster of smooth warm coconuts tucked under crown
  const cocoDark = hexCol('#57331a');
  const cocoLight = hexCol('#8c5730');
  for (let c = 0; c < 4; c++) {
    const ca = (c / 4) * TAU + 0.4;
    b.addOrganicPuff(
      crownX + Math.cos(ca) * 0.20, crownY - 0.14, crownZ + Math.sin(ca) * 0.20,
      0.13, 0.15, 0.13, 5, 7,
      (_dx, dy) => mixCol(cocoDark, cocoLight, clamp01(dy * 0.5 + 0.55)),
    );
  }

  // Two tiers of arched feathered multi-pinna palm fronds!
  const frondBase = hexCol('#2e6c28');
  const frondMid = hexCol('#559b38');
  const frondSun = hexCol('#96ca52');
  const tiers = [
    { count: isB ? 7 : 6, pitch: 0.22, droop: 1.05, len: isB ? 2.55 : 2.35, yOff: 0.02 },
    { count: 4, pitch: 0.68, droop: 0.72, len: isB ? 1.95 : 1.80, yOff: 0.18 },
  ];
  tiers.forEach((tier, ti) => {
    for (let f = 0; f < tier.count; f++) {
      const yaw = (f / tier.count) * TAU + ti * 0.55 + (isB ? 0.3 : 0);
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const px = -sy, pz = cy;
      // Central arched frond spine + paired leaflets
      const spineSegs = 8;
      const spinePts = [];
      for (let s = 0; s <= spineSegs; s++) {
        const t = s / spineSegs;
        const reach = tier.len * t;
        const yArch = Math.sin(tier.pitch) * reach - tier.droop * t * t * (tier.len * 0.42);
        const sx = crownX + cy * reach;
        const sy2 = crownY + tier.yOff + yArch;
        const sz = crownZ + sy * reach;
        spinePts.push([sx, sy2, sz, 0.042 * (1 - t * 0.72)]);

        // Feathered leaflet ribbons on both sides of the spine
        if (s >= 1 && s <= spineSegs - 1) {
          const leafLen = 0.62 * Math.sin(Math.pow(t, 0.62) * Math.PI) + 0.14;
          const leafW = 0.088 * (1 - t * 0.35);
          const colA = mixCol(frondBase, frondMid, t);
          const colB = mixCol(frondMid, frondSun, clamp01(t * 0.7 + 0.3));
          for (const side of [-1, 1]) {
            const dx = px * side * 0.86 + cy * 0.50;
            const dz = pz * side * 0.86 + sy * 0.50;
            const nrm = [dx * 0.25, 0.92, dz * 0.25];
            const v0 = b.addVert(sx, sy2 + 0.01, sz, colA, nrm);
            const v1 = b.addVert(sx + dx * leafLen * 0.52 - cy * leafW, sy2 - 0.05, sz + dz * leafLen * 0.52 - sy * leafW, colA, nrm);
            const v2 = b.addVert(sx + dx * leafLen * 0.52 + cy * leafW, sy2 - 0.05, sz + dz * leafLen * 0.52 + sy * leafW, colB, nrm);
            const v3 = b.addVert(sx + dx * leafLen, sy2 - 0.24, sz + dz * leafLen, colB, nrm);
            b.addQuad(v0, v1, v3, v2);
          }
        }
      }
      b.addTube(spinePts, 5, (t) => mixCol(frondBase, frondMid, t), false);
    }
  });

  const m = b.build(true);
  return groundMesh(bakeVertexShading(m, { ground: true, groundStrength: 0.18, sunLift: 0.10 }), true);
}

function sculptCactusA() {
  const b = new Builder();
  const groove = hexCol('#2c6131');
  const ridge = hexCol('#5da24a');
  const sunTip = hexCol('#8ac460');
  const flute = (a) => 1 + 0.11 * Math.cos(a * 10);
  const colFn = (t, _j, _x, _y, _z, a) => {
    const f = 0.5 + 0.5 * Math.cos(a * 10);
    const base = mixCol(groove, ridge, 0.22 + 0.78 * f);
    return mixCol(base, sunTip, t * 0.38);
  };

  // Main fluted column
  const trunk = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const cap = t > 0.88 ? Math.cos(((t - 0.88) / 0.12) * Math.PI * 0.45) : 1;
    const r = (0.30 - 0.04 * t + 0.03 * Math.sin(t * Math.PI)) * cap;
    trunk.push([0, t * 3.15, 0, Math.max(0.05, r)]);
  }
  b.addTube(trunk, 20, colFn, true, flute);

  // Two smooth curving saguaro arms
  const arms = [
    { dir: 1, y0: 1.35, reach: 0.78, h: 2.55, r: 0.20 },
    { dir: -1, y0: 1.78, reach: 0.68, h: 2.82, r: 0.18 },
  ];
  for (const arm of arms) {
    const pts = [
      [arm.dir * 0.16, arm.y0, 0, arm.r * 0.85],
      [arm.dir * (arm.reach * 0.72), arm.y0 + 0.04, 0.05, arm.r * 0.96],
      [arm.dir * arm.reach, arm.y0 + 0.32, 0.06, arm.r],
      [arm.dir * arm.reach, (arm.y0 + arm.h) * 0.55, 0.05, arm.r * 0.96],
      [arm.dir * arm.reach, arm.h - 0.12, 0.04, arm.r * 0.82],
      [arm.dir * arm.reach, arm.h, 0.04, arm.r * 0.32],
    ];
    b.addTube(pts, 16, colFn, true, (a) => 1 + 0.10 * Math.cos(a * 8));
  }

  // Bright coral-pink desert cactus crown blossom!
  const bloomA = hexCol('#ff728d');
  const bloomB = hexCol('#ffd56b');
  b.addOrganicPuff(0, 3.18, 0, 0.12, 0.09, 0.12, 5, 7, (_dx, dy) => mixCol(bloomA, bloomB, clamp01(dy * 0.5 + 0.45)));
  b.addOrganicPuff(0.78, 2.58, 0.04, 0.09, 0.07, 0.09, 4, 6, (_dx, dy) => mixCol(bloomA, bloomB, clamp01(dy * 0.5 + 0.45)));

  const m = b.build(false, 75);
  return groundMesh(bakeVertexShading(m, { ground: true, groundStrength: 0.22, sunLift: 0.10 }), true);
}

function sculptCactusB() {
  const b = new Builder();
  const groove = hexCol('#2a5c32');
  const ridge = hexCol('#5fa04b');
  const bloom = hexCol('#ffb84d');
  const lobes = [
    { x: 0, z: 0, rx: 0.44, h: 0.78, ribs: 12 },
    { x: 0.42, z: 0.18, rx: 0.28, h: 0.52, ribs: 10 },
    { x: -0.34, z: -0.22, rx: 0.26, h: 0.46, ribs: 10 },
  ];
  for (const lb of lobes) {
    const pts = [];
    for (let i = 0; i <= 9; i++) {
      const t = i / 9;
      const r = lb.rx * Math.sin(Math.pow(t, 0.78) * Math.PI * 0.92 + 0.18);
      pts.push([lb.x, t * lb.h, lb.z, Math.max(0.04, r)]);
    }
    b.addTube(
      pts, lb.ribs * 2,
      (t, _j, _x, _y, _z, a) => {
        const f = 0.5 + 0.5 * Math.cos(a * lb.ribs);
        return mixCol(groove, ridge, 0.2 + 0.65 * f + 0.15 * t);
      },
      true,
      (a) => 1 + 0.10 * Math.cos(a * lb.ribs),
    );
    b.addOrganicPuff(lb.x, lb.h + 0.03, lb.z, 0.085, 0.055, 0.085, 4, 6, (_dx, dy) => mulCol(bloom, 0.85 + 0.22 * clamp01(dy * 0.5 + 0.5)));
  }
  const m = b.build(false, 75);
  return groundMesh(bakeVertexShading(m, { ground: true, groundStrength: 0.24, sunLift: 0.10 }), true);
}

function sculptDesertMesa() {
  const b = new Builder();
  const bands = [
    hexCol('#8c4226'),
    hexCol('#b85c34'),
    hexCol('#d6844b'),
    hexCol('#a14b2b'),
    hexCol('#e0a668'),
    hexCol('#c46d3d'),
  ];
  const segs = 22;
  // Multi-tiered eroded red-sandstone table butte with talus apron & carved flutes
  const levels = [
    { y: 0.0, r: 3.85, ci: 0 },
    { y: 0.65, r: 3.15, ci: 1 },
    { y: 1.45, r: 2.72, ci: 2 },
    { y: 1.85, r: 2.82, ci: 3 }, // overhang ledge
    { y: 2.75, r: 2.38, ci: 4 },
    { y: 3.45, r: 2.46, ci: 1 }, // upper cap cornice
    { y: 4.15, r: 2.02, ci: 5 },
    { y: 4.35, r: 1.72, ci: 4 },
  ];
  const rows = levels.map((lv, li) => {
    const row = [];
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * TAU;
      const lobe = 1 + 0.16 * Math.cos(a * 3 + 0.4) + 0.11 * Math.sin(a * 5 - 0.8) + 0.06 * Math.cos(a * 9 + li * 0.4);
      const r = lv.r * lobe;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r * 0.84;
      const y = lv.y + Math.sin(a * 4 + li) * 0.06;
      const col = mulCol(bands[lv.ci], 0.93 + 0.12 * Math.sin(a * 7 + li));
      row.push([x, y, z, col]);
    }
    return row;
  });
  b.loft(rows, true, [0, 0, 0, bands[0]], [0, 4.40, 0, bands[4]]);
  const m = b.build(false, 38);
  return groundMesh(bakeVertexShading(m, { ground: true, groundStrength: 0.22, sunLift: 0.12 }), true);
}

function sculptObelisk() {
  const b = new Builder();
  const stoneDark = hexCol('#5a5f66');
  const stoneMid = hexCol('#8a8e91');
  const stoneLight = hexCol('#b6b9b4');
  const runeJade = hexCol('#56b89e');

  // Two-step beveled ancient plinth
  const addBevelBox = (w, h0, h1, d, colA, colB) => {
    const seg = 8;
    const oct = (sx, sz, y, col) => {
      const c = 0.22;
      const pts = [
        [sx, sz * (1 - c)], [sx * (1 - c), sz], [-sx * (1 - c), sz], [-sx, sz * (1 - c)],
        [-sx, -sz * (1 - c)], [-sx * (1 - c), -sz], [sx * (1 - c), -sz], [sx, -sz * (1 - c)],
      ];
      return pts.map(([px, pz]) => [px, y, pz, col]);
    };
    const r0 = oct(w, d, h0, colA);
    const r1 = oct(w * 0.94, d * 0.94, h1, colB);
    b.loft([r0, r1], true, [0, h0, 0, colA], [0, h1, 0, colB]);
    return seg;
  };

  addBevelBox(1.18, 0.0, 0.42, 1.18, stoneDark, stoneMid);
  addBevelBox(0.88, 0.40, 0.78, 0.88, stoneMid, stoneLight);

  // Tapered beveled monolith shaft with carved jade-moss rune inlay band
  const shaftRows = [];
  const hs = [0.75, 1.65, 2.55, 3.65, 4.75, 5.25];
  const ws = [0.56, 0.52, 0.47, 0.41, 0.34, 0.31];
  for (let i = 0; i < hs.length; i++) {
    const y = hs[i], w = ws[i], c = 0.24;
    const isRune = i === 2 || i === 3;
    const baseCol = isRune ? mixCol(stoneMid, runeJade, 0.32) : mixCol(stoneDark, stoneLight, 0.35 + (i / hs.length) * 0.55);
    const pts = [
      [w, w * (1 - c)], [w * (1 - c), w], [-w * (1 - c), w], [-w, w * (1 - c)],
      [-w, -w * (1 - c)], [-w * (1 - c), -w], [w * (1 - c), -w], [w, -w * (1 - c)],
    ];
    shaftRows.push(pts.map(([px, pz], k) => [px, y, pz, k % 2 === 0 && isRune ? runeJade : baseCol]));
  }
  b.loft(shaftRows, true, null, [0, 5.88, 0, stoneLight]);

  const m = b.build(false, 40);
  return groundMesh(bakeVertexShading(m, { ground: true, groundStrength: 0.22, sunLift: 0.12 }), true);
}

function sculptRibs() {
  const b = new Builder();
  const boneBase = hexCol('#a89a82');
  const boneSun = hexCol('#e8dfd0');
  const sand = hexCol('#d6be92');

  // 5 paired smoothly curved whalebone rib arches
  for (let r = 0; r < 5; r++) {
    const zPos = (r - 2) * 0.92;
    const scale = 1.0 - Math.abs(r - 2) * 0.14;
    const archH = 2.65 * scale;
    const archW = 1.65 * scale;
    for (const side of [-1, 1]) {
      const pts = [];
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        const ang = t * Math.PI * 0.82;
        const x = side * (archW * Math.cos(ang * 0.72) + 0.18 * Math.sin(t * Math.PI));
        const y = Math.sin(ang) * archH;
        const z = zPos + Math.sin(t * Math.PI) * 0.14;
        const rad = (0.145 * (1 - t * 0.58) + 0.035) * scale;
        pts.push([x, Math.max(0, y), z, rad]);
      }
      b.addTube(pts, 8, (t) => mixCol(boneBase, boneSun, 0.25 + 0.75 * t), true);
    }
    // Small sand mound around each rib base
    b.addOrganicPuff(archW * 0.95, 0.08, zPos, 0.42, 0.16, 0.36, 4, 6, (_dx, dy) => mixCol(boneBase, sand, clamp01(dy * 0.5 + 0.5)));
    b.addOrganicPuff(-archW * 0.95, 0.08, zPos, 0.42, 0.16, 0.36, 4, 6, (_dx, dy) => mixCol(boneBase, sand, clamp01(dy * 0.5 + 0.5)));
  }

  // Central weathered vertebral spine half-buried along center
  for (let v = -2; v <= 2; v++) {
    b.addOrganicPuff(0, 0.22, v * 0.92, 0.26, 0.20, 0.32, 5, 7, (_dx, dy) => mixCol(boneBase, boneSun, clamp01(dy * 0.5 + 0.5)));
  }

  const m = b.build(false, 72);
  return groundMesh(bakeVertexShading(m, { ground: true, groundStrength: 0.20, sunLift: 0.10 }), true);
}

function sculptVent() {
  const mainB = new Builder();
  const glowB = new Builder();
  const basaltDark = hexCol('#2c292b');
  const basaltMid = hexCol('#494346');
  const basaltRim = hexCol('#6d5851');
  const magmaHot = hexCol('#ffaa33');
  const magmaDeep = hexCol('#e8451e');

  const segs = 24;
  const levels = [
    { y: 0.0, r: 2.85, col: basaltDark },
    { y: 0.75, r: 2.35, col: basaltDark },
    { y: 1.65, r: 1.82, col: basaltMid },
    { y: 2.55, r: 1.38, col: basaltMid },
    { y: 3.15, r: 1.24, col: basaltRim },
    { y: 2.65, r: 0.86, col: basaltDark }, // inner caldera bowl
  ];
  const rows = levels.map((lv, li) => {
    const row = [];
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * TAU;
      const ridge = 1 + 0.12 * Math.cos(a * 6 + li * 0.25) + 0.07 * Math.sin(a * 11 - 0.5);
      const r = lv.r * ridge;
      const y = lv.y + (li === 4 ? Math.sin(a * 5) * 0.16 : 0);
      row.push([Math.cos(a) * r, y, Math.sin(a) * r, mulCol(lv.col, 0.92 + 0.14 * Math.cos(a * 6))]);
    }
    return row;
  });
  mainB.loft(rows, true, [0, 0, 0, basaltDark], [0, 2.55, 0, basaltDark]);

  // Glowing molten magma pool inside caldera + 3 sculpted glowing lava veins down the flanks
  glowB.addOrganicPuff(0, 2.68, 0, 0.88, 0.20, 0.88, 5, 12, (_dx, dy, _dz, vx, _vy, vz) => {
    const rad = Math.hypot(vx, vz) / 0.88;
    return mixCol(magmaHot, magmaDeep, clamp01(rad * 0.85 - dy * 0.2));
  });
  for (let v = 0; v < 3; v++) {
    const a = (v / 3) * TAU + 0.45;
    const pts = [
      [Math.cos(a) * 1.15, 2.95, Math.sin(a) * 1.15, 0.08],
      [Math.cos(a + 0.12) * 1.62, 1.95, Math.sin(a + 0.12) * 1.62, 0.07],
      [Math.cos(a + 0.05) * 2.15, 0.95, Math.sin(a + 0.05) * 2.15, 0.06],
      [Math.cos(a + 0.15) * 2.65, 0.15, Math.sin(a + 0.15) * 2.65, 0.05],
    ];
    glowB.addTube(pts, 6, (t) => mixCol(magmaHot, magmaDeep, t), true);
  }

  const near = bakeVertexShading(mainB.build(false, 40), { ground: true, groundStrength: 0.20, sunLift: 0.08 });
  const glow = glowB.build(false, 75);
  const minY = Math.min(meshBounds(near).min[1], meshBounds(glow).min[1]);
  for (let i = 1; i < near.positions.length; i += 3) near.positions[i] -= minY;
  for (let i = 1; i < glow.positions.length; i += 3) glow.positions[i] -= minY;
  return { near, glow };
}

function sculptSwampMushroom(variant) {
  const mainB = new Builder();
  const glowB = new Builder();
  const isB = variant === 'b';
  const H = isB ? 1.85 : 2.35;
  const stemDark = hexCol('#626d78');
  const stemLight = hexCol('#b6c2c8');
  const capDeep = isB ? hexCol('#2a3f78') : hexCol('#1d5e66');
  const capSun = isB ? hexCol('#6b7cd4') : hexCol('#48b5ad');
  const gillGlow = isB ? hexCol('#a6b8ff') : hexCol('#6ef7e8');
  const spotGlow = isB ? hexCol('#e2d4ff') : hexCol('#b8fff4');

  // Curved swollen fibrous stem
  const stemPts = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const x = Math.sin(t * Math.PI * 0.85) * (isB ? -0.22 : 0.26);
    const z = Math.sin(t * Math.PI) * 0.12;
    const bulge = t < 0.25 ? 1 + (1 - t / 0.25) * 0.45 : 1 - t * 0.28;
    stemPts.push([x, t * H * 0.82, z, 0.20 * bulge]);
  }
  mainB.addTube(stemPts, 10, (t) => mixCol(stemDark, stemLight, t), true);

  const top = stemPts[stemPts.length - 1];
  const cx = top[0], cy = top[1], cz = top[2];
  const capR = isB ? 0.92 : 1.15;

  // Undulating smooth parasol mushroom cap
  const segs = 20;
  const profile = [
    { r: 0.24, y: -0.06, c: capDeep },
    { r: capR * 0.96, y: -0.02, c: capDeep },
    { r: capR * 1.02, y: 0.10, c: mixCol(capDeep, capSun, 0.35) },
    { r: capR * 0.82, y: 0.36, c: mixCol(capDeep, capSun, 0.72) },
    { r: capR * 0.44, y: 0.58, c: capSun },
  ];
  const rows = profile.map((pr, pi) => {
    const row = [];
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * TAU;
      const wave = 1 + 0.07 * Math.sin(a * 5 + pi) + 0.04 * Math.cos(a * 3);
      const r = pr.r * wave;
      const yOff = pr.y + (pi === 1 || pi === 2 ? Math.sin(a * 5) * 0.055 : 0);
      row.push([cx + Math.cos(a) * r, cy + yOff, cz + Math.sin(a) * r, pr.c]);
    }
    return row;
  });
  mainB.loft(rows, true, null, [cx, cy + 0.66, cz, capSun]);

  // Glowing radial gill underside disc + bioluminescent cap dewdrop spots
  const gRows = [
    Array.from({ length: 16 }, (_, j) => {
      const a = (j / 16) * TAU;
      return [cx + Math.cos(a) * 0.20, cy - 0.07, cz + Math.sin(a) * 0.20, gillGlow];
    }),
    Array.from({ length: 16 }, (_, j) => {
      const a = (j / 16) * TAU;
      const r = capR * 0.86 * (1 + 0.04 * Math.sin(a * 5));
      return [cx + Math.cos(a) * r, cy - 0.035, cz + Math.sin(a) * r, mulCol(gillGlow, 0.78)];
    }),
  ];
  glowB.loft(gRows, true);

  for (let s = 0; s < 8; s++) {
    const a = (s / 8) * TAU + 0.3;
    const rad = capR * (0.32 + (s % 2) * 0.32);
    const sy = cy + (s % 2 === 0 ? 0.49 : 0.27);
    glowB.addOrganicPuff(cx + Math.cos(a) * rad, sy, cz + Math.sin(a) * rad, 0.085, 0.045, 0.085, 4, 6, () => spotGlow);
  }

  // Secondary companion baby mushroom at base
  const sx = isB ? 0.42 : -0.45, sz = 0.28;
  mainB.addTube([[sx, 0, sz, 0.09], [sx * 1.15, 0.45, sz * 1.1, 0.07]], 7, (t) => mixCol(stemDark, stemLight, t), true);
  mainB.addOrganicPuff(sx * 1.15, 0.56, sz * 1.1, 0.34, 0.22, 0.34, 5, 10, (_dx, dy) => mixCol(capDeep, capSun, clamp01(dy * 0.5 + 0.55)));
  glowB.addOrganicPuff(sx * 1.15, 0.44, sz * 1.1, 0.25, 0.05, 0.25, 4, 8, () => gillGlow);

  const near = bakeVertexShading(mainB.build(false, 74), { ground: true, groundStrength: 0.20, sunLift: 0.10 });
  const glow = glowB.build(false, 75);
  const minY = Math.min(meshBounds(near).min[1], meshBounds(glow).min[1]);
  for (let i = 1; i < near.positions.length; i += 3) near.positions[i] -= minY;
  for (let i = 1; i < glow.positions.length; i += 3) glow.positions[i] -= minY;
  return { near, glow };
}

function sculptCoralBranch() {
  const b = new Builder();
  const baseCol = hexCol('#b83044');
  const midCol = hexCol('#f06856');
  const tipCol = hexCol('#ffba88');
  const branches = [
    [[0, 0, 0, 0.18], [0.10, 0.46, 0.05, 0.12], [0.28, 0.96, 0.12, 0.075], [0.38, 1.32, 0.16, 0.048]],
    [[0.10, 0.46, 0.05, 0.11], [-0.14, 0.86, 0.22, 0.072], [-0.30, 1.18, 0.28, 0.045]],
    [[0, 0, 0, 0.15], [-0.26, 0.42, -0.16, 0.10], [-0.48, 0.82, -0.26, 0.064], [-0.56, 1.10, -0.32, 0.042]],
    [[-0.26, 0.42, -0.16, 0.095], [-0.16, 0.78, -0.40, 0.060], [-0.20, 1.06, -0.52, 0.040]],
    [[0, 0, 0, 0.14], [0.28, 0.40, -0.22, 0.092], [0.50, 0.78, -0.32, 0.056], [0.60, 1.04, -0.38, 0.038]],
    [[0.28, 0.40, -0.22, 0.08], [0.46, 0.72, 0.08, 0.054], [0.58, 0.96, 0.16, 0.036]],
    [[-0.08, 0.26, 0.16, 0.085], [0.06, 0.64, 0.42, 0.056], [0.12, 0.94, 0.54, 0.036]],
  ];
  // Reef base mound
  b.addOrganicPuff(0, 0.12, 0, 0.34, 0.18, 0.32, 6, 10, (_dx, dy) => mixCol(baseCol, midCol, clamp01(dy * 0.5 + 0.4)));
  for (const pts of branches) {
    b.addTube(pts, 8, (t) => (t < 0.5 ? mixCol(baseCol, midCol, t * 2) : mixCol(midCol, tipCol, (t - 0.5) * 2)), true);
    const tip = pts[pts.length - 1];
    b.addOrganicPuff(tip[0], tip[1], tip[2], tip[3] * 1.25, tip[3] * 1.25, tip[3] * 1.25, 4, 6, () => tipCol);
  }
  const m = b.build(false, 78);
  return groundMesh(bakeVertexShading(m, { ground: true, groundStrength: 0.18, sunLift: 0.14 }), true);
}

function sculptCoralBrain() {
  const b = new Builder();
  const groove = hexCol('#2a6c6e');
  const ridge = hexCol('#6cd4a8');
  const sun = hexCol('#e6e88a');
  b.addOrganicPuff(
    0, 0.42, 0, 0.66, 0.48, 0.62, 14, 20,
    (dx, dy, dz) => {
      const w = 0.5 + 0.5 * Math.sin(dx * 12 + Math.cos(dz * 10 + dy * 8) * 2.3);
      const c = mixCol(groove, ridge, w);
      return mixCol(c, sun, clamp01(dy * 0.5 + 0.25) * w);
    },
    (dx, dy, dz) => 1 + 0.075 * Math.sin(dx * 12 + Math.cos(dz * 10 + dy * 8) * 2.3),
  );
  // Secondary companion dome
  b.addOrganicPuff(
    0.44, 0.24, 0.26, 0.36, 0.28, 0.34, 10, 14,
    (dx, dy, dz) => {
      const w = 0.5 + 0.5 * Math.sin(dx * 11 - Math.cos(dz * 9 + dy * 7) * 2.1);
      return mixCol(groove, ridge, w);
    },
    (dx, dy, dz) => 1 + 0.06 * Math.sin(dx * 11 - Math.cos(dz * 9 + dy * 7) * 2.1),
  );
  const m = b.build(false, 76);
  return groundMesh(bakeVertexShading(m, { ground: true, groundStrength: 0.20, sunLift: 0.12 }), true);
}

function sculptCoralFan() {
  const b = new Builder();
  const baseCol = hexCol('#7c1e5c');
  const midCol = hexCol('#d64a9a');
  const tipCol = hexCol('#ff9cd2');
  const ribs = 11;
  for (let i = 0; i < ribs; i++) {
    const f = (i / (ribs - 1)) * 2 - 1;
    const ang = f * 1.14;
    const len = 1.24 * (1 - Math.abs(f) * 0.20);
    const pts = [
      [0, 0, 0, 0.050],
      [Math.sin(ang) * len * 0.36, Math.cos(ang) * len * 0.40, Math.sin(f * 3.2) * 0.07, 0.034],
      [Math.sin(ang) * len * 0.72, Math.cos(ang) * len * 0.76, Math.sin(f * 3.2) * 0.11, 0.024],
      [Math.sin(ang) * len, Math.cos(ang) * len, Math.sin(f * 3.2) * 0.08, 0.015],
    ];
    b.addTube(pts, 6, (t) => (t < 0.5 ? mixCol(baseCol, midCol, t * 2) : mixCol(midCol, tipCol, (t - 0.5) * 2)), true);
  }
  // Curved lacy cross-ribs uniting the sea fan
  for (const frac of [0.46, 0.74]) {
    const arc = [];
    for (let i = 0; i < 9; i++) {
      const f = (i / 8) * 2 - 1;
      const ang = f * 1.02;
      const len = 1.24 * frac * (1 - Math.abs(f) * 0.18);
      arc.push([Math.sin(ang) * len, Math.cos(ang) * len, Math.sin(f * 3.2) * 0.09, 0.015]);
    }
    b.addTube(arc, 5, () => mixCol(midCol, tipCol, frac), true);
  }
  const m = b.build(false, 75);
  return groundMesh(bakeVertexShading(m, { ground: true, groundStrength: 0.16, sunLift: 0.14 }), true);
}

function sculptStarfish() {
  const b = new Builder();
  const dark = hexCol('#a63c1c');
  const light = hexCol('#f29c4b');
  const NU = 45, NV = 7;
  const armR = (a) => 0.11 + 0.24 * Math.pow(0.5 + 0.5 * Math.cos(a * 5), 0.78);
  const rows = [];
  for (let i = 0; i < NV; i++) {
    const t = i / (NV - 1);
    const row = [];
    for (let j = 0; j < NU; j++) {
      const a = (j / NU) * TAU;
      const r = Math.max(0.008, armR(a) * t);
      const ridge = Math.max(0, Math.cos(a * 5));
      const h = Math.max(0.005, 0.088 * (1 - Math.pow(t, 1.7)) + 0.026 * ridge * (1 - t * 0.65));
      const col = mixCol(dark, light, clamp01(0.28 + 0.52 * ridge * (1 - t * 0.45) + 0.22 * (1 - t)));
      row.push([Math.cos(a) * r, h, Math.sin(a) * r, col]);
    }
    rows.push(row);
  }
  b.loft(rows, true, [0, 0, 0, dark], [0, 0.095, 0, light]);
  const m = b.build(false, 76);
  return groundMesh(m, true);
}

function sculptCrystalGlow(targetH, sculptFile, hue = 0.55) {
  const { near, far } = loadSculptPair(sculptFile, { h: targetH, crystalHue: hue });
  const glowB = new Builder();
  const coreLight = hexCol('#c2f6ff');
  const coreDeep = hexCol('#4cc9f0');
  const r = targetH * 0.10;
  const h = targetH * 0.78;
  const r0 = [], r1 = [];
  for (let j = 0; j < 6; j++) {
    const a = (j / 6) * TAU;
    r0.push([Math.cos(a) * r, 0.05, Math.sin(a) * r, coreDeep]);
    r1.push([Math.cos(a) * r * 0.68, h * 0.78, Math.sin(a) * r * 0.68, coreLight]);
  }
  glowB.loft([r0, r1], true, [0, 0.05, 0, coreDeep], [0, h, 0, coreLight]);
  return { near, far, glow: glowB.build(false, 40) };
}

function sculptEmberGlow(sculptFile, targetH, emberHeightFrac) {
  const { near, far } = loadSculptPair(sculptFile, { h: targetH });
  const darken = (m) => recolorMeshHls(m, (h, l, s) => [h, Math.min(l * 0.50, 0.12), Math.min(s * 0.35, 0.12)]);
  darken(near);
  darken(far);
  const b = meshBounds(near);
  const glowB = new Builder();
  const hot = hexCol('#ff8c2b');
  const core = hexCol('#ffe07a');
  const rx = Math.max(0.14, b.size[0] * 0.17);
  const rz = Math.max(0.14, b.size[2] * 0.17);
  glowB.addOrganicPuff(0, targetH * emberHeightFrac, 0, rx, Math.max(0.14, targetH * 0.13), rz, 5, 8, (_dx, dy) => mixCol(hot, core, clamp01(dy * 0.5 + 0.55)));
  return { near, far, glow: glowB.build(false, 75) };
}

// ---------------------------------------------------------------------------
// 8b. Smooth, Organic, Storybook Wildlife Sculptures (Zero Blocky Boxes!)
//     All face +Z, symmetric around X = 0, grounded at minY = 0, exact target height.
// ---------------------------------------------------------------------------
function addExpressiveEyes(b, xOff, yPos, zPos, radius, irisCol = hexCol('#1d191a')) {
  const glint = hexCol('#ffffff');
  for (const s of [-1, 1]) {
    b.addOrganicPuff(s * xOff, yPos, zPos, radius, radius * 1.06, radius * 0.92, 6, 8, (_dx, dy) =>
      mixCol(irisCol, mulCol(irisCol, 1.55), clamp01(dy * 0.5 + 0.3)),
    );
    b.addOrganicPuff(s * (xOff + radius * 0.16), yPos + radius * 0.28, zPos + radius * 0.74, radius * 0.34, radius * 0.34, radius * 0.28, 4, 6, () => glint);
  }
}

function finalizeAnimal(b, targetH, creaseDeg = 82) {
  const m = b.build(false, creaseDeg);
  const shaded = bakeVertexShading(m, { ground: true, groundStrength: 0.14, sunLift: 0.10 });
  return scaleToHeight(shaded, targetH, true);
}

function sculptCat(targetH) {
  const b = new Builder();
  const cream = hexCol('#f7efe2');
  const creamShade = hexCol('#dfd0bc');
  const ginger = hexCol('#e2924a');
  const gingerDark = hexCol('#ba692c');
  const earPink = hexCol('#f2a8b0');
  const nosePink = hexCol('#ec8292');
  const pawCol = hexCol('#fff9f0');

  // Plump rounded torso (smooth spine loft from rump to chest)
  b.addTube(
    [
      [0, 0.24, -0.22, 0.08],
      [0, 0.25, -0.15, 0.135],
      [0, 0.255, -0.02, 0.132],
      [0, 0.265, 0.12, 0.128],
      [0, 0.28, 0.21, 0.095],
    ],
    14,
    (t, _j, x, y, z) => {
      const belly = smoothstep(0.24, 0.15, y);
      const patch = smoothstep(0.32, 0.65, Math.sin(z * 11 + 0.5) * Math.cos(x * 9 + 0.7) + 0.25) * smoothstep(0.22, 0.34, y);
      let c = mixCol(cream, creamShade, belly * 0.45);
      c = mixCol(c, mixCol(ginger, gingerDark, 0.3 * (1 - t)), patch * 0.85);
      return c;
    },
    true,
  );
  // Soft chest ruff puff
  b.addOrganicPuff(0, 0.24, 0.19, 0.115, 0.105, 0.10, 7, 10, (_dx, dy) => mixCol(creamShade, pawCol, clamp01(dy * 0.5 + 0.55)));
  // Rounded haunches
  for (const s of [-1, 1]) {
    b.addOrganicPuff(s * 0.075, 0.22, -0.14, 0.088, 0.098, 0.105, 7, 10, (_dx, dy) => mixCol(creamShade, cream, clamp01(dy * 0.5 + 0.5)));
  }

  // 4 smooth tapered feline legs + rounded soft paws
  const legSpecs = [
    [-0.075, 0.13, true], [0.075, 0.13, true],
    [-0.082, -0.14, false], [0.082, -0.14, false],
  ];
  for (const [lx, lz, front] of legSpecs) {
    const pts = [
      [lx, 0.22, lz, front ? 0.048 : 0.056],
      [lx, 0.13, lz + (front ? 0.01 : -0.015), 0.036],
      [lx, 0.045, lz + (front ? 0.012 : 0.005), 0.031],
      [lx, 0.012, lz + (front ? 0.018 : 0.010), 0.034],
    ];
    b.addTube(pts, 9, (t) => mixCol(cream, pawCol, smoothstep(0.65, 1.0, t)), true);
    b.addOrganicPuff(lx, 0.022, lz + (front ? 0.026 : 0.018), 0.035, 0.022, 0.042, 5, 8, () => pawCol);
  }

  // Neck & adorable round chubby cat head
  b.addTube([[0, 0.28, 0.18, 0.082], [0, 0.34, 0.23, 0.084]], 10, () => cream, true);
  b.addOrganicPuff(
    0, 0.375, 0.255, 0.138, 0.122, 0.128, 10, 14,
    (dx, dy, dz) => {
      const cap = smoothstep(0.18, 0.72, dy) * smoothstep(-0.35, 0.35, dx * 0.7 + dz * 0.3 + 0.25);
      const base = mixCol(creamShade, cream, clamp01(dy * 0.5 + 0.55));
      return mixCol(base, ginger, cap * 0.85);
    },
  );
  // Plump cheeks & cute muzzle pads + tiny pink nose
  for (const s of [-1, 1]) {
    b.addOrganicPuff(s * 0.054, 0.342, 0.348, 0.048, 0.036, 0.042, 6, 8, () => pawCol);
  }
  b.addOrganicPuff(0, 0.362, 0.382, 0.021, 0.015, 0.016, 5, 7, () => nosePink);
  addExpressiveEyes(b, 0.062, 0.388, 0.356, 0.024, hexCol('#232024'));

  // Rounded triangular cat ears with soft pink inner ear
  for (const s of [-1, 1]) {
    b.addTube(
      [
        [s * 0.072, 0.445, 0.235, 0.050],
        [s * 0.095, 0.505, 0.242, 0.034],
        [s * 0.108, 0.552, 0.248, 0.012],
      ],
      8,
      (t) => mixCol(ginger, gingerDark, t * 0.65),
      true,
    );
    b.addOrganicPuff(s * 0.084, 0.486, 0.268, 0.024, 0.036, 0.012, 5, 6, () => earPink);
  }

  // Expressive upright curved S-tail with fluffy cream tip
  b.addTube(
    [
      [0, 0.27, -0.21, 0.042],
      [0, 0.33, -0.31, 0.038],
      [0, 0.44, -0.35, 0.036],
      [0, 0.54, -0.31, 0.035],
      [0, 0.58, -0.25, 0.030],
    ],
    9,
    (t) => (t > 0.72 ? mixCol(ginger, pawCol, (t - 0.72) / 0.28) : mixCol(cream, ginger, clamp01(t * 1.4))),
    true,
  );

  return finalizeAnimal(b, targetH, 82);
}

function sculptDeer(targetH) {
  const b = new Builder();
  const coatWarm = hexCol('#b67546');
  const coatRich = hexCol('#8e522c');
  const belly = hexCol('#eeddc4');
  const spot = hexCol('#f8eedc');
  const hoof = hexCol('#2c2420');
  const antlerCol = hexCol('#d6c6a6');
  const earInner = hexCol('#e8b8a4');

  // Graceful sculpted torso
  b.addTube(
    [
      [0, 0.74, -0.46, 0.12],
      [0, 0.76, -0.34, 0.225],
      [0, 0.74, -0.04, 0.215],
      [0, 0.77, 0.26, 0.235],
      [0, 0.79, 0.42, 0.16],
    ],
    14,
    (t, _j, x, y, z) => {
      const bellyK = smoothstep(0.74, 0.54, y);
      let c = mixCol(coatRich, coatWarm, clamp01((y - 0.56) / 0.38));
      c = mixCol(c, belly, bellyK * 0.88);
      // Soft dappled fawn spots along back/flanks
      if (y > 0.76 && z < 0.18 && z > -0.38) {
        const sp = Math.sin(z * 19 + 0.4) * Math.cos(Math.abs(x) * 26 - 0.8);
        if (sp > 0.72) c = mixCol(c, spot, 0.75);
      }
      return c;
    },
    true,
  );
  // White chest ruff & soft rump patch
  b.addOrganicPuff(0, 0.74, 0.38, 0.18, 0.18, 0.15, 7, 10, (_dx, dy) => mixCol(belly, coatWarm, clamp01(dy * 0.5 + 0.3)));
  b.addOrganicPuff(0, 0.76, -0.43, 0.17, 0.17, 0.14, 7, 10, (_dx, dy, dz) => mixCol(coatWarm, belly, clamp01(-dz * 0.8 - dy * 0.2)));

  // 4 slender tapered legs with dark hooves
  const legs = [
    [-0.135, 0.26, true], [0.135, 0.26, true],
    [-0.145, -0.34, false], [0.145, -0.34, false],
  ];
  for (const [lx, lz, front] of legs) {
    const pts = [
      [lx, 0.70, lz, front ? 0.082 : 0.105],
      [lx, 0.42, lz + (front ? 0.015 : -0.045), 0.052],
      [lx, 0.14, lz + (front ? 0.010 : -0.025), 0.038],
      [lx, 0.05, lz + (front ? 0.014 : -0.015), 0.040],
      [lx, 0.0, lz + (front ? 0.020 : -0.008), 0.044],
    ];
    b.addTube(pts, 9, (t) => (t > 0.82 ? hoof : mixCol(coatWarm, coatRich, t * 0.5)), true);
  }

  // Arched graceful neck
  b.addTube(
    [
      [0, 0.79, 0.34, 0.145],
      [0, 0.98, 0.42, 0.112],
      [0, 1.15, 0.48, 0.095],
    ],
    12,
    (t, _j, _x, _y, z) => mixCol(coatWarm, belly, smoothstep(0.42, 0.54, z) * (1 - t * 0.5) * 0.7),
    true,
  );

  // Sculpted deer head + soft muzzle + glossy nose & expressive eyes
  b.addOrganicPuff(0, 1.21, 0.54, 0.125, 0.115, 0.155, 9, 12, (_dx, dy) => mixCol(coatRich, coatWarm, clamp01(dy * 0.5 + 0.55)));
  b.addTube(
    [
      [0, 1.19, 0.62, 0.082],
      [0, 1.175, 0.73, 0.062],
      [0, 1.17, 0.80, 0.048],
    ],
    10,
    (t) => mixCol(coatWarm, belly, t * 0.42),
    true,
  );
  b.addOrganicPuff(0, 1.182, 0.835, 0.036, 0.028, 0.028, 6, 8, () => hoof);
  addExpressiveEyes(b, 0.088, 1.235, 0.618, 0.026, hexCol('#1c1512'));

  // Alert leaf-shaped ears
  for (const s of [-1, 1]) {
    b.addTube(
      [
        [s * 0.095, 1.28, 0.49, 0.042],
        [s * 0.175, 1.35, 0.46, 0.046],
        [s * 0.245, 1.40, 0.44, 0.016],
      ],
      8,
      (t) => mixCol(coatWarm, coatRich, t * 0.5),
      true,
    );
    b.addOrganicPuff(s * 0.16, 1.34, 0.49, 0.042, 0.024, 0.016, 5, 6, () => earInner);
  }

  // Sculptural curved branched antlers
  for (const s of [-1, 1]) {
    b.addTube(
      [
        [s * 0.048, 1.31, 0.51, 0.024],
        [s * 0.115, 1.44, 0.48, 0.020],
        [s * 0.185, 1.56, 0.49, 0.015],
        [s * 0.210, 1.67, 0.54, 0.008],
      ],
      7,
      (t) => mixCol(coatRich, antlerCol, 0.35 + t * 0.65),
      true,
    );
    b.addTube(
      [
        [s * 0.115, 1.44, 0.48, 0.016],
        [s * 0.125, 1.54, 0.58, 0.008],
      ],
      6,
      () => antlerCol,
      true,
    );
    b.addTube(
      [
        [s * 0.185, 1.56, 0.49, 0.013],
        [s * 0.265, 1.63, 0.47, 0.007],
      ],
      6,
      () => antlerCol,
      true,
    );
  }

  // Fluffy bobtail (chestnut top, snowy underside)
  b.addTube(
    [
      [0, 0.80, -0.49, 0.056],
      [0, 0.83, -0.58, 0.048],
      [0, 0.78, -0.63, 0.026],
    ],
    8,
    (_t, _j, _x, y) => (y < 0.80 ? spot : coatWarm),
    true,
  );

  return finalizeAnimal(b, targetH, 82);
}

function sculptFox(targetH) {
  const b = new Builder();
  const orange = hexCol('#df6f2e');
  const orangeDeep = hexCol('#b34a1c');
  const cream = hexCol('#fbf2e3');
  const darkSock = hexCol('#342926');

  // Lithe rounded fox torso
  b.addTube(
    [
      [0, 0.35, -0.32, 0.09],
      [0, 0.36, -0.22, 0.148],
      [0, 0.355, 0.0, 0.142],
      [0, 0.37, 0.22, 0.150],
      [0, 0.39, 0.32, 0.105],
    ],
    14,
    (_t, _j, _x, y) => {
      const belly = smoothstep(0.35, 0.23, y);
      return mixCol(mixCol(orangeDeep, orange, clamp01((y - 0.24) / 0.26)), cream, belly * 0.9);
    },
    true,
  );
  // Fluffy snowy chest ruff
  b.addOrganicPuff(0, 0.36, 0.30, 0.135, 0.125, 0.115, 7, 10, (_dx, dy) => mixCol(cream, orange, smoothstep(0.25, 0.9, dy) * 0.5));

  // 4 dainty legs with charcoal socks
  const legs = [
    [-0.088, 0.22, true], [0.088, 0.22, true],
    [-0.092, -0.22, false], [0.092, -0.22, false],
  ];
  for (const [lx, lz, front] of legs) {
    b.addTube(
      [
        [lx, 0.33, lz, front ? 0.056 : 0.068],
        [lx, 0.19, lz + (front ? 0.01 : -0.025), 0.040],
        [lx, 0.06, lz + (front ? 0.015 : -0.008), 0.032],
        [lx, 0.0, lz + (front ? 0.025 : 0.005), 0.035],
      ],
      9,
      (t) => (t > 0.56 ? darkSock : orange),
      true,
    );
  }

  // Neck, cute rounded fox head & tapered snout
  b.addTube([[0, 0.41, 0.27, 0.105], [0, 0.50, 0.34, 0.102]], 10, (_t, _j, _x, _y, z) => (z > 0.32 ? cream : orange), true);
  b.addOrganicPuff(0, 0.54, 0.39, 0.145, 0.125, 0.135, 10, 14, (_dx, dy, dz) => {
    const cheek = smoothstep(0.10, -0.45, dy) * smoothstep(-0.2, 0.4, dz);
    return mixCol(orange, cream, cheek * 0.92);
  });
  // Cheek fluff tufts
  for (const s of [-1, 1]) {
    b.addOrganicPuff(s * 0.115, 0.505, 0.425, 0.065, 0.048, 0.052, 6, 8, () => cream);
  }
  b.addTube(
    [
      [0, 0.525, 0.46, 0.074],
      [0, 0.515, 0.56, 0.050],
      [0, 0.515, 0.64, 0.028],
    ],
    10,
    (_t, _j, _x, y) => (y < 0.515 ? cream : orange),
    true,
  );
  b.addOrganicPuff(0, 0.522, 0.658, 0.024, 0.020, 0.020, 5, 7, () => darkSock);
  addExpressiveEyes(b, 0.072, 0.562, 0.495, 0.025, hexCol('#241812'));

  // Large pointed fox ears with dark tips
  for (const s of [-1, 1]) {
    b.addTube(
      [
        [s * 0.082, 0.62, 0.37, 0.054],
        [s * 0.118, 0.705, 0.38, 0.036],
        [s * 0.142, 0.775, 0.39, 0.012],
      ],
      8,
      (t) => (t > 0.62 ? darkSock : orange),
      true,
    );
    b.addOrganicPuff(s * 0.102, 0.675, 0.405, 0.025, 0.042, 0.014, 5, 6, () => cream);
  }

  // Huge lush fluffy white-tipped fox brush tail!
  b.addTube(
    [
      [0, 0.38, -0.31, 0.065],
      [0, 0.42, -0.45, 0.118],
      [0, 0.44, -0.62, 0.135],
      [0, 0.41, -0.78, 0.102],
      [0, 0.38, -0.90, 0.038],
    ],
    12,
    (t) => (t > 0.68 ? mixCol(orange, cream, smoothstep(0.68, 0.84, t)) : mixCol(orangeDeep, orange, t * 1.2)),
    true,
  );

  return finalizeAnimal(b, targetH, 82);
}

function sculptCow(targetH) {
  const b = new Builder();
  const white = hexCol('#f6f1e6');
  const creamShade = hexCol('#ded5c4');
  const patchDark = hexCol('#343238');
  const snoutPink = hexCol('#efb2b6');
  const snoutDark = hexCol('#c9868d');
  const hornCol = hexCol('#e2d4b4');
  const hoof = hexCol('#2c2726');

  // Plump friendly rounded Holstein barrel body with organic smooth black spots
  b.addTube(
    [
      [0, 0.82, -0.68, 0.18],
      [0, 0.84, -0.52, 0.38],
      [0, 0.82, -0.10, 0.42],
      [0, 0.84, 0.34, 0.41],
      [0, 0.86, 0.58, 0.30],
    ],
    16,
    (_t, _j, x, y, z) => {
      const wave = Math.sin(x * 5.2 + z * 3.8 + 0.6) * Math.cos(z * 4.5 - y * 4.2 + 0.4);
      const isSpot = wave > 0.28 && y > 0.62;
      const base = mixCol(creamShade, white, clamp01((y - 0.46) / 0.65));
      return isSpot ? patchDark : base;
    },
    true,
  );
  // Soft pink udder tucked gently under hind belly
  b.addOrganicPuff(0, 0.48, -0.26, 0.14, 0.10, 0.15, 6, 8, () => snoutPink);

  // 4 sturdy legs + dark hooves
  const legs = [
    [-0.22, 0.34, true], [0.22, 0.34, true],
    [-0.23, -0.44, false], [0.23, -0.44, false],
  ];
  for (const [lx, lz, front] of legs) {
    const darkLeg = lx > 0 && front;
    b.addTube(
      [
        [lx, 0.68, lz, front ? 0.125 : 0.145],
        [lx, 0.38, lz + (front ? 0.01 : -0.03), 0.088],
        [lx, 0.11, lz, 0.072],
        [lx, 0.0, lz + 0.015, 0.078],
      ],
      10,
      (t) => (t > 0.82 ? hoof : darkLeg && t < 0.55 ? patchDark : white),
      true,
    );
  }

  // Thick gentle neck & charming wide cow head
  b.addTube([[0, 0.90, 0.48, 0.25], [0, 1.04, 0.68, 0.21]], 12, (_t, _j, x) => (x < -0.04 ? patchDark : white), true);
  b.addOrganicPuff(0, 1.12, 0.80, 0.225, 0.21, 0.235, 10, 14, (dx, dy) =>
    dx < -0.15 && dy > -0.1 ? patchDark : mixCol(creamShade, white, clamp01(dy * 0.5 + 0.55)),
  );
  // Broad adorable rounded pink snout with nostrils
  b.addOrganicPuff(0, 1.01, 1.01, 0.185, 0.135, 0.125, 9, 12, (_dx, dy) => mixCol(snoutDark, snoutPink, clamp01(dy * 0.5 + 0.55)));
  for (const s of [-1, 1]) {
    b.addOrganicPuff(s * 0.072, 1.025, 1.115, 0.028, 0.022, 0.018, 5, 6, () => snoutDark);
  }
  addExpressiveEyes(b, 0.155, 1.17, 0.935, 0.034, hexCol('#1d191c'));

  // Floppy side ears + cute curved ivory horns
  for (const s of [-1, 1]) {
    b.addOrganicPuff(s * 0.285, 1.18, 0.77, 0.115, 0.056, 0.048, 6, 8, (_dx, dy) => (dy < -0.2 ? snoutPink : s < 0 ? patchDark : white));
    b.addTube(
      [
        [s * 0.125, 1.28, 0.77, 0.046],
        [s * 0.185, 1.37, 0.79, 0.034],
        [s * 0.175, 1.44, 0.83, 0.014],
      ],
      8,
      (t) => mixCol(creamShade, hornCol, t),
      true,
    );
  }

  // Curved tail with dark fluffy tassel
  b.addTube(
    [
      [0, 0.88, -0.68, 0.048],
      [0, 0.72, -0.78, 0.032],
      [0, 0.48, -0.80, 0.026],
      [0, 0.34, -0.79, 0.048],
      [0, 0.25, -0.78, 0.020],
    ],
    8,
    (t) => (t > 0.72 ? patchDark : white),
    true,
  );

  return finalizeAnimal(b, targetH, 82);
}

function sculptHedgehog(targetH) {
  const b = new Builder();
  const faceCream = hexCol('#f0dcc0');
  const faceWarm = hexCol('#d4b48c');
  const quillDark = hexCol('#5b4130');
  const quillMid = hexCol('#8a664a');
  const quillTip = hexCol('#e2ceb0');
  const noseDark = hexCol('#241d1b');

  // Plump rounded cream body & soft belly
  b.addOrganicPuff(0, 0.115, 0.01, 0.135, 0.105, 0.165, 9, 14, (_dx, dy) => mixCol(faceWarm, faceCream, clamp01(dy * 0.5 + 0.55)));

  // Lush dome of rounded organic quill coat (layered smooth teardrop tufts)
  b.addOrganicPuff(0, 0.145, -0.025, 0.148, 0.118, 0.168, 10, 14, (_dx, dy, dz) =>
    mixCol(quillDark, quillMid, clamp01(dy * 0.65 - dz * 0.25 + 0.4)),
  );
  for (let row = 0; row < 4; row++) {
    const phi = 0.28 + row * 0.26;
    const count = row === 0 ? 5 : 9;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + row * 0.35;
      const sx = Math.sin(phi) * Math.cos(a);
      const sy = Math.cos(phi);
      const sz = Math.sin(phi) * Math.sin(a);
      if (sz > 0.48 && sy < 0.75) continue; // keep face clear
      const bx = sx * 0.132;
      const by = 0.145 + sy * 0.104;
      const bz = -0.025 + sz * 0.148;
      // Back-swept smooth spine tuft
      const tx = bx + sx * 0.036;
      const ty = by + sy * 0.028 + 0.008;
      const tz = bz + sz * 0.024 - 0.038;
      b.addTube(
        [[bx, by, bz, 0.028], [tx, ty, tz, 0.007]],
        6,
        (t) => mixCol(quillDark, quillTip, smoothstep(0.4, 1.0, t)),
        true,
      );
    }
  }

  // Cute tapered snout, shiny button nose, bright eyes & round little ears
  b.addTube([[0, 0.105, 0.125, 0.072], [0, 0.095, 0.195, 0.034]], 10, () => faceCream, true);
  b.addOrganicPuff(0, 0.098, 0.212, 0.019, 0.016, 0.016, 5, 7, () => noseDark);
  addExpressiveEyes(b, 0.056, 0.132, 0.148, 0.018, noseDark);
  for (const s of [-1, 1]) {
    b.addOrganicPuff(s * 0.088, 0.168, 0.088, 0.026, 0.028, 0.016, 5, 7, () => faceWarm);
  }

  // 4 cute stubby paws
  for (const [lx, lz] of [[-0.072, 0.075], [0.072, 0.075], [-0.075, -0.075], [0.075, -0.075]]) {
    b.addTube([[lx, 0.07, lz, 0.026], [lx, 0.01, lz + 0.01, 0.022]], 7, () => faceWarm, true);
  }

  return finalizeAnimal(b, targetH, 82);
}

function sculptChicken(targetH) {
  const b = new Builder();
  const feather = hexCol('#fffaf0');
  const featherWarm = hexCol('#ebd9bc');
  const wingBuff = hexCol('#e2c79d');
  const combRed = hexCol('#d93834');
  const beakGold = hexCol('#f4a626');
  const footGold = hexCol('#e49422');

  // Plump cozy egg-shaped body
  b.addOrganicPuff(0, 0.225, -0.01, 0.118, 0.112, 0.148, 10, 14, (_dx, dy) =>
    mixCol(featherWarm, feather, clamp01(dy * 0.55 + 0.55)),
  );
  // Sculpted side wings (positioned cleanly outside halfW*0.36 for wing-flap shader!)
  for (const s of [-1, 1]) {
    b.addOrganicPuff(s * 0.112, 0.232, -0.015, 0.042, 0.076, 0.112, 7, 10, (_dx, dy) =>
      mixCol(wingBuff, feather, clamp01(dy * 0.5 + 0.5)),
    );
  }
  // Perky layered tail fan feathers
  for (let i = -1; i <= 1; i++) {
    b.addTube(
      [
        [i * 0.032, 0.25, -0.12, 0.038],
        [i * 0.044, 0.33, -0.19, 0.032],
        [i * 0.052, 0.39, -0.23, 0.014],
      ],
      7,
      (t) => mixCol(featherWarm, feather, t),
      true,
    );
  }

  // Smooth neck & round head
  b.addTube([[0, 0.265, 0.088, 0.068], [0, 0.335, 0.115, 0.062]], 10, () => feather, true);
  b.addOrganicPuff(0, 0.365, 0.125, 0.072, 0.068, 0.074, 9, 12, (_dx, dy) => mixCol(featherWarm, feather, clamp01(dy * 0.5 + 0.55)));
  addExpressiveEyes(b, 0.052, 0.376, 0.158, 0.014, hexCol('#1a1618'));

  // Scalloped red comb + cute twin wattles
  for (let k = 0; k < 3; k++) {
    b.addOrganicPuff(0, 0.436 - k * 0.008, 0.150 - k * 0.032, 0.016, 0.030 - k * 0.004, 0.022, 5, 7, () => combRed);
  }
  for (const s of [-1, 1]) {
    b.addOrganicPuff(s * 0.016, 0.326, 0.186, 0.014, 0.022, 0.014, 5, 6, () => combRed);
  }
  // Golden conical beak
  b.addTube([[0, 0.358, 0.182, 0.028], [0, 0.352, 0.242, 0.005]], 8, () => beakGold, true);

  // Two yellow chicken legs & splayed 3-toed feet
  for (const s of [-1, 1]) {
    const lx = s * 0.048;
    b.addTube([[lx, 0.145, 0.012, 0.022], [lx, 0.016, 0.018, 0.013]], 7, () => footGold, true);
    for (const a of [-0.45, 0, 0.45]) {
      b.addTube(
        [[lx, 0.014, 0.018, 0.011], [lx + Math.sin(a) * 0.045, 0.008, 0.018 + Math.cos(a) * 0.050, 0.007]],
        5,
        () => footGold,
        true,
      );
    }
    b.addTube([[lx, 0.014, 0.018, 0.010], [lx, 0.008, -0.018, 0.007]], 5, () => footGold, true);
  }

  return finalizeAnimal(b, targetH, 82);
}

function sculptFrog(targetH) {
  const b = new Builder();
  const jade = hexCol('#44a84c');
  const jadeDark = hexCol('#2a7636');
  const bellyCream = hexCol('#e8eea2');
  const eyeGold = hexCol('#f4d248');

  // Plump rounded teardrop body + croaking yellow throat
  b.addOrganicPuff(0, 0.056, -0.005, 0.074, 0.050, 0.088, 10, 14, (_dx, dy) =>
    mixCol(bellyCream, mixCol(jadeDark, jade, clamp01(dy * 0.6 + 0.5)), smoothstep(-0.35, 0.15, dy)),
  );
  // Broad smiling head + throat sac
  b.addOrganicPuff(0, 0.060, 0.068, 0.068, 0.040, 0.058, 8, 12, (_dx, dy) =>
    mixCol(bellyCream, jade, smoothstep(-0.32, 0.12, dy)),
  );
  // Prominent cute bulging golden frog eyes on top
  for (const s of [-1, 1]) {
    b.addOrganicPuff(s * 0.042, 0.104, 0.072, 0.024, 0.025, 0.024, 7, 10, (_dx, dy) => mixCol(jade, eyeGold, smoothstep(-0.1, 0.5, dy)));
    b.addOrganicPuff(s * 0.045, 0.107, 0.090, 0.013, 0.015, 0.011, 5, 7, () => hexCol('#161618'));
    b.addOrganicPuff(s * 0.049, 0.114, 0.097, 0.005, 0.005, 0.004, 4, 5, () => hexCol('#ffffff'));
  }

  // Folded muscular hind legs + webbed feet
  for (const s of [-1, 1]) {
    b.addOrganicPuff(s * 0.078, 0.048, -0.046, 0.036, 0.036, 0.056, 7, 10, (_dx, dy) => mixCol(jadeDark, jade, clamp01(dy * 0.5 + 0.5)));
    b.addTube(
      [[s * 0.085, 0.032, -0.082, 0.020], [s * 0.095, 0.014, -0.024, 0.016], [s * 0.108, 0.010, 0.022, 0.022]],
      7,
      () => jadeDark,
      true,
    );
    // Dainty front limbs & hands
    b.addTube(
      [[s * 0.058, 0.052, 0.052, 0.016], [s * 0.068, 0.016, 0.082, 0.014], [s * 0.074, 0.008, 0.104, 0.018]],
      6,
      () => jade,
      true,
    );
  }

  return finalizeAnimal(b, targetH, 84);
}

// ---------------------------------------------------------------------------
// 9. Compact glTF 2.0 Binary (.glb) Writer (POSITION + NORMAL + COLOR_0)
// ---------------------------------------------------------------------------
function writeGlb(outPath, meshEntries) {
  const binParts = [];
  let byteOffset = 0;
  const align4 = (n) => (n + 3) & ~3;

  const appendBin = (typedArray) => {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = align4(raw.length) - raw.length;
    const off = byteOffset;
    binParts.push(raw);
    if (pad > 0) binParts.push(Buffer.alloc(pad));
    byteOffset += raw.length + pad;
    return { byteOffset: off, byteLength: raw.length };
  };

  const bufferViews = [];
  const accessors = [];
  const meshes = [];
  const nodes = [];

  for (const { name, mesh } of meshEntries) {
    const vCount = mesh.positions.length / 3;
    const iCount = mesh.indices.length;
    const b = meshBounds(mesh);

    // 1. POSITION (Float32 VEC3)
    const posSlice = appendBin(mesh.positions);
    const posBv = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: posSlice.byteOffset, byteLength: posSlice.byteLength, target: 34962 });
    const posAcc = accessors.length;
    accessors.push({
      bufferView: posBv,
      componentType: 5126,
      count: vCount,
      type: 'VEC3',
      min: b.min.map((v) => Math.fround(v)),
      max: b.max.map((v) => Math.fround(v)),
    });

    // 2. NORMAL (Float32 VEC3) — preserved by app/src/game/assets.ts for smooth/crease shading!
    const nrmArr = mesh.normals || computeSmoothNormalsArray(mesh.positions, mesh.indices);
    const nrmSlice = appendBin(nrmArr);
    const nrmBv = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: nrmSlice.byteOffset, byteLength: nrmSlice.byteLength, target: 34962 });
    const nrmAcc = accessors.length;
    accessors.push({
      bufferView: nrmBv,
      componentType: 5126,
      count: vCount,
      type: 'VEC3',
    });

    // 3. COLOR_0 (Uint16 normalized VEC4)
    const colU16 = new Uint16Array(vCount * 4);
    for (let i = 0; i < vCount; i++) {
      colU16[i * 4] = Math.round(clamp01(mesh.colors[i * 3]) * 65535);
      colU16[i * 4 + 1] = Math.round(clamp01(mesh.colors[i * 3 + 1]) * 65535);
      colU16[i * 4 + 2] = Math.round(clamp01(mesh.colors[i * 3 + 2]) * 65535);
      colU16[i * 4 + 3] = 65535;
    }
    const colSlice = appendBin(colU16);
    const colBv = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: colSlice.byteOffset, byteLength: colSlice.byteLength, target: 34962 });
    const colAcc = accessors.length;
    accessors.push({
      bufferView: colBv,
      componentType: 5123,
      normalized: true,
      count: vCount,
      type: 'VEC4',
    });

    // 4. indices (Uint16 if <= 65535 verts, else Uint32)
    const useU32 = vCount > 65535;
    const idxArr = useU32 ? mesh.indices : Uint16Array.from(mesh.indices);
    const idxSlice = appendBin(idxArr);
    const idxBv = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: idxSlice.byteOffset, byteLength: idxSlice.byteLength, target: 34963 });
    const idxAcc = accessors.length;
    accessors.push({
      bufferView: idxBv,
      componentType: useU32 ? 5125 : 5123,
      count: iCount,
      type: 'SCALAR',
    });

    const meshIndex = meshes.length;
    meshes.push({
      name,
      primitives: [{
        attributes: { POSITION: posAcc, NORMAL: nrmAcc, COLOR_0: colAcc },
        indices: idxAcc,
        mode: 4,
      }],
    });
    nodes.push({ name, mesh: meshIndex });
  }

  const binBuf = Buffer.concat(binParts, byteOffset);
  const gltf = {
    asset: { version: '2.0', generator: 'mist-isles/build-prefabs-glb.mjs (v2-sculpt)' },
    scene: 0,
    scenes: [{ name: 'Prefabs', nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBuf.length }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = align4(jsonBuf.length) - jsonBuf.length;
  if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 4, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.length, 0);
  jsonHdr.writeUInt32LE(0x4E4F534A, 4);

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binBuf.length, 0);
  binHdr.writeUInt32LE(0x004E4942, 4);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmpPath = outPath + '.tmp';
  fs.writeFileSync(tmpPath, Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binBuf]));
  fs.renameSync(tmpPath, outPath);
  return totalLen;
}

// ---------------------------------------------------------------------------
// 10. Main Build Orchestrator
// ---------------------------------------------------------------------------
function main() {
  const manifest = JSON.parse(fs.readFileSync(OUT_MANIFEST, 'utf8'));
  const models = manifest.models;
  const ids = Object.keys(models).sort();

  const LEGACY_ROUTE = {
    beach_driftwood: { kind: 'sculpt', file: 'log_fallen', h: 1.05 },
    desert_boulder: { kind: 'proc', fn: () => sculptSolidRock({ seed: 311, h: 0.92, rx: 1.24, ry: 0.86, rz: 1.06, style: 'sandstone', planes: 8 }) },
    desert_grass: { kind: 'proc', fn: () => sculptGrassTuft('desert') },
    desert_shrub: { kind: 'proc', fn: () => sculptGhibliBush('desert') },
    flower_a: { kind: 'proc', fn: () => sculptWildflower('bluebell') },
    flower_b: { kind: 'proc', fn: () => sculptWildflower('buttercup') },
    flower_c: { kind: 'proc', fn: () => sculptWildflower('lavender') },
    forest_log: { kind: 'sculpt', file: 'log_moss', h: 0.96 },
    forest_mushroom_s: { kind: 'sculpt', file: 'shroom_small_a', h: 0.58 },
    forest_stump: { kind: 'sculpt', file: 'stump_a', h: 1.05 },
    forest_tree_a: { kind: 'sculpt', file: 'broadleaf_a', h: 6.0 },
    forest_tree_b: { kind: 'sculpt', file: 'broadleaf_b', h: 6.3 },
    forest_tree_c: { kind: 'sculpt', file: 'birch_a', h: 5.9 },
    grass_a: { kind: 'proc', fn: () => sculptGrassTuft('a') },
    grass_b: { kind: 'proc', fn: () => sculptGrassTuft('b') },
    landmark_arch: { kind: 'proc', fn: () => sculptRockArch({ seed: 277, h: 6.2, mossCap: 0.62 }) },
    landmark_elder_tree: { kind: 'sculpt', file: 'broadleaf_a', h: 11.4, wide: 1.22, foliageTint: [-0.015, 1.04, 1.08] },
    meadow_bush: { kind: 'proc', fn: () => sculptGhibliBush('a') },
    meadow_tree_a: { kind: 'sculpt', file: 'cherry_b', h: 5.2 },
    pebbles: { kind: 'proc', fn: () => sculptSolidRock({ seed: 331, h: 0.34, rx: 1.4, ry: 0.6, rz: 1.15, style: 'warmstone', planes: 6 }) },
    rock_a: { kind: 'proc', fn: () => sculptSolidRock({ seed: 347, h: 0.78, rx: 1.2, ry: 0.88, rz: 1.05, style: 'granite', planes: 8 }) },
    rock_b: { kind: 'proc', fn: () => sculptSolidRock({ seed: 367, h: 0.92, rx: 1.15, ry: 0.94, rz: 1.0, style: 'warmstone', planes: 8 }) },
    rock_slab: { kind: 'proc', fn: () => sculptSolidRock({ seed: 389, h: 1.18, rx: 1.48, ry: 0.68, rz: 1.22, style: 'granite', planes: 8 }) },
    shrub_a: { kind: 'proc', fn: () => sculptGhibliBush('c') },
    snow_dead_tree: { kind: 'sculpt', file: 'dead_b', h: 5.0, snowCap: 0.72 },
    snow_pine_a: { kind: 'sculpt', file: 'pine_a', h: 7.8, snowCap: 0.76 },
    snow_pine_b: { kind: 'sculpt', file: 'pine_b', h: 5.6, snowCap: 0.78 },
    snow_pine_c: { kind: 'sculpt', file: 'pine_a', h: 8.4, snowCap: 0.74, flipX: true },
    snow_rock: { kind: 'proc', fn: () => sculptSolidRock({ seed: 401, h: 1.15, rx: 1.22, ry: 0.92, rz: 1.04, style: 'slate', snowCap: 0.85, planes: 8 }) },
    swamp_lily: { kind: 'refined', file: 'plant_lilypad_1', h: 0.16 },
    swamp_mossrock: { kind: 'proc', fn: () => sculptSolidRock({ seed: 419, h: 0.78, rx: 1.25, ry: 0.84, rz: 1.08, style: 'granite', mossCap: 0.88, planes: 8 }) },
    swamp_reeds: { kind: 'proc', fn: () => sculptReeds('b') },
    swamp_snag: { kind: 'sculpt', file: 'dead_a', h: 4.8 },
    swamp_willow: { kind: 'sculpt', file: 'willow_a', h: 5.4 },
    volcano_basalt: { kind: 'proc', fn: () => sculptSolidRock({ seed: 433, h: 2.45, rx: 0.72, ry: 1.85, rz: 0.66, style: 'basalt', planes: 9 }) },
    volcano_obsidian: { kind: 'sculpt', file: 'crystal_cluster_b', h: 2.05, darken: true },
  };

  const resolveRoute = (route) => {
    let pair;
    if (route.kind === 'sculpt') pair = loadSculptPair(route.file, route);
    else if (route.kind === 'refined') pair = loadRefined(route.file, route);
    else if (route.kind === 'refineCc0') pair = loadRefinedCc0(route.file, route);
    else if (route.kind === 'proc') {
      const near = route.fn();
      pair = { near, far: makeLod(near, 0.34) };
    } else throw new Error(`Unknown route kind: ${route.kind}`);

    if (route.darken) {
      const darkFn = (h, l, s) => [h, Math.min(l * 0.45, 0.11), Math.min(s * 0.45, 0.14)];
      recolorMeshHls(pair.near, darkFn);
      recolorMeshHls(pair.far, darkFn);
    }
    return pair;
  };

  const meshEntries = [];
  let cc0Count = 0, bespokeCount = 0, legacyCount = 0;

  for (const id of ids) {
    const entry = models[id];
    let near = null, far = null, glow = null;

    if (CC0_ROUTE[id]) {
      const res = resolveRoute(CC0_ROUTE[id]);
      near = res.near;
      far = res.far;
      cc0Count++;
    } else if (id === 'palm_a') {
      near = sculptPalm('a'); bespokeCount++;
    } else if (id === 'palm_b') {
      near = sculptPalm('b'); bespokeCount++;
    } else if (id === 'desert_cactus_a') {
      near = sculptCactusA(); bespokeCount++;
    } else if (id === 'desert_cactus_b') {
      near = sculptCactusB(); bespokeCount++;
    } else if (id === 'desert_mesa') {
      near = sculptDesertMesa(); bespokeCount++;
    } else if (id === 'landmark_obelisk') {
      near = sculptObelisk(); bespokeCount++;
    } else if (id === 'landmark_ribs') {
      near = sculptRibs(); bespokeCount++;
    } else if (id === 'landmark_vent') {
      const res = sculptVent(); near = res.near; glow = res.glow; bespokeCount++;
    } else if (id === 'swamp_mushroom_a') {
      const res = sculptSwampMushroom('a'); near = res.near; glow = res.glow; bespokeCount++;
    } else if (id === 'swamp_mushroom_b') {
      const res = sculptSwampMushroom('b'); near = res.near; glow = res.glow; bespokeCount++;
    } else if (id === 'coral_branch') {
      near = sculptCoralBranch(); bespokeCount++;
    } else if (id === 'coral_brain') {
      near = sculptCoralBrain(); bespokeCount++;
    } else if (id === 'coral_fan') {
      near = sculptCoralFan(); bespokeCount++;
    } else if (id === 'beach_starfish') {
      near = sculptStarfish(); bespokeCount++;
    } else if (id === 'ice_shard') {
      const res = sculptCrystalGlow(1.95, 'crystal_spire', 0.55);
      near = res.near; far = res.far; glow = res.glow; legacyCount++;
    } else if (id === 'landmark_crystal') {
      const res = sculptCrystalGlow(6.0, 'crystal_cluster_a', 0.53);
      near = res.near; far = res.far; glow = res.glow; legacyCount++;
    } else if (id === 'landmark_giant_mushroom') {
      const res = sculptSwampMushroom('a');
      const k = 6.05 / meshBounds(res.near).size[1];
      scaleMesh(res.near, k, k, k);
      scaleMesh(res.glow, k, k, k);
      near = res.near; glow = res.glow; legacyCount++;
    } else if (id === 'volcano_charred') {
      const res = sculptEmberGlow('dead_a', 4.68, 0.25);
      near = res.near; far = res.far; glow = res.glow; legacyCount++;
    } else if (id === 'volcano_rock') {
      const res = sculptVolcanoRock(1.05);
      near = res.near; far = res.far; glow = res.glow; legacyCount++;
    } else if (LEGACY_ROUTE[id]) {
      const res = resolveRoute(LEGACY_ROUTE[id]);
      near = res.near;
      far = res.far;
      legacyCount++;
    } else {
      throw new Error(`No builder configured for manifest model: ${id}`);
    }

    if (!far) far = makeLod(near, 0.30);
    if (far.indices.length > near.indices.length) far = makeLod(near, 0.30);

    meshEntries.push({ name: id, mesh: near });
    meshEntries.push({ name: `${id}__lod1`, mesh: far });

    let nearTris = near.indices.length / 3;
    let lodTris = far.indices.length / 3;

    if (entry.glow) {
      if (!glow) throw new Error(`Manifest expects glow=true for ${id}, but no glow mesh was produced`);
      const glowLod = makeLod(glow, 0.38);
      meshEntries.push({ name: `${id}__glow`, mesh: glow });
      meshEntries.push({ name: `${id}__glow__lod1`, mesh: glowLod });
      nearTris += glow.indices.length / 3;
      lodTris += glowLod.indices.length / 3;
    }

    const bounds = meshBounds(near);
    entry.size = bounds.size.map((v) => Math.max(0.02, Math.round(v * 1000) / 1000));
    entry.tris = nearTris;
    entry.lod1Tris = lodTris;
    entry.base = Math.round(-(entry.sink ?? 0.06) * 1000) / 1000;

    if (id === 'cc0_rock_arch' || id === 'landmark_arch') {
      // Two solid pillar foot colliders so players & animals walk cleanly underneath the arch
      const halfSpan = Math.round(entry.size[0] * 0.36 * 100) / 100;
      const footR = Math.max(0.75, Math.round(entry.size[2] * 0.44 * 100) / 100);
      const footH = Math.round(entry.size[1] * 0.92 * 100) / 100;
      entry.collide = [
        { x: -halfSpan, z: 0, r: footR, h: footH },
        { x: halfSpan, z: 0, r: footR, h: footH },
      ];
    } else if (entry.kind === 'rock' && entry.collide && !Array.isArray(entry.collide)) {
      // Match rock/boulder/cliff collider footprint to actual sculpted dimensions (zero clipping!)
      entry.collide.r = Math.max(0.32, Math.round(Math.min(entry.size[0], entry.size[2]) * 0.45 * 100) / 100);
      entry.collide.h = Math.max(0.30, Math.round(entry.size[1] * 0.95 * 100) / 100);
    } else if (TARGET_HEIGHT[id] && entry.collide && !Array.isArray(entry.collide)) {
      entry.collide.r = Math.max(0.12, Math.round(Math.max(entry.size[0], entry.size[2]) * 0.34 * 100) / 100);
      entry.collide.h = Math.max(0.12, Math.round(entry.size[1] * 100) / 100);
    }
  }

  manifest.generated = new Date().toISOString();
  manifest.blender = 'majo-no-tabitabi-sculpt + smooth-normals-packer';

  const bytes = writeGlb(OUT_GLB, meshEntries);
  const tmpMan = OUT_MANIFEST + '.tmp';
  fs.writeFileSync(tmpMan, JSON.stringify(manifest, null, 1) + '\n', 'utf8');
  fs.renameSync(tmpMan, OUT_MANIFEST);

  console.log(
    `[pack] Wrote ${path.relative(ROOT, OUT_GLB)} (${(bytes / 1024 / 1024).toFixed(2)} MB): ` +
    `${ids.length} models (${cc0Count} CC0/sculpt, ${bespokeCount} bespoke, ${legacyCount} legacy-upgraded), ` +
    `${meshEntries.length} meshes with authored NORMALs`,
  );
}

main();
