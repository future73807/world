import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampMapCenter,
  computeInitialZoom,
  computeMapEnvelope,
  computePanLimits,
  computeZoomMin,
  pxPerBu,
} from './worldMapMath';

const STARTER_BOUNDS = { x0: -140, z0: -140, x1: 140, z1: 140 };

test('at minimum zoom, both horizontal and vertical pan lock to zero on widescreen and portrait viewports', () => {
  const env = computeMapEnvelope(STARTER_BOUNDS);
  for (const [w, h] of [
    [1440, 900],
    [1920, 1080],
    [1024, 768],
    [390, 844],
  ]) {
    const zMin = computeZoomMin(w, h, env);
    const { mx, mz } = computePanLimits(zMin, w, h, env);
    assert.ok(mx <= 1e-6, `expected mx=0 at zoomMin for ${w}x${h}, got ${mx}`);
    assert.ok(mz <= 1e-6, `expected mz=0 at zoomMin for ${w}x${h}, got ${mz}`);
  }
});

test('at initial zoom on 1440x900 and 1920x1080, vertical pan stays tightly bounded and keeps continent on screen', () => {
  const env = computeMapEnvelope(STARTER_BOUNDS);
  for (const [w, h] of [
    [1440, 900],
    [1920, 1080],
  ]) {
    const z = computeInitialZoom(w, h, env);
    const { mx, mz } = computePanLimits(z, w, h, env);
    const scale = pxPerBu(w, h, z);
    const vh = h / scale;
    // Vertical drag must stop cleanly at the exact coastal rim (never pushing the island off-screen)
    assert.ok(mz < env.contentHH * 0.6, `mz=${mz} too large for ${w}x${h}`);
    assert.ok(mz + vh * 0.5 <= env.limitHH + 1e-6, `viewport south edge exceeded limitHH on ${w}x${h}`);
    assert.ok(mx >= 0);

    // Extreme drag attempts clamp strictly to [-mx, +mx] and [-mz, +mz]
    const clampedDown = clampMapCenter(9999, 9999, z, w, h, env);
    const clampedUp = clampMapCenter(-9999, -9999, z, w, h, env);
    assert.equal(clampedDown.cx, env.cx + mx);
    assert.equal(clampedDown.cz, env.cz + mz);
    assert.equal(clampedUp.cx, env.cx - mx);
    assert.equal(clampedUp.cz, env.cz - mz);
  }
});

test('when zoomed in (2.2x), all four coastlines and coastal sea rims are equally reachable', () => {
  const env = computeMapEnvelope(STARTER_BOUNDS);
  const w = 1440;
  const h = 900;
  const z = 2.2;
  const scale = pxPerBu(w, h, z);
  const vw = w / scale;
  const vh = h / scale;
  const { mx, mz } = computePanLimits(z, w, h, env);

  // Viewport reaches symmetrically to env.limitHW on east/west and env.limitHH on north/south
  const eastReach = mx + vw * 0.5;
  const southReach = mz + vh * 0.5;
  assert.ok(Math.abs(eastReach - env.limitHW) < 1e-6, `eastReach=${eastReach} != limitHW=${env.limitHW}`);
  assert.ok(Math.abs(southReach - env.limitHH) < 1e-6, `southReach=${southReach} != limitHH=${env.limitHH}`);
});

test('rectangular explored continents respect independent X and Z half-extents', () => {
  const wideBounds = { x0: -220, z0: -90, x1: 220, z1: 90 };
  const env = computeMapEnvelope(wideBounds);
  assert.ok(env.limitHW > env.limitHH + 100);
  const z = 2.0;
  const { mx, mz } = computePanLimits(z, 1440, 900, env);
  assert.ok(mx > mz, 'wider continent should allow more horizontal travel than vertical travel at same zoom');
});
