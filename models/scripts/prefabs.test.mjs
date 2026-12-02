import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const GLB_PATH = path.join(ROOT, 'app', 'public', 'models', 'prefabs.glb');
const MANIFEST_PATH = path.join(ROOT, 'app', 'public', 'models', 'prefabs.json');
const BIOMES_PATH = path.join(ROOT, 'app', 'src', 'game', 'biomes.ts');

function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.toString('ascii', 0, 4), 'glTF', 'valid GLB magic');
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binOff = 20 + jsonLen + 8;
  return { buf, gltf, binOff };
}

test('prefabs.glb contains all 156 manifest models with LOD, glow parity, and authored unit NORMALs', () => {
  const { buf, gltf, binOff } = parseGlb(GLB_PATH);
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const byName = new Map(gltf.meshes.map((m) => [m.name, m]));
  const ids = Object.keys(manifest.models);
  assert.equal(ids.length, 156);

  for (const mesh of gltf.meshes) {
    const prim = mesh.primitives[0];
    assert.ok(prim.attributes.NORMAL !== undefined, `${mesh.name} missing authored NORMAL attribute`);
    const nAcc = gltf.accessors[prim.attributes.NORMAL];
    const bv = gltf.bufferViews[nAcc.bufferView];
    const off = binOff + (bv.byteOffset || 0) + (nAcc.byteOffset || 0);
    const step = Math.max(1, Math.floor(nAcc.count / 12));
    for (let i = 0; i < nAcc.count; i += step) {
      const nx = buf.readFloatLE(off + i * 12);
      const ny = buf.readFloatLE(off + i * 12 + 4);
      const nz = buf.readFloatLE(off + i * 12 + 8);
      const len = Math.hypot(nx, ny, nz);
      assert.ok(Number.isFinite(len) && len > 0.85 && len < 1.15, `${mesh.name} normal[${i}] non-unit len=${len}`);
    }
  }

  for (const id of ids) {
    const entry = manifest.models[id];
    assert.ok(byName.has(id), `missing near mesh ${id}`);
    assert.ok(byName.has(`${id}__lod1`), `missing LOD mesh ${id}__lod1`);
    assert.ok(entry.lod1Tris <= entry.tris, `${id} LOD tris <= near tris`);
    if (entry.glow) {
      assert.ok(byName.has(`${id}__glow`), `missing glow mesh ${id}__glow`);
      assert.ok(byName.has(`${id}__glow__lod1`), `missing glow LOD mesh ${id}__glow__lod1`);
    }
  }
});

test('every prop ID referenced in biomes.ts resolves in prefabs.json and prefabs.glb', () => {
  const { gltf } = parseGlb(GLB_PATH);
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const meshNames = new Set(gltf.meshes.map((m) => m.name));
  const src = fs.readFileSync(BIOMES_PATH, 'utf8');
  const used = new Set();
  for (const m of src.matchAll(/\b[RS]\(\s*'([^']+)'/g)) {
    used.add(m[1]);
  }
  assert.ok(used.size >= 80, `expected >= 80 unique biome props, got ${used.size}`);
  for (const id of used) {
    assert.ok(manifest.models[id], `biomes.ts references unknown manifest model ${id}`);
    assert.ok(meshNames.has(id), `biomes.ts references model ${id} missing from prefabs.glb`);
  }
});

test('wildlife CC0 models have baked Y-up transforms, target standing heights, and grounded feet', () => {
  const { gltf } = parseGlb(GLB_PATH);
  const byName = new Map(gltf.meshes.map((m) => [m.name, m]));
  const targets = {
    cc0_deer: 1.55,
    cc0_fox: 0.72,
    cc0_hedgehog: 0.26,
    cc0_cat: 0.48,
    cc0_chicken: 0.42,
    cc0_cow: 1.45,
    cc0_frog: 0.12,
  };
  for (const [id, expectedH] of Object.entries(targets)) {
    const mesh = byName.get(id);
    assert.ok(mesh, `missing ${id}`);
    const posAcc = gltf.accessors[mesh.primitives[0].attributes.POSITION];
    const h = posAcc.max[1] - posAcc.min[1];
    assert.ok(Math.abs(h - expectedH) < 0.03, `${id} height ${h.toFixed(3)} != ${expectedH}`);
    assert.ok(Math.abs(posAcc.min[1]) < 0.02, `${id} minY ${posAcc.min[1].toFixed(3)} not grounded`);
  }
});

test('14 bespoke stylized models are grounded and stay in majo-no-tabitabi linear albedo range', () => {
  const { buf, gltf, binOff } = parseGlb(GLB_PATH);
  const byName = new Map(gltf.meshes.map((m) => [m.name, m]));
  const bespoke = [
    'palm_a', 'palm_b', 'desert_cactus_a', 'desert_cactus_b', 'desert_mesa',
    'landmark_obelisk', 'landmark_ribs', 'landmark_vent', 'swamp_mushroom_a',
    'swamp_mushroom_b', 'coral_branch', 'coral_brain', 'coral_fan', 'beach_starfish',
  ];
  for (const id of bespoke) {
    const mesh = byName.get(id);
    assert.ok(mesh, `missing bespoke model ${id}`);
    const prim = mesh.primitives[0];
    const posAcc = gltf.accessors[prim.attributes.POSITION];
    assert.ok(Math.abs(posAcc.min[1]) < 0.02, `${id} not grounded (minY=${posAcc.min[1]})`);

    const colAcc = gltf.accessors[prim.attributes.COLOR_0];
    const bv = gltf.bufferViews[colAcc.bufferView];
    const off = binOff + (bv.byteOffset || 0) + (colAcc.byteOffset || 0);
    let sumL = 0;
    for (let i = 0; i < colAcc.count; i++) {
      const r = buf.readUInt16LE(off + i * 8) / 65535;
      const g = buf.readUInt16LE(off + i * 8 + 2) / 65535;
      const b = buf.readUInt16LE(off + i * 8 + 4) / 65535;
      sumL += (Math.max(r, g, b) + Math.min(r, g, b)) * 0.5;
    }
    const meanL = sumL / colAcc.count;
    assert.ok(meanL >= 0.03 && meanL <= 0.55, `${id} mean linear luminance ${meanL.toFixed(3)} outside reference band`);
  }
});
