import test from 'node:test';
import assert from 'node:assert/strict';
import {
  easeBookCover,
  easePaperLeaf,
  sampleBookCoverPose,
  samplePageTurnPose,
} from './bookMotion';

test('book cover open/close easing is strictly monotonic and hits exact 0 and 1 endpoints', () => {
  assert.equal(easeBookCover(0), 0);
  assert.equal(easeBookCover(1), 1);
  let prev = -1;
  for (let i = 0; i <= 40; i++) {
    const val = easeBookCover(i / 40);
    assert.ok(val >= prev, `non-monotonic at step ${i}: ${val} < ${prev}`);
    prev = val;
  }
});

test('book cover pose rests cleanly centered when closed and flat at -180deg when open', () => {
  const closed = sampleBookCoverPose(0);
  assert.equal(closed.bookTranslateX, -25);
  assert.equal(closed.coverAngle, 0);
  assert.equal(closed.pastHalf, false);
  assert.equal(closed.spineOpacity, 0);

  const open = sampleBookCoverPose(1);
  assert.equal(open.bookTranslateX, 0);
  assert.equal(open.bookRotateX, 0);
  assert.equal(open.bookScale, 1);
  assert.equal(open.coverAngle, -180);
  assert.equal(open.pastHalf, true);
  assert.equal(open.spineOpacity, 1);
  assert.ok(Math.abs(open.coverLiftZ) < 1e-9);
});

test('page turn leaf starts and lands completely flat with natural mid-swing corner lift and arch', () => {
  assert.equal(easePaperLeaf(0), 0);
  assert.equal(easePaperLeaf(1), 1);

  const start = samplePageTurnPose(0, 1);
  assert.equal(start.angleY, 0);
  assert.equal(start.tiltX, 0);
  assert.equal(start.twistZ, 0);
  assert.equal(start.liftZ, 0);
  assert.equal(start.shadowOpacity, 0);

  const mid = samplePageTurnPose(0.5, 1);
  assert.equal(mid.angleY, -90);
  assert.ok(mid.tiltX > 2.5 && mid.tiltX < 4.5, `expected subtle organic tiltX, got ${mid.tiltX}`);
  assert.ok(mid.liftZ > 10, `expected physical Z arch mid-turn, got ${mid.liftZ}`);
  assert.ok(mid.sheen > 0.2, `expected specular paper highlight mid-turn, got ${mid.sheen}`);

  const end = samplePageTurnPose(1, 1);
  assert.equal(end.angleY, -180);
  assert.ok(Math.abs(end.tiltX) < 1e-9);
  assert.ok(Math.abs(end.twistZ) < 1e-9);
  assert.ok(Math.abs(end.liftZ) < 1e-9);
  assert.ok(Math.abs(end.shadowOpacity) < 1e-9);
});
