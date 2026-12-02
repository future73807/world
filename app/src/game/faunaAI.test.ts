import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FAUNA_RIGS,
  createFaunaSim,
  stepFaunaSim,
  pickNextState,
  type FaunaTerrainQuery,
  type FaunaState,
} from './faunaAI';

const flatMeadow: FaunaTerrainQuery = {
  height: () => 2.5,
  slope: () => 0.05,
};

test('every island wildlife species defines anatomically valid rig dimensions', () => {
  const expected = ['cc0_deer', 'cc0_fox', 'cc0_cow', 'cc0_cat', 'cc0_hedgehog', 'cc0_chicken', 'cc0_frog'];
  for (const id of expected) {
    const r = FAUNA_RIGS[id];
    assert.ok(r, `missing rig for ${id}`);
    assert.ok(r.bodyH > 0.05, `${id} bodyH must be positive`);
    assert.ok(r.hipY > 0 && r.hipY < r.bodyH, `${id} hipY must lie inside body height`);
    assert.ok(r.neckY >= r.hipY && r.neckY < r.bodyH, `${id} neckY must sit above hipY`);
    assert.ok(r.eatDipRad > 0.25, `${id} eatDipRad should visibly dip head`);
    assert.ok(r.legTuckDrop > 0 && r.legTuckDrop < r.hipY * 0.95, `${id} legTuckDrop must stay grounded`);
    assert.ok(r.shadowRx > 0 && r.shadowRz > 0, `${id} shadow ellipse must be positive`);
  }
});

test('wildlife cycles naturally through walk, run, eat, sleep, and idle with smooth damped blends', () => {
  const seen = new Set<FaunaState>();
  let maxMove = 0;
  let maxEat = 0;
  let maxSleep = 0;

  for (let i = 0; i < 6; i++) {
    const sim = createFaunaSim('cc0_deer', 0, 2.5, 0, 0, 100 + i * 17, i);
    for (let step = 0; step < 900; step++) {
      stepFaunaSim(sim, 0.04, flatMeadow, 40, 40, 0.42);
      seen.add(sim.state);
      assert.ok(Number.isFinite(sim.x) && Number.isFinite(sim.z), 'coordinates stay finite');
      assert.ok(sim.eatBlend >= 0 && sim.eatBlend <= 1.001, 'eatBlend bounded 0..1');
      assert.ok(sim.sleepBlend >= 0 && sim.sleepBlend <= 1.001, 'sleepBlend bounded 0..1');
      assert.ok(sim.moveAmp >= 0 && sim.moveAmp <= 1.6, 'moveAmp bounded');
      maxMove = Math.max(maxMove, sim.moveAmp);
      maxEat = Math.max(maxEat, sim.eatBlend);
      maxSleep = Math.max(maxSleep, sim.sleepBlend);
    }
  }

  for (const st of ['walk', 'run', 'eat', 'sleep', 'idle'] as FaunaState[]) {
    assert.ok(seen.has(st), `expected wildlife to visit state "${st}", saw ${[...seen].join(', ')}`);
  }
  assert.ok(maxMove > 1.0, `expected lively run gallop amplitude > 1.0, got ${maxMove}`);
  assert.ok(maxEat > 0.9, `expected deep grazing eatBlend > 0.9, got ${maxEat}`);
  assert.ok(maxSleep > 0.9, `expected settled sleepBlend > 0.9, got ${maxSleep}`);
});

test('approaching player wakes sleeping shy animals into flee gallop and turns friendly animals curiously', () => {
  const deer = createFaunaSim('cc0_deer', 10, 2.5, 10, 0, 42, 2);
  deer.state = 'sleep';
  deer.sleepBlend = 1;
  deer.timer = 10;

  // Player approaches within deer wakeRadius & fleeRadius
  for (let i = 0; i < 60; i++) {
    stepFaunaSim(deer, 0.04, flatMeadow, 10, 8, 0.42);
  }
  assert.equal(deer.state, 'flee');
  assert.ok(deer.sleepBlend < 0.15, 'deer rises out of sleep smoothly');
  assert.ok(deer.moveAmp > 1.0, 'fleeing deer enters fast gallop');
  assert.ok(Math.hypot(deer.x - 10, deer.z - 8) > 3.5, 'fleeing deer moves away from player');

  // Calm cow stays non-fleeing and turns head curiously toward nearby player
  const cow = createFaunaSim('cc0_cow', 0, 2.5, 0, 0, 77, 1);
  cow.state = 'idle';
  cow.timer = 8;
  for (let i = 0; i < 40; i++) {
    stepFaunaSim(cow, 0.04, flatMeadow, 3, 4, 0.42);
  }
  assert.notEqual(cow.state, 'flee');
  assert.ok(cow.headYaw > 0.2, `expected cow to look toward player (+X), got headYaw=${cow.headYaw}`);
  assert.ok(cow.alertBlend > 0.2, 'cow registers curious alertness');
});

test('diurnal animals strongly prefer sleeping at night compared to bright midday', () => {
  let daySleeps = 0;
  let nightSleeps = 0;
  const trials = 600;
  const simDay = createFaunaSim('cc0_chicken', 0, 2.5, 0, 0, 501, 0);
  const simNight = createFaunaSim('cc0_chicken', 0, 2.5, 0, 0, 501, 0);

  for (let i = 0; i < trials; i++) {
    simDay.state = 'walk';
    simNight.state = 'walk';
    if (pickNextState(simDay, 0.48) === 'sleep') daySleeps++;
    if (pickNextState(simNight, 0.94) === 'sleep') nightSleeps++;
  }
  assert.ok(nightSleeps > daySleeps * 1.6, `expected more night sleeps (${nightSleeps}) than day sleeps (${daySleeps})`);
});

test('animals avoid water and steep cliffs while running', () => {
  const islandWithWater: FaunaTerrainQuery = {
    height: (x, z) => (Math.hypot(x, z) < 6 ? 2.4 : -1.5),
    slope: () => 0.08,
  };
  const fox = createFaunaSim('cc0_fox', 0, 2.4, 0, 0, 99, 3);
  fox.state = 'run';
  fox.timer = 20;

  for (let i = 0; i < 200; i++) {
    stepFaunaSim(fox, 0.04, islandWithWater, 50, 50, 0.5);
    assert.ok(islandWithWater.height(fox.x, fox.z) > 0.28, `fox stepped into water at (${fox.x}, ${fox.z})`);
  }
});

test('animals steer around solid tree trunks and boulders', () => {
  const withTree: FaunaTerrainQuery = {
    height: () => 2.5,
    slope: () => 0.04,
    isBlocked: (x, z, pad = 0.5) => Math.hypot(x - 0, z - 2.2) < 1.0 + pad,
  };
  const deer = createFaunaSim('cc0_deer', 0, 2.5, 0, 0, 123, 1);
  deer.state = 'run';
  deer.yaw = 0;
  deer.targetYaw = 0;
  deer.timer = 10;

  for (let i = 0; i < 80; i++) {
    stepFaunaSim(deer, 0.04, withTree, 50, 50, 0.45);
    assert.ok(!withTree.isBlocked!(deer.x, deer.z, deer.rig.halfW + 0.35), 'deer clipped into solid obstacle');
  }
});

