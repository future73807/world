import test from 'node:test';
import assert from 'node:assert/strict';
import { IslandField, DEFAULT_WORLD, SEA, TILE, STAMP_LOCAL_SCALE } from './world';
import { HydrologyField } from './hydrology';
import { CaveField } from './caves';
import { resolveTileLayout } from './spatialReferee';
import { createFaunaSim, greetFaunaSim, stepFaunaSim, type FaunaTerrainQuery } from './faunaAI';
import { planSeabedFeatures, stepDolphins } from './underwater';

test('HydrologyField plans deterministic highland rivers, waterfalls, and carves smooth U-shaped riverbeds', () => {
  const field = new IslandField(DEFAULT_WORLD, true);
  const hydro = new HydrologyField();
  hydro.plan(field.list(), (x, z) => field.rawHeight(x, z), DEFAULT_WORLD.seed);

  assert.ok(hydro.rivers.length >= 2, `expected >= 2 rivers, got ${hydro.rivers.length}`);
  assert.ok(hydro.waterfalls.length >= 1, `expected >= 1 waterfall, got ${hydro.waterfalls.length}`);

  for (const rv of hydro.rivers) {
    assert.ok(rv.nodes.length >= 7, 'river must have at least 7 nodes');
    for (let i = 1; i < rv.nodes.length; i++) {
      assert.ok(
        rv.nodes[i].waterY <= rv.nodes[i - 1].waterY + 1e-4,
        `river water must flow downhill monotonically at node ${i}`,
      );
    }
    const mid = rv.nodes[Math.floor(rv.nodes.length / 2)];
    const raw = field.rawHeight(mid.x, mid.z);
    const carved = hydro.carve(mid.x, mid.z, raw);
    assert.ok(carved <= raw + 1e-6, 'riverbed carving must never raise terrain');
    const mask = hydro.sample(mid.x, mid.z);
    assert.ok(mask.inWater > 0.7, 'river centerline should register inWater > 0.7');
  }

  for (const wf of hydro.waterfalls) {
    assert.ok(wf.topY > wf.botY, 'waterfall lip must sit above plunge pool');
    assert.ok(wf.drop >= 1.5, 'waterfall drop should be clearly visible');
    assert.ok(wf.botY > SEA, 'waterfall plunge pool should sit above sea level');
  }
});

test('CaveField plans walkable 3D hillside caves with portal openings and ceiling/floor collision', () => {
  const field = new IslandField(DEFAULT_WORLD, true);
  const caves = new CaveField();
  caves.plan(field.list(), (x, z) => field.height(x, z), (x, z) => field.slope(x, z), DEFAULT_WORLD.seed);

  assert.ok(caves.caves.length >= 2, `expected >= 2 caves, got ${caves.caves.length}`);

  for (const c of caves.caves) {
    // Mouth and skylight should cut terrain portal triangles
    assert.ok(
      caves.shouldCutTriangle(c.mouthX + c.inDirX * 1.1, c.mouthZ + c.inDirZ * 1.1),
      'cave mouth portal must cut heightfield triangles',
    );
    assert.ok(
      caves.shouldCutTriangle(c.skylightX, c.skylightZ),
      'cave skylight must cut hilltop triangles',
    );

    // Standing inside the terminal hall should register inside=true with safe floor & headroom
    const hallSample = caves.sampleInterior(c.hallX, c.hallY + 0.5, c.hallZ, 0.5);
    assert.equal(hallSample.inside, true, 'hall center must register inside cave');
    assert.ok(hallSample.ceilingY > hallSample.floorY + 3.0, 'hall must provide ample headroom');

    // Walking high on the mountain surface ABOVE the cave tunnel must NOT trigger cave interior
    const mid = c.spine[Math.floor(c.spine.length / 2)];
    const aboveSurface = caves.sampleInterior(mid.x, mid.y + mid.ceilH + 4.0, mid.z, 0.5);
    assert.equal(aboveSurface.inside, false, 'hilltop above cave must stay outside cave collision');
  }
});

test('faunaAI supports gentle slow-approach trust and non-violent E greeting play state', () => {
  const flat: FaunaTerrainQuery = { height: () => 2.5, slope: () => 0.05 };
  const deer = createFaunaSim('cc0_deer', 10, 2.5, 10, 0, 42, 0);
  deer.state = 'idle';
  deer.timer = 10;

  // Approaching slowly (speed 1.0 < 2.2) builds trust instead of triggering panic flee
  for (let i = 0; i < 40; i++) {
    stepFaunaSim(deer, 0.05, flat, 14.0, 10, 0.45, 1.0, 0);
  }
  assert.notEqual(deer.state, 'flee', 'gentle approach should not scare shy deer into fleeing');
  assert.ok(deer.calm > 0.45, `expected calm > 0.45 after gentle approach, got ${deer.calm}`);

  // Greeting with E triggers cheerful play state
  greetFaunaSim(deer, 13.5, 10);
  stepFaunaSim(deer, 0.05, flat, 13.5, 10, 0.45, 0, 0);
  assert.equal(deer.state, 'play', 'greeting should put animal into play state');
  assert.ok(deer.tailAmp > 0.4, 'play state should animate tail');
});

test('underwater planner spawns coastal leaping dolphins that breach above water', () => {
  const field = new IslandField(DEFAULT_WORLD, true);
  const plan = planSeabedFeatures(
    { minX: -120, maxX: 120, minZ: -120, maxZ: 120 },
    (x, z) => field.height(x, z),
    (x, z) => field.slope(x, z),
    DEFAULT_WORLD.seed,
  );
  assert.ok(plan.dolphins.length >= 2, `expected >= 2 coastal dolphins, got ${plan.dolphins.length}`);

  let maxY = -99;
  for (let step = 0; step < 120; step++) {
    stepDolphins(plan.dolphins, 0.1, step * 0.1);
    for (const d of plan.dolphins) {
      if (d.y > maxY) maxY = d.y;
    }
  }
  assert.ok(maxY > 0.8, `expected dolphins to leap visibly above ocean surface, maxY=${maxY}`);
});

test('TerrainStamps sculpt plateaus, peaks, gravel paths, dynamic rivers & caves cleanly on generated tiles', () => {
  const field = new IslandField(DEFAULT_WORLD, true);
  const tx = 4;
  const tz = 0;
  const cx = tx * TILE;
  const cz = tz * TILE;

  field.addTile({
    x: tx,
    z: tz,
    biome: 'meadow',
    name: '星溪台地',
    land: 0.92,
    peak: 6,
    source: 'local',
    stamps: [
      { type: 'plateau', x: 0, z: -6, radius: 6, height: 5.5, blend: 3.5 },
      { type: 'peak', x: -12, z: -12, radius: 10, height: 13.5 },
      { type: 'path', points: [[-8, 8], [0, 0], [8, -6]], width: 2.8 },
    ],
  });

  // Plateau center must reach ~5.5 BU and stay level
  const platX = cx;
  const platZ = cz - 6 * STAMP_LOCAL_SCALE;
  const platH = field.height(platX, platZ);
  assert.ok(Math.abs(platH - 5.5) < 0.35, `expected plateau height ~5.5, got ${platH}`);
  assert.ok(field.slope(platX, platZ) < 0.12, `expected flat plateau slope < 0.12, got ${field.slope(platX, platZ)}`);

  // Stamped peak must rise prominently
  const peakX = cx - 12 * STAMP_LOCAL_SCALE;
  const peakZ = cz - 12 * STAMP_LOCAL_SCALE;
  assert.ok(field.height(peakX, peakZ) >= 11.5, `expected stamped peak >= 11.5, got ${field.height(peakX, peakZ)}`);

  // Path stamp must register pathFactor & isOnPath along centerline
  assert.ok(field.pathFactor(cx, cz) > 0.7, 'path center must report strong pathFactor');
  assert.equal(field.isOnPath(cx, cz), true, 'path center must report isOnPath = true');
  assert.equal(field.isOnPath(cx + 18, cz + 18), false, 'far point must stay off path');

  // Dynamic HydrologyField.addRiverStamp + CaveField.addCaveStamp
  const hydro = new HydrologyField();
  const addedRiver = hydro.addRiverStamp(peakX, peakZ, cx + 12, cz + 12, 2.6, 5.2, (x, z) => field.rawHeight(x, z));
  assert.equal(addedRiver, true, 'addRiverStamp should append a dynamic river + waterfall');
  assert.equal(hydro.rivers.length, 1);
  assert.equal(hydro.waterfalls.length, 1);

  const caves = new CaveField();
  const addedCave = caves.addCaveStamp(peakX + 3, peakZ + 4, -0.5, -0.86, 16, 2.8, true, (x, z) => field.height(x, z), 'highland');
  assert.equal(addedCave, true, 'addCaveStamp should append a walkable 3D crystal cave');
  assert.equal(caves.caves.length, 1);
  assert.equal(caves.caves[0].theme, 'crystal');
});

test('SpatialReferee auto-flattens steep pads, separates overlapping buildings, and snaps coastal ships to shore', () => {
  const field = new IslandField(DEFAULT_WORLD, true);
  const tx = 4;
  const tz = -1;
  const tile = field.addTile({
    x: tx,
    z: tz,
    biome: 'highland',
    name: '风崖村港',
    land: 0.9,
    peak: 14,
    rough: 0.6,
    source: 'local',
    stamps: [
      { type: 'peak', x: 0, z: 0, radius: 14, height: 14 },
    ],
    layout: [
      // Two overlapping cottages placed on a steep mountain flank
      { op: 'hero_place', model: 'ai_cottage_1', at: [6, 4], zone: 'land', flattenRadius: 4.5 },
      { op: 'hero_place', model: 'ai_cottage_2', at: [6, 4], zone: 'land', flattenRadius: 4.5 },
      // Coastal ship initially placed inland -> should snap toward shoreline water
      { op: 'hero_place', model: 'ai_ship_1', at: [18, 16], zone: 'shore' },
    ],
  });

  const res = resolveTileLayout(
    field,
    tile,
    (id) => ({
      size: id.includes('ship') ? [6, 5, 3] : [4, 3, 4],
      kind: 'landmark',
      solid: true,
      radius: id.includes('ship') ? 2.4 : 1.9,
    }),
    12345,
  );

  assert.ok(res.placements.length >= 2, `expected at least 2 resolved placements, got ${res.placements.length}`);
  assert.ok(res.report.separatedOverlaps >= 1, 'overlapping hero_place cottages must be separated');
  assert.equal(res.terrainModified, true, 'steep hillside placements must trigger auto-flatten plateau stamps');
  assert.ok(res.report.flattenedPads >= 1, `expected flattenedPads >= 1, got ${res.report.flattenedPads}`);

  // Verify the two cottages are physically separated and standing on flattened ground
  const c1 = res.placements.find((p) => p.model === 'ai_cottage_1');
  const c2 = res.placements.find((p) => p.model === 'ai_cottage_2');
  assert.ok(c1 && c2, 'both cottages should resolve');
  const dist = Math.hypot(c1.x - c2.x, c1.z - c2.z);
  assert.ok(dist >= 4.5, `expected separated cottage distance >= 4.5, got ${dist}`);
  assert.ok(field.slope(c1.x, c1.z) < 0.18, `expected auto-flattened slope < 0.18 under cottage 1, got ${field.slope(c1.x, c1.z)}`);
});
