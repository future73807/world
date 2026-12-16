import test from 'node:test';
import assert from 'node:assert/strict';
import { IslandField, SEA, TILE } from './world';

test('IslandField carves an enclosed underwater lake basin surrounded by dry lakeside shore and dry multi-tile expansion', () => {
  const field = new IslandField(108);
  field.addTile({
    x: 2,
    z: 3,
    biome: 'meadow',
    name: '虹光碧湖',
    source: 'ai',
    land: 0.94,
    peak: 7,
    feature: 'lake',
    waterStyle: 'rainbow',
    lakeRadius: 18,
    extent: 3,
    props: [],
    extra: [],
  });
  field.addTile({
    x: 3,
    z: 3,
    biome: 'meadow',
    source: 'ai',
    land: 0.9,
    peak: 6,
    feature: 'none',
    props: [],
    extra: [],
  });
  field.addTile({
    x: 2,
    z: 4,
    biome: 'meadow',
    source: 'ai',
    land: 0.9,
    peak: 6,
    feature: 'none',
    props: [],
    extra: [],
  });

  const zones = field.specialWaterZones();
  assert.equal(zones.length, 1);
  assert.equal(zones[0].style, 'rainbow');
  assert.ok(zones[0].r >= 11 && zones[0].r <= 20, `expected lake zone radius 11..20, got ${zones[0].r}`);

  const centerH = field.height(zones[0].x, zones[0].z);
  assert.ok(centerH < SEA - 1.5, `expected lake center submerged below SEA-1.5, got ${centerH}`);

  // Check enclosing lakeside meadow rim around all 4 cardinal directions
  const lakeFeature = field.get(2, 3)!.feature!;
  const rimDist = lakeFeature.r * 1.18;
  const rimHeights = [
    field.height(lakeFeature.x + rimDist, lakeFeature.z),
    field.height(lakeFeature.x - rimDist, lakeFeature.z),
    field.height(lakeFeature.x, lakeFeature.z + rimDist),
    field.height(lakeFeature.x, lakeFeature.z - rimDist),
  ];
  for (const h of rimHeights) {
    assert.ok(h > SEA + 0.8, `expected dry lakeside rim > SEA+0.8, got ${h} (all=${rimHeights.join(',')})`);
  }

  // Expanded neighboring tiles over open ocean must also rise cleanly above sea level
  assert.ok(field.height(3 * TILE, 3 * TILE) > SEA + 1.0, 'expected expanded tile (3,3) center above SEA+1.0');
  assert.ok(field.height(2 * TILE, 4 * TILE) > SEA + 1.0, 'expected expanded tile (2,4) center above SEA+1.0');
  // And the shared border between (2,3) and (3,3) should be connected dry land
  assert.ok(field.height(2.5 * TILE, 3 * TILE) > SEA + 0.5, 'expected cohesive dry land across (2,3)-(3,3) border');

  assert.ok(Math.abs(zones[0].x - 2 * TILE) < 5);
  assert.ok(Math.abs(zones[0].z - 3 * TILE) < 5);
});

test('adjacent generated tiles fuse seamlessly across shared borders and 2x2 corners without pinched notches', () => {
  const field = new IslandField(20261121);
  for (const [x, z] of [
    [-4, -1],
    [-3, -1],
    [-4, 0],
    [-3, 0],
  ]) {
    field.addTile({
      x,
      z,
      biome: 'meadow',
      name: '测试大陆',
      source: 'ai',
      land: 0.9,
      peak: 6.5,
      feature: 'none',
      props: [],
      extra: [],
    });
  }
  // Shared edge midpoints and central 2x2 junction must remain solid dry land (zero pinched bead waists)
  const probes: [string, number, number][] = [
    ['west-east border north', -3.5 * TILE, -1 * TILE],
    ['west-east border south', -3.5 * TILE, 0 * TILE],
    ['north-south border west', -4 * TILE, -0.5 * TILE],
    ['north-south border east', -3 * TILE, -0.5 * TILE],
    ['central 2x2 junction', -3.5 * TILE, -0.5 * TILE],
  ];
  for (const [label, px, pz] of probes) {
    const h = field.height(px, pz);
    assert.ok(h > SEA + 0.8, `expected ${label} (${px},${pz}) to fuse solidly above SEA+0.8, got ${h.toFixed(2)}`);
  }

  // Verify mapColor aligns dry shore down to h = 0.08 (matching 3D waterline SEA = 0) instead of painting dry beaches blue
  const shoreRgb = new Float32Array(3);
  const waterRgb = new Float32Array(3);
  field.mapColor(-3.5 * TILE, -0.5 * TILE, 0.08, shoreRgb);
  field.mapColor(-3.5 * TILE, -0.5 * TILE, -1.5, waterRgb);
  assert.ok(shoreRgb[0] > shoreRgb[2], `dry beach at h=0.08 should render warm shore tone (r>b), got [${shoreRgb}]`);
  assert.ok(waterRgb[2] > waterRgb[0], `submerged seabed at h=-1.5 should render cool water tone (b>r), got [${waterRgb}]`);
});
