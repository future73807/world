import test from 'node:test';
import assert from 'node:assert/strict';
import { clipPolyHalfPlane, computePageCurl, easePageCurl } from './pageCurlMath';

const W = 520;
const H = 640;

test('easePageCurl is strictly monotonic and hits exact 0 and 1 endpoints', () => {
  assert.equal(easePageCurl(0), 0);
  assert.equal(easePageCurl(1), 1);
  let prev = -1;
  for (let i = 0; i <= 100; i++) {
    const v = easePageCurl(i / 100);
    assert.ok(v > prev, `expected monotonic increase at step ${i}: ${v} <= ${prev}`);
    prev = v;
  }
});

test('forward page curl starts flat on right, curls diagonally mid-turn, and lands flat on left [0..W]', () => {
  const start = computePageCurl(0, 1, W, H);
  assert.equal(start.frontClip, 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)');
  assert.equal(start.curlIntensity, 0);

  const mid = computePageCurl(0.45, 1, W, H);
  // Corner lifted upward & leftward
  assert.ok(mid.cornerPos.x < 2 * W, `corner should move left: ${mid.cornerPos.x}`);
  assert.ok(mid.cornerPos.y < H, `corner should lift upward: ${mid.cornerPos.y}`);
  assert.ok(mid.backRotateDeg > 5, `back flap should rotate diagonally: ${mid.backRotateDeg}`);
  assert.ok(mid.underShadowOpacity > 0.25, 'cast shadow visible mid-turn');

  // Verify rigid transform maps Back-page bottom-left corner (0, H) EXACTLY to cornerPos
  const rad = (mid.backRotateDeg * Math.PI) / 180;
  const mappedX = mid.backOriginX - H * Math.sin(rad);
  const mappedY = mid.backOriginY + H * Math.cos(rad);
  assert.ok(Math.abs(mappedX - mid.cornerPos.x) < 1e-4, `X mismatch: ${mappedX} vs ${mid.cornerPos.x}`);
  assert.ok(Math.abs(mappedY - mid.cornerPos.y) < 1e-4, `Y mismatch: ${mappedY} vs ${mid.cornerPos.y}`);

  const end = computePageCurl(1, 1, W, H);
  assert.equal(end.backClip, 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)');
  assert.equal(end.backOriginX, 0);
  assert.equal(end.backOriginY, 0);
  assert.equal(end.backRotateDeg, 0);
});

test('backward page curl mirrors cleanly from left [0..W] and lands flat on right [W..2W]', () => {
  const mid = computePageCurl(0.45, -1, W, H);
  assert.ok(mid.cornerPos.x > 0, `corner should move right from 0: ${mid.cornerPos.x}`);
  assert.ok(mid.cornerPos.y < H, `corner should lift upward: ${mid.cornerPos.y}`);
  assert.ok(mid.backRotateDeg < -5, `backward flap should rotate opposite angle: ${mid.backRotateDeg}`);

  // Verify rigid transform maps Back-page bottom-right corner (W, H) EXACTLY to cornerPos
  const rad = (mid.backRotateDeg * Math.PI) / 180;
  const mappedX = mid.backOriginX + W * Math.cos(rad) - H * Math.sin(rad);
  const mappedY = mid.backOriginY + W * Math.sin(rad) + H * Math.cos(rad);
  assert.ok(Math.abs(mappedX - mid.cornerPos.x) < 1e-4, `X mismatch: ${mappedX} vs ${mid.cornerPos.x}`);
  assert.ok(Math.abs(mappedY - mid.cornerPos.y) < 1e-4, `Y mismatch: ${mappedY} vs ${mid.cornerPos.y}`);

  const end = computePageCurl(1, -1, W, H);
  assert.equal(end.backOriginX, W);
  assert.equal(end.backOriginY, 0);
  assert.equal(end.backRotateDeg, 0);
});

test('spine points never detach across entire curl trajectory', () => {
  for (let i = 1; i <= 99; i++) {
    const st = computePageCurl(i / 100, 1, W, H);
    // Fold endpoints stay on or right of the spine x = W for forward turn
    assert.ok(st.foldStart.x >= W - 0.5, `foldStart detached left of spine at p=${i / 100}: ${st.foldStart.x}`);
    assert.ok(st.foldEnd.x >= W - 0.5, `foldEnd detached left of spine at p=${i / 100}: ${st.foldEnd.x}`);
  }
});

test('clipPolyHalfPlane clips unit square cleanly along diagonal', () => {
  const sq = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ];
  const tri = clipPolyHalfPlane(sq, 1, 1, -15);
  assert.equal(tri.length, 3);
});
