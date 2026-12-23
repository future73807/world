import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ai from './server/ai.mjs';
import * as blender from './server/blender.mjs';
import { BLENDER_URLS, installPortableBlender } from './server/install-blender.mjs';
import { analyzeRegionScale, critiqueRegion, generateRegion } from './server/region.mjs';
import { MistIslesFusionRouter } from './training/fusion_router.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const GLB_PATH = path.join(ROOT, 'app', 'public', 'models', 'prefabs.glb');
const MANIFEST_PATH = path.join(ROOT, 'app', 'public', 'models', 'prefabs.json');
const REPORT_PATH = path.join(ROOT, 'models', 'renders', 'build_report.json');
const BIOMES_PATH = path.join(ROOT, 'app', 'src', 'game', 'biomes.ts');

function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.toString('ascii', 0, 4), 'glTF', 'valid GLB magic');
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binOff = 20 + jsonLen + 8;
  return { buf, gltf, binOff };
}

function meshTriangles(gltf, mesh) {
  let total = 0;
  for (const primitive of mesh.primitives) {
    const index = primitive.indices;
    if (index !== undefined) total += gltf.accessors[index].count / 3;
    else total += gltf.accessors[primitive.attributes.POSITION].count / 3;
  }
  return total;
}

// --------------------------------------------------------------------------- 1. Server, AI & 3D Region Pipeline

test('ai.buildRequest supports OpenAI, Anthropic, and Gemini API formats with thinking & token limits', () => {
  const openai = ai.buildRequest(
    {
      format: 'openai',
      base_url: 'https://www.aiping.cn/api/v1/',
      model: 'GLM-5.3-Flash',
      key: 'test-key',
      thinking: 'low',
      max_output_tokens: 128000,
    },
    { system: 'sys', user: 'hi', maxTokens: 4096, json: true },
  );
  assert.equal(openai.url, 'https://www.aiping.cn/api/v1/chat/completions');
  assert.equal(openai.headers.Authorization, 'Bearer test-key');
  assert.equal(openai.body.model, 'GLM-5.3-Flash');
  assert.equal(openai.body.reasoning_effort, 'low');
  assert.equal(openai.body.max_tokens, 4096);

  const anthropic = ai.buildRequest(
    {
      format: 'anthropic',
      base_url: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-4',
      key: 'ant-key',
      thinking: 'medium',
      max_output_tokens: 16384,
    },
    { system: 'sys', user: 'hi', maxTokens: 8192 },
  );
  assert.equal(anthropic.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(anthropic.headers['x-api-key'], 'ant-key');
  assert.equal(anthropic.body.thinking?.type, 'enabled');
  assert.equal(anthropic.body.thinking?.budget_tokens, 2048);

  const gemini = ai.buildRequest(
    {
      format: 'gemini',
      base_url: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash',
      key: 'gem-key',
      thinking: 'off',
      max_output_tokens: 8192,
    },
    { system: 'sys', user: 'hi', json: true },
  );
  assert.match(gemini.url, /\/models\/gemini-2\.5-flash:generateContent\?key=gem-key$/);
  assert.equal(gemini.body.generationConfig.thinkingConfig.thinkingBudget, 0);
  assert.equal(gemini.body.generationConfig.responseMimeType, 'application/json');
});

test('ai.extractJson strips <think> blocks and markdown fences, and validateBaseUrl blocks SSRF metadata hosts', () => {
  const parsed = ai.extractJson('<think>internal reasoning</think>\n```json\n{"biome":"snow","land":0.88}\n```');
  assert.deepEqual(parsed, { biome: 'snow', land: 0.88 });

  assert.throws(() => ai.validateBaseUrl('http://169.254.169.254/latest/meta-data'), /内部元数据/);
  assert.throws(() => ai.validateBaseUrl('file:///etc/passwd'), /http 或 https/);
});

test('ai.buildRequest encodes multimodal base64 images cleanly for OpenAI, Anthropic, and Gemini', () => {
  const sampleImg = 'data:image/jpeg;base64,' + 'A'.repeat(64);

  const oa = ai.buildRequest(
    { format: 'openai', base_url: 'https://api.example.com/v1', model: 'gpt-4o-mini', key: 'k' },
    { user: 'inspect', images: [sampleImg], json: true },
  );
  assert.ok(Array.isArray(oa.body.messages[0].content));
  assert.equal(oa.body.messages[0].content[1].type, 'image_url');
  assert.equal(oa.body.messages[0].content[1].image_url.url, sampleImg);

  const ant = ai.buildRequest(
    { format: 'anthropic', base_url: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4', key: 'k' },
    { user: 'inspect', images: [sampleImg] },
  );
  assert.ok(Array.isArray(ant.body.messages[0].content));
  assert.equal(ant.body.messages[0].content[0].type, 'image');
  assert.equal(ant.body.messages[0].content[0].source.media_type, 'image/jpeg');

  const gem = ai.buildRequest(
    { format: 'gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash', key: 'k' },
    { user: 'inspect', images: [sampleImg], json: true },
  );
  assert.equal(gem.body.contents[0].parts[1].inlineData.mimeType, 'image/jpeg');
});

test('3D model engine reports real Blender CLI or built-in Node fallback honestly and builds valid GLB files', async () => {
  const info = blender.status();
  assert.equal(info.available, true);
  if (info.realBlender) {
    assert.equal(info.engine, 'blender-cli');
    assert.ok(info.realPath.toLowerCase().includes('blender'));
  } else {
    assert.equal(info.path, 'built-in');
    assert.equal(info.engine, 'builtin-node');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mist-glb-test-'));
  try {
    const out = await blender.buildModels(
      {
        models: [
          {
            id: 'test_lighthouse',
            name: '海角灯塔',
            kind: 'landmark',
            parts: [
              { type: 'lighthouse', at: [0, 0, 0], r: 1.6, h: 8.5, color: '#f5f1e6', color2: '#d9483b' },
            ],
          },
        ],
      },
      tmpDir,
    );
    assert.equal(out.built.length, 1);
    assert.equal(out.realBlender, info.realBlender);
    assert.equal(out.engine, info.engine);
    assert.equal(out.built[0].label, '海角灯塔');
    assert.equal(typeof out.built[0].material?.roughness, 'number');
    assert.equal(out.built[0].source, 'blender');
    const glbPath = path.join(tmpDir, 'test_lighthouse.glb');
    assert.equal(fs.existsSync(glbPath), true);
    const buf = fs.readFileSync(glbPath);
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF');
    assert.ok(buf.length > 500, 'GLB should contain real geometry');
    const jsonLen = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
    const nodeNames = gltf.nodes.map((n) => n.name);
    assert.ok(nodeNames.includes('test_lighthouse'), `missing root LOD0 node name in ${nodeNames}`);
    assert.ok(nodeNames.includes('test_lighthouse__lod1'), `missing LOD1 node name in ${nodeNames}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('layered region planner honors user wish over open ocean and synthesizes custom 3D models when absent from catalog', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mist-region-test-'));
  try {
    const result = await generateRegion(
      {
        wish: '一座建有灯塔和风车的雪山岛屿',
        seed: 42,
        tile: { x: 4, z: 3 },
        climate: { temp: 0.5, moist: 0.5, biome: 'ocean', land: 0.1, peak: 2 },
        context: { neighbours: [], nearbyModels: [], player: { x: 0, z: 12 } },
      },
      { aiConfig: { enabled: false }, genDir: tmpDir, onStage: () => {} },
    );

    assert.equal(result.spec.biome, 'snow');
    assert.ok(result.spec.land >= 0.78, `expected land >= 0.78 over open ocean, got ${result.spec.land}`);
    assert.equal(typeof result.spec.feature, 'string');
    assert.equal(result.summary.blenderUsed, true);
    assert.ok(result.models.some((m) => m.id.includes('lighthouse')));
    assert.ok(result.models.some((m) => m.id.includes('windmill')));
    assert.equal(typeof result.models[0].material?.roughness, 'number');
    assert.ok(fs.existsSync(path.join(tmpDir, `${result.models[0].id}.glb`)));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('analyzeRegionScale automatically picks appropriate 1-4 tile area based on spatial scope', () => {
  assert.equal(analyzeRegionScale('一座孤岛灯塔').extent, 1);
  assert.equal(analyzeRegionScale('宁静的樱花村庄').extent, 2);
  assert.equal(analyzeRegionScale('彩虹湖泊').extent, 3);
  assert.equal(analyzeRegionScale('宏伟的连绵雪山脉').extent, 4);
  assert.ok(analyzeRegionScale('彩虹湖泊').why.length > 0);
});

test('Rainbow Lake wish generates enclosed rainbow lake basin, 3-tile extent, and glowing 3D rainbow arch GLB', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mist-rainbow-lake-'));
  try {
    const result = await generateRegion(
      {
        wish: '彩虹湖泊',
        seed: 108,
        tile: { x: 2, z: 3 },
        climate: { temp: 0.45, moist: 0.45, biome: 'ocean', land: 0.05, peak: 1 },
        context: { neighbours: [], nearbyModels: [], player: { x: 0, z: 12 } },
      },
      { aiConfig: { enabled: false }, genDir: tmpDir, onStage: () => {} },
    );

    assert.equal(result.spec.feature, 'lake');
    assert.equal(result.spec.waterStyle, 'rainbow');
    assert.equal(result.spec.extent, 3);
    assert.ok(typeof result.spec.extentWhy === 'string' && result.spec.extentWhy.length > 0);
    assert.ok((result.spec.lakeRadius ?? 0) >= 16, `expected wide lakeRadius >= 16, got ${result.spec.lakeRadius}`);
    assert.ok(result.spec.land >= 0.85, `expected high land coverage around lake, got ${result.spec.land}`);

    const rainbowModel = result.models.find((m) => m.id.includes('rainbow'));
    assert.ok(rainbowModel, 'expected glowing 3D rainbow arch model');
    assert.ok(fs.existsSync(path.join(tmpDir, `${rainbowModel.id}.glb`)));
    const glb = fs.readFileSync(path.join(tmpDir, `${rainbowModel.id}.glb`));
    assert.equal(glb.subarray(0, 4).toString('ascii'), 'glTF');
    assert.ok(glb.length > 2000, 'rainbow arch GLB should contain multi-band arc geometry');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Rainbow Castle wish generates a themed rainbow castle without unrelated water arch spam', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mist-rainbow-castle-'));
  try {
    const result = await generateRegion(
      {
        wish: '彩虹城堡',
        seed: 202,
        tile: { x: 3, z: 2 },
        climate: { temp: 0.55, moist: 0.55, biome: 'ocean', land: 0.05, peak: 1 },
        context: { neighbours: [], nearbyModels: [], player: { x: 0, z: 12 } },
      },
      { aiConfig: { enabled: false }, genDir: tmpDir, onStage: () => {} },
    );

    const castleModel = result.models.find((m) => m.id.includes('rainbow_castle'));
    assert.ok(castleModel, 'expected themed rainbow castle model');
    assert.equal(result.models.some((m) => m.id.includes('rainbow_arch')), false, 'should not inject unrelated water rainbow arch');
    assert.equal(result.models.some((m) => m.id.includes('prism_cluster')), false, 'should not inject unrelated prism cluster');
    const glb = fs.readFileSync(path.join(tmpDir, `${castleModel.id}.glb`));
    assert.equal(glb.subarray(0, 4).toString('ascii'), 'glTF');
    assert.ok(glb.length > 15000, `rainbow castle GLB should contain detailed turrets/battlements/gatehouse (got ${glb.length}B)`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Scene Graph generator emits explicit stamps, layout, differentiated subtiles, and valid cottage roof normals', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mist-scenegraph-test-'));
  try {
    const result = await generateRegion(
      {
        wish: '有灯塔、樱花村庄、石灯笼小路、瀑布和水晶洞窟的海湾',
        seed: 77,
        tile: { x: 4, z: -2 },
        climate: { temp: 0.52, moist: 0.58, biome: 'ocean', land: 0.05, peak: 1 },
        context: { neighbours: [], nearbyModels: [], player: { x: 0, z: 12 } },
      },
      { aiConfig: { enabled: false }, genDir: tmpDir, onStage: () => {} },
    );

    assert.equal(result.spec.extent, 3);
    assert.ok(Array.isArray(result.spec.stamps) && result.spec.stamps.length >= 2);
    assert.ok(result.spec.stamps.some((s) => s.type === 'path'));
    assert.ok(Array.isArray(result.spec.layout) && result.spec.layout.length >= 2);
    assert.ok(result.spec.layout.some((l) => l.op === 'hero_place' && l.model.includes('lighthouse')));
    assert.ok(result.spec.layout.some((l) => l.op === 'cluster' && l.model.includes('cottage')));
    assert.ok(result.spec.layout.some((l) => l.op === 'line_along' && l.model.includes('lantern')));

    assert.ok(Array.isArray(result.spec.subtiles) && result.spec.subtiles.length === 2);
    const allStamps = [
      ...(result.spec.stamps || []),
      ...result.spec.subtiles.flatMap((st) => st.stamps || []),
    ];
    assert.ok(allStamps.some((s) => s.type === 'river_fall'));
    assert.ok(allStamps.some((s) => s.type === 'cave' && s.crystal === true));

    const activeInfo = blender.status();
    assert.equal(result.summary.realBlender, activeInfo.realBlender);
    assert.equal(result.summary.engine, activeInfo.engine);
    assert.ok(result.summary.sceneGraph.stamps >= 4);

    const critique = await critiqueRegion(
      { wish: '测试', spec: result.spec, images: [] },
      { aiConfig: { enabled: false }, genDir: tmpDir },
    );
    assert.equal(critique.ok, true);
    assert.equal(critique.skipped, true);

    const nodeOut = await blender.buildModels(
      {
        models: [
          {
            id: 'node_cottage_check',
            name: '木屋法线校验',
            kind: 'detail',
            parts: [{ type: 'house', at: [0, 0, 0], w: 3.8, d: 3.2, h: 2.7, color: '#f3ebdc', color2: '#c4523c' }],
          },
        ],
      },
      tmpDir,
      { preferReal: false },
    );
    assert.equal(nodeOut.realBlender, false);
    const glb = fs.readFileSync(path.join(tmpDir, 'node_cottage_check.glb'));
    const jsonLen = glb.readUInt32LE(12);
    const gltf = JSON.parse(glb.subarray(20, 20 + jsonLen).toString('utf8'));
    const binStart = 20 + jsonLen + 8;
    const prim = gltf.meshes[0].primitives[0];
    const posAcc = gltf.accessors[prim.attributes.POSITION];
    const nrmAcc = gltf.accessors[prim.attributes.NORMAL];
    const posBv = gltf.bufferViews[posAcc.bufferView];
    const nrmBv = gltf.bufferViews[nrmAcc.bufferView];
    const posArr = new Float32Array(glb.buffer, glb.byteOffset + binStart + posBv.byteOffset, posAcc.count * 3);
    const nrmArr = new Float32Array(glb.buffer, glb.byteOffset + binStart + nrmBv.byteOffset, nrmAcc.count * 3);
    let roofVerts = 0;
    let upwardRoofVerts = 0;
    for (let i = 0; i < posAcc.count; i++) {
      const y = posArr[i * 3 + 1];
      const ny = nrmArr[i * 3 + 1];
      if (y >= 2.9 && Math.abs(ny) > 0.15 && Math.abs(ny) < 0.95) {
        roofVerts++;
        if (ny > 0) upwardRoofVerts++;
      }
    }
    assert.ok(roofVerts >= 18, `expected sloped roof vertices >= 18, got ${roofVerts}`);
    assert.equal(upwardRoofVerts, roofVerts, `all cottage roof slopes must face outward/upward (${upwardRoofVerts}/${roofVerts})`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('installPortableBlender exposes verified mirrors and detects installed portable Blender cleanly', async () => {
  assert.ok(BLENDER_URLS.length >= 3, 'should provide at least 3 download mirrors');
  const prog = [];
  const res = await installPortableBlender({
    onProgress: (p, d) => prog.push({ p, d }),
  });
  assert.equal(res.ok, true);
  assert.ok(res.path && res.version, 'should report installed blender path and version');
  assert.ok(prog.some((x) => x.p === 1), 'should emit 100% completion progress');
});

// --------------------------------------------------------------------------- 2. Local Offline Fusion Small Model

test('local offline fusion router matches Python evaluation predictions across all 160 held-out samples', async () => {
  const report = JSON.parse(fs.readFileSync(path.join(ROOT, 'training', 'eval_report.json'), 'utf8'));
  const router = await new MistIslesFusionRouter().init();
  const allChecks = [
    ...report.wiki_test_samples,
    ...report.unseen_samples,
    ...report.zero_shot_samples,
  ];
  let exact = 0;
  for (const item of allChecks) {
    const got = await router.predict(item.wish);
    const exp = item.pred;
    const ok =
      got.biome === exp.biome &&
      got.extent === exp.extent &&
      got.water === exp.water &&
      got.feature === exp.feature &&
      JSON.stringify(got.flags) === JSON.stringify(exp.flags);
    if (ok) exact++;
  }
  assert.equal(exact, allChecks.length, `expected 100% parity (${exact}/${allChecks.length})`);
});

// --------------------------------------------------------------------------- 3. Prefab Model Library & Biome Integrity

test('prefabs.glb & prefabs.json pass full integrity, LOD, normal, color, collider, and grounding checks', () => {
  const { buf, gltf, binOff } = parseGlb(GLB_PATH);
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const report = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8'));
  const models = manifest.models;
  const ids = Object.keys(models).sort();
  const byName = new Map(gltf.meshes.map((m) => [m.name, m]));

  assert.equal(manifest.version, 2);
  assert.equal(ids.length, 156);
  const builtIds = ids.filter((id) => models[id].source !== 'majo-no-tabitabi (CC0)');
  assert.equal(builtIds.length, 55);
  assert.equal(report.rebuilt.length, 47);
  assert.equal(report.kept.length, 8);

  const meshNames = gltf.meshes.map((m) => m.name);
  assert.equal(new Set(meshNames).size, meshNames.length, 'GLB contains duplicate mesh names');
  assert.equal(meshNames.some((n) => /\.\d+$/.test(n)), false, 'GLB contains suffixed mesh names');

  for (const mesh of gltf.meshes) {
    const prim = mesh.primitives[0];
    assert.ok(prim.attributes.POSITION !== undefined && prim.attributes.COLOR_0 !== undefined, `${mesh.name} missing POSITION or COLOR_0`);
    assert.ok(prim.attributes.NORMAL !== undefined, `${mesh.name} missing authored NORMAL`);
    const nAcc = gltf.accessors[prim.attributes.NORMAL];
    const bv = gltf.bufferViews[nAcc.bufferView];
    const off = binOff + (bv.byteOffset || 0) + (nAcc.byteOffset || 0);
    const step = Math.max(1, Math.floor(nAcc.count / 12));
    for (let i = 0; i < nAcc.count; i += step) {
      const len = Math.hypot(
        buf.readFloatLE(off + i * 12),
        buf.readFloatLE(off + i * 12 + 4),
        buf.readFloatLE(off + i * 12 + 8),
      );
      assert.ok(Number.isFinite(len) && len > 0.85 && len < 1.15, `${mesh.name} normal[${i}] non-unit len=${len}`);
    }
  }

  const expectedMeshes = new Set();
  for (const id of ids) {
    const entry = models[id];
    assert.ok(Array.isArray(entry.size) && entry.size.length === 3 && entry.size.every((v) => v > 0 && Number.isFinite(v)), `${id} invalid size`);
    const near = byName.get(id);
    const lod = byName.get(`${id}__lod1`);
    assert.ok(near && lod, `${id} missing near or LOD mesh`);
    expectedMeshes.add(id);
    expectedMeshes.add(`${id}__lod1`);

    let nearTris = meshTriangles(gltf, near);
    let lodTris = meshTriangles(gltf, lod);
    if (entry.glow) {
      const glow = byName.get(`${id}__glow`);
      const glowLod = byName.get(`${id}__glow__lod1`);
      assert.ok(glow && glowLod, `${id} missing glow mesh or glow LOD`);
      nearTris += meshTriangles(gltf, glow);
      lodTris += meshTriangles(gltf, glowLod);
      expectedMeshes.add(`${id}__glow`);
      expectedMeshes.add(`${id}__glow__lod1`);
    }

    assert.equal(nearTris, entry.tris, `${id} near tris mismatch`);
    assert.equal(lodTris, entry.lod1Tris, `${id} LOD tris mismatch`);
    assert.ok(lodTris <= nearTris, `${id} LOD tris > near tris`);
    if (report.rebuilt.includes(id)) {
      assert.ok(Math.abs(entry.base + entry.sink) <= 0.002, `${id} not seated at ground level`);
    }
    const colliders = entry.collide === false ? [] : Array.isArray(entry.collide) ? entry.collide : [entry.collide];
    for (const c of colliders) {
      assert.ok(Number.isFinite(c.r) && c.r > 0 && Number.isFinite(c.h) && c.h > 0, `${id} invalid collider`);
    }
    if (entry.kind === 'tree') assert.notEqual(entry.collide, false, `${id} tree has no collision`);
  }
  assert.equal(expectedMeshes.size, meshNames.length, 'unexpected extra or missing meshes in prefabs.glb');
});

test('biomes.ts prop references, wildlife heights, and bespoke models are valid and grounded', () => {
  const { buf, gltf, binOff } = parseGlb(GLB_PATH);
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const byName = new Map(gltf.meshes.map((m) => [m.name, m]));

  const src = fs.readFileSync(BIOMES_PATH, 'utf8');
  const used = new Set();
  for (const m of src.matchAll(/\b[RS]\(\s*'([^']+)'/g)) used.add(m[1]);
  assert.ok(used.size >= 80);
  for (const id of used) {
    assert.ok(manifest.models[id] && byName.has(id), `biomes.ts references missing model ${id}`);
  }

  const wildlifeTargets = {
    cc0_deer: 1.55,
    cc0_fox: 0.72,
    cc0_hedgehog: 0.26,
    cc0_cat: 0.48,
    cc0_chicken: 0.42,
    cc0_cow: 1.45,
    cc0_frog: 0.12,
  };
  for (const [id, expectedH] of Object.entries(wildlifeTargets)) {
    const mesh = byName.get(id);
    assert.ok(mesh, `missing ${id}`);
    const posAcc = gltf.accessors[mesh.primitives[0].attributes.POSITION];
    const h = posAcc.max[1] - posAcc.min[1];
    assert.ok(Math.abs(h - expectedH) < 0.03, `${id} height ${h.toFixed(3)} != ${expectedH}`);
    assert.ok(Math.abs(posAcc.min[1]) < 0.02, `${id} minY ${posAcc.min[1].toFixed(3)} not grounded`);
  }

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
