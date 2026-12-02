import test from 'node:test';
import assert from 'node:assert/strict';
import { planSeabedFeatures, stepFishSchools, stepJellyfish, stepMantaRays } from './underwater';

test('planSeabedFeatures populates kelp, anemones, clams, fish, jellyfish, and manta rays across coastal reefs', () => {
  // Synthetic coastal island: dry center (r < 20), sloping coral shelf (-0.5 to -7.5) outside
  const heightFn = (x: number, z: number) => {
    const r = Math.hypot(x, z);
    if (r < 18) return 2.5;
    return Math.max(-8.8, -(r - 18) * 0.26);
  };
  const slopeFn = () => 0.18;

  const plan = planSeabedFeatures(
    { minX: -58, maxX: 58, minZ: -58, maxZ: 58 },
    heightFn,
    slopeFn,
    1337,
  );

  assert.ok(plan.kelp.length >= 60, `expected lush kelp forest, got ${plan.kelp.length}`);
  assert.ok(plan.anemones.length >= 50, `expected sea anemones, got ${plan.anemones.length}`);
  assert.ok(plan.clams.length >= 15, `expected giant pearl clams, got ${plan.clams.length}`);
  assert.ok(plan.fish.length >= 40, `expected swimming fish schools, got ${plan.fish.length}`);
  assert.ok(plan.jellies.length >= 10, `expected bioluminescent jellyfish, got ${plan.jellies.length}`);
  assert.ok(plan.mantas.length >= 4, `expected gliding manta rays, got ${plan.mantas.length}`);

  // Every kelp stalk must remain submerged beneath the water surface (y + height <= -0.1)
  for (const k of plan.kelp) {
    assert.ok(k.y < -0.9, `kelp base should be underwater: ${k.y}`);
    assert.ok(k.y + k.height < -0.1, `kelp tip should stay below surface: ${k.y + k.height}`);
  }
});

test('stepFishSchools keeps fish submerged, clears the seabed, and evades the slime', () => {
  const heightFn = () => -4.5;
  const plan = planSeabedFeatures(
    { minX: -30, maxX: 30, minZ: -30, maxZ: 30 },
    heightFn,
    () => 0.1,
    99,
  );
  assert.ok(plan.fish.length > 0);
  const f0 = plan.fish[0];
  const startX = f0.x;
  const startZ = f0.z;

  // Step normally for 3 seconds
  for (let i = 0; i < 60; i++) {
    stepFishSchools(plan.fish, 0.05, i * 0.05, 999, 0, 999, heightFn);
  }
  const moved = Math.hypot(f0.x - startX, f0.z - startZ);
  assert.ok(moved > 0.25, `fish should swim smoothly along school path, moved=${moved}`);

  for (const f of plan.fish) {
    assert.ok(f.y <= -0.32, `fish must stay below surface: ${f.y}`);
    assert.ok(f.y >= heightFn() + 0.3, `fish must stay above seabed: ${f.y}`);
  }

  // Place player right beside fish[0] and verify evasive push
  const nearX = f0.x - 0.5;
  const nearY = f0.y;
  const nearZ = f0.z - 0.5;
  const distBefore = Math.hypot(f0.x - nearX, f0.z - nearZ);
  for (let i = 0; i < 12; i++) {
    stepFishSchools(plan.fish, 0.05, 3 + i * 0.05, nearX, nearY, nearZ, heightFn);
  }
  const distAfter = Math.hypot(f0.x - nearX, f0.z - nearZ);
  assert.ok(distAfter > distBefore, `fish should dart away from nearby slime (${distBefore} -> ${distAfter})`);
});

test('stepJellyfish and stepMantaRays animate smoothly inside safe underwater depth bounds', () => {
  const heightFn = () => -6.2;
  const plan = planSeabedFeatures(
    { minX: -45, maxX: 45, minZ: -45, maxZ: 45 },
    heightFn,
    () => 0.1,
    555,
  );
  assert.ok(plan.jellies.length > 0);
  assert.ok(plan.mantas.length > 0);

  const m0 = plan.mantas[0];
  const mStart = { x: m0.x, z: m0.z };
  for (let i = 0; i < 40; i++) {
    stepJellyfish(plan.jellies, 0.05, i * 0.05);
    stepMantaRays(plan.mantas, 0.05, i * 0.05);
  }

  for (const j of plan.jellies) {
    assert.ok(j.y <= -0.55 && j.y >= j.minY - 0.01, `jellyfish depth out of bounds: ${j.y}`);
  }
  const mMoved = Math.hypot(m0.x - mStart.x, m0.z - mStart.z);
  assert.ok(mMoved > 1.0, `manta ray should glide across the reef, moved=${mMoved}`);
  for (const m of plan.mantas) {
    assert.ok(m.y <= -1.0, `manta ray must stay submerged: ${m.y}`);
  }
});
