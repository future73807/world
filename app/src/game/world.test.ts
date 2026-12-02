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
