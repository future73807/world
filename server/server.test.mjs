import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as ai from './ai.mjs';
import * as blender from './blender.mjs';
import { analyzeRegionScale, generateRegion } from './region.mjs';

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

test('built-in 3D CLI is always available without external blender.exe and builds valid GLB files', async () => {
  const info = blender.status();
  assert.equal(info.available, true);
  assert.equal(info.path, 'built-in');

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
    assert.equal(out.built[0].label, '海角灯塔');
    assert.equal(typeof out.built[0].material?.roughness, 'number');
    assert.equal(out.built[0].source, 'blender');
    const glbPath = path.join(tmpDir, 'test_lighthouse.glb');
    assert.equal(fs.existsSync(glbPath), true);
    const buf = fs.readFileSync(glbPath);
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF');
    assert.ok(buf.length > 500, 'GLB should contain real geometry');
    // Verify GLB JSON node names match assets.ts combine() convention (id + id__lod1)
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
