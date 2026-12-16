import { mulberry32 } from '../lib/noise';

/**
 * Pure behavioral AI, circadian rhythm, and anatomical rig definitions for island wildlife.
 * Decoupled from Three.js so locomotion, state transitions, and animation blends are
 * deterministic, smooth, and directly unit-testable.
 */
export type FaunaState = 'idle' | 'walk' | 'run' | 'eat' | 'sleep' | 'flee' | 'trust' | 'play';

/** 0 = quadruped, 1 = bipedal bird (chicken), 2 = hopping amphibian (frog) */
export type FaunaRigMode = 0 | 1 | 2;

export interface FaunaRig {
  mode: FaunaRigMode;
  /** Y height of hip/shoulder leg pivots in model units */
  hipY: number;
  /** Z center of front legs */
  frontLegZ: number;
  /** Z center of rear legs */
  rearLegZ: number;
  /** Half width of the body along X */
  halfW: number;
  /** Y pivot of neck/head bend */
  neckY: number;
  /** Z pivot of neck/head bend */
  neckZ: number;
  /** Forward-most Z extent (snout / beak) */
  headMaxZ: number;
  /** Z root of tail */
  tailZ: number;
  /** Total standing height in model units */
  bodyH: number;
  /** Vertical drop when legs tuck underneath for sleeping */
  legTuckDrop: number;
  /** Downward neck/head pitch angle (radians) during eating/grazing/pecking */
  eatDipRad: number;
  /** Lateral curl amplitude during sleeping */
  sleepCurl: number;
  /** Grounded contact shadow ellipse half-width and half-length */
  shadowRx: number;
  shadowRz: number;
  /** Height above terrain where floating Zzz glyphs originate while sleeping */
  sleepZHeight: number;
}

export interface FaunaTrait {
  walkSpeed: number;
  runSpeed: number;
  roamR: number;
  walkFreq: number;
  runFreq: number;
  /** Vertical bounce during walk/run (dramatically larger for frogs) */
  hopH: number;
  waddle: number;
  shy: boolean;
  /** Nocturnal species nap more in bright midday and prowl more at dusk/night */
  nocturnal: boolean;
  eatWeight: number;
  sleepWeight: number;
  runWeight: number;
  idleWeight: number;
  curiousRadius: number;
  fleeRadius: number;
  wakeRadius: number;
}

export interface FaunaTerrainQuery {
  height(x: number, z: number): number;
  slope(x: number, z: number): number;
  /** Optional obstacle check (tree trunks, boulders, stumps) */
  isBlocked?(x: number, z: number, pad?: number): boolean;
}

export interface FaunaSim {
  model: string;
  rig: FaunaRig;
  trait: FaunaTrait;
  homeX: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  targetYaw: number;
  state: FaunaState;
  timer: number;
  gaitPhase: number;
  breathPhase: number;
  /** Smoothly damped GPU animation channels */
  moveAmp: number;
  eatBlend: number;
  sleepBlend: number;
  alertBlend: number;
  headYaw: number;
  targetHeadYaw: number;
  tailAmp: number;
  /** Smoothly damped root transform offsets */
  bodyLift: number;
  bodyPitch: number;
  bodyRoll: number;
  /** 0..1 trust/calm built when player approaches slowly without sprinting */
  calm: number;
  /** Remaining seconds of joyful play response after player greets with `E` */
  playTimer: number;
  rng: () => number;
}

export const FAUNA_RIGS: Record<string, FaunaRig> = {
  cc0_deer: {
    mode: 0,
    hipY: 0.64,
    frontLegZ: 0.15,
    rearLegZ: -0.41,
    halfW: 0.249,
    neckY: 0.74,
    neckZ: 0.22,
    headMaxZ: 0.70,
    tailZ: -0.54,
    bodyH: 1.55,
    legTuckDrop: 0.50,
    eatDipRad: 1.02,
    sleepCurl: 0.13,
    shadowRx: 0.40,
    shadowRz: 0.74,
    sleepZHeight: 0.96,
  },
  cc0_fox: {
    mode: 0,
    hipY: 0.30,
    frontLegZ: 0.32,
    rearLegZ: -0.08,
    halfW: 0.165,
    neckY: 0.38,
    neckZ: 0.36,
    headMaxZ: 0.73,
    tailZ: -0.16,
    bodyH: 0.72,
    legTuckDrop: 0.22,
    eatDipRad: 0.76,
    sleepCurl: 0.16,
    shadowRx: 0.28,
    shadowRz: 0.70,
    sleepZHeight: 0.54,
  },
  cc0_cow: {
    mode: 0,
    hipY: 0.64,
    frontLegZ: 0.18,
    rearLegZ: -0.60,
    halfW: 0.418,
    neckY: 0.88,
    neckZ: 0.34,
    headMaxZ: 0.98,
    tailZ: -0.82,
    bodyH: 1.45,
    legTuckDrop: 0.48,
    eatDipRad: 0.94,
    sleepCurl: 0.11,
    shadowRx: 0.56,
    shadowRz: 1.08,
    sleepZHeight: 0.94,
  },
  cc0_cat: {
    mode: 0,
    hipY: 0.175,
    frontLegZ: 0.10,
    rearLegZ: -0.12,
    halfW: 0.128,
    neckY: 0.24,
    neckZ: 0.14,
    headMaxZ: 0.31,
    tailZ: -0.175,
    bodyH: 0.48,
    legTuckDrop: 0.13,
    eatDipRad: 0.65,
    sleepCurl: 0.10,
    shadowRx: 0.22,
    shadowRz: 0.34,
    sleepZHeight: 0.44,
  },
  cc0_hedgehog: {
    mode: 0,
    hipY: 0.068,
    frontLegZ: 0.065,
    rearLegZ: -0.082,
    halfW: 0.14,
    neckY: 0.10,
    neckZ: 0.10,
    headMaxZ: 0.21,
    tailZ: -0.16,
    bodyH: 0.26,
    legTuckDrop: 0.04,
    eatDipRad: 0.48,
    sleepCurl: 0.04,
    shadowRx: 0.18,
    shadowRz: 0.23,
    sleepZHeight: 0.30,
  },
  cc0_chicken: {
    mode: 1,
    hipY: 0.13,
    frontLegZ: 0.01,
    rearLegZ: 0.01,
    halfW: 0.138,
    neckY: 0.24,
    neckZ: 0.075,
    headMaxZ: 0.22,
    tailZ: -0.11,
    bodyH: 0.42,
    legTuckDrop: 0.10,
    eatDipRad: 1.02,
    sleepCurl: 0.03,
    shadowRx: 0.18,
    shadowRz: 0.24,
    sleepZHeight: 0.36,
  },
  cc0_frog: {
    mode: 2,
    hipY: 0.048,
    frontLegZ: 0.045,
    rearLegZ: -0.055,
    halfW: 0.11,
    neckY: 0.055,
    neckZ: 0.045,
    headMaxZ: 0.10,
    tailZ: -0.09,
    bodyH: 0.12,
    legTuckDrop: 0.014,
    eatDipRad: 0.36,
    sleepCurl: 0.02,
    shadowRx: 0.15,
    shadowRz: 0.17,
    sleepZHeight: 0.20,
  },
};

export const DEFAULT_FAUNA_RIG: FaunaRig = {
  mode: 0,
  hipY: 0.35,
  frontLegZ: 0.22,
  rearLegZ: -0.22,
  halfW: 0.2,
  neckY: 0.48,
  neckZ: 0.2,
  headMaxZ: 0.55,
  tailZ: -0.28,
  bodyH: 0.8,
  legTuckDrop: 0.24,
  eatDipRad: 0.8,
  sleepCurl: 0.1,
  shadowRx: 0.32,
  shadowRz: 0.5,
  sleepZHeight: 0.55,
};

export const FAUNA_TRAITS: Record<string, FaunaTrait> = {
  cc0_deer: {
    walkSpeed: 1.5,
    runSpeed: 3.9,
    roamR: 13.5,
    walkFreq: 5.8,
    runFreq: 10.6,
    hopH: 0.11,
    waddle: 0.035,
    shy: true,
    nocturnal: false,
    eatWeight: 0.30,
    sleepWeight: 0.18,
    runWeight: 0.16,
    idleWeight: 0.12,
    curiousRadius: 9.5,
    fleeRadius: 4.5,
    wakeRadius: 5.8,
  },
  cc0_fox: {
    walkSpeed: 1.75,
    runSpeed: 4.2,
    roamR: 14.0,
    walkFreq: 7.0,
    runFreq: 12.2,
    hopH: 0.10,
    waddle: 0.042,
    shy: true,
    nocturnal: true,
    eatWeight: 0.20,
    sleepWeight: 0.24,
    runWeight: 0.22,
    idleWeight: 0.12,
    curiousRadius: 10.0,
    fleeRadius: 4.8,
    wakeRadius: 5.2,
  },
  cc0_cow: {
    walkSpeed: 0.92,
    runSpeed: 2.35,
    roamR: 10.5,
    walkFreq: 4.0,
    runFreq: 7.4,
    hopH: 0.04,
    waddle: 0.045,
    shy: false,
    nocturnal: false,
    eatWeight: 0.38,
    sleepWeight: 0.22,
    runWeight: 0.06,
    idleWeight: 0.14,
    curiousRadius: 8.0,
    fleeRadius: 0,
    wakeRadius: 3.2,
  },
  cc0_cat: {
    walkSpeed: 1.35,
    runSpeed: 3.4,
    roamR: 11.0,
    walkFreq: 6.4,
    runFreq: 11.4,
    hopH: 0.065,
    waddle: 0.042,
    shy: false,
    nocturnal: true,
    eatWeight: 0.18,
    sleepWeight: 0.32,
    runWeight: 0.16,
    idleWeight: 0.14,
    curiousRadius: 8.5,
    fleeRadius: 0,
    wakeRadius: 2.8,
  },
  cc0_hedgehog: {
    walkSpeed: 0.98,
    runSpeed: 2.25,
    roamR: 8.5,
    walkFreq: 9.2,
    runFreq: 14.5,
    hopH: 0.035,
    waddle: 0.08,
    shy: true,
    nocturnal: true,
    eatWeight: 0.28,
    sleepWeight: 0.24,
    runWeight: 0.14,
    idleWeight: 0.10,
    curiousRadius: 6.5,
    fleeRadius: 3.4,
    wakeRadius: 3.8,
  },
  cc0_chicken: {
    walkSpeed: 1.25,
    runSpeed: 3.1,
    roamR: 9.5,
    walkFreq: 8.6,
    runFreq: 13.8,
    hopH: 0.085,
    waddle: 0.07,
    shy: true,
    nocturnal: false,
    eatWeight: 0.36,
    sleepWeight: 0.16,
    runWeight: 0.16,
    idleWeight: 0.10,
    curiousRadius: 7.0,
    fleeRadius: 3.8,
    wakeRadius: 4.2,
  },
  cc0_frog: {
    walkSpeed: 1.45,
    runSpeed: 2.95,
    roamR: 7.5,
    walkFreq: 4.5,
    runFreq: 7.2,
    hopH: 0.36,
    waddle: 0.03,
    shy: true,
    nocturnal: false,
    eatWeight: 0.20,
    sleepWeight: 0.18,
    runWeight: 0.20,
    idleWeight: 0.22,
    curiousRadius: 6.0,
    fleeRadius: 3.6,
    wakeRadius: 4.0,
  },
};

export const DEFAULT_FAUNA_TRAIT: FaunaTrait = {
  walkSpeed: 1.25,
  runSpeed: 2.8,
  roamR: 9.5,
  walkFreq: 6.0,
  runFreq: 10.0,
  hopH: 0.06,
  waddle: 0.05,
  shy: false,
  nocturnal: false,
  eatWeight: 0.28,
  sleepWeight: 0.20,
  runWeight: 0.14,
  idleWeight: 0.14,
  curiousRadius: 7.5,
  fleeRadius: 0,
  wakeRadius: 3.5,
};

export function rigForFauna(modelId: string): FaunaRig {
  return FAUNA_RIGS[modelId] ?? DEFAULT_FAUNA_RIG;
}

export function traitForFauna(modelId: string): FaunaTrait {
  return FAUNA_TRAITS[modelId] ?? DEFAULT_FAUNA_TRAIT;
}

export function wrapAng(a: number): number {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}

function damp(cur: number, target: number, lambda: number, dt: number): number {
  return cur + (target - cur) * (1 - Math.exp(-lambda * dt));
}

function isNightTime(dayTime: number): boolean {
  const t = ((dayTime % 1) + 1) % 1;
  return t < 0.24 || t > 0.80;
}

/**
 * Picks the next natural behavior weighted by species personality and time of day.
 */
export function pickNextState(sim: FaunaSim, dayTime: number): FaunaState {
  const tr = sim.trait;
  const night = isNightTime(dayTime);

  // Circadian weighting: diurnal animals sleep more at night, nocturnal species nap midday
  let sleepW = tr.sleepWeight;
  let eatW = tr.eatWeight;
  let runW = tr.runWeight;
  let idleW = tr.idleWeight;
  let walkW = 0.24;

  if (night && !tr.nocturnal) {
    sleepW *= 2.8;
    runW *= 0.35;
    eatW *= 0.5;
  } else if (!night && tr.nocturnal) {
    sleepW *= 1.5;
  } else if (night && tr.nocturnal) {
    sleepW *= 0.45;
    runW *= 1.45;
    walkW *= 1.3;
  }

  // Discourage repeating the exact same stationary state back-to-back
  if (sim.state === 'sleep') sleepW *= 0.2;
  if (sim.state === 'eat') eatW *= 0.35;
  if (sim.state === 'idle') idleW *= 0.25;
  if (sim.state === 'run' || sim.state === 'flee') runW *= 0.25;

  const total = walkW + runW + eatW + sleepW + idleW;
  let r = sim.rng() * total;
  if ((r -= eatW) < 0) return 'eat';
  if ((r -= sleepW) < 0) return 'sleep';
  if ((r -= runW) < 0) return 'run';
  if ((r -= idleW) < 0) return 'idle';
  return 'walk';
}

function durationForState(state: FaunaState, rng: () => number): number {
  switch (state) {
    case 'eat':
      return 3.4 + rng() * 4.2;
    case 'sleep':
      return 6.5 + rng() * 6.5;
    case 'run':
      return 2.0 + rng() * 2.4;
    case 'flee':
      return 1.8 + rng() * 1.4;
    case 'idle':
      return 1.8 + rng() * 2.4;
    case 'walk':
    default:
      return 3.2 + rng() * 4.4;
  }
}

function chooseHeading(sim: FaunaSim, wideTurn = false): number {
  const hx = sim.homeX - sim.x;
  const hz = sim.homeZ - sim.z;
  const dist = Math.hypot(hx, hz);
  if (dist > sim.trait.roamR * 0.68) {
    return wrapAng(Math.atan2(hx, hz) + (sim.rng() - 0.5) * 0.9);
  }
  const spread = wideTurn ? 2.6 : 1.9;
  return wrapAng(sim.yaw + (sim.rng() - 0.5) * spread);
}

/**
 * Creates an initialized wildlife agent with a varied starting activity
 * (eat, walk, sleep, run, idle) so every meadow immediately feels alive.
 */
export function createFaunaSim(
  model: string,
  x: number,
  y: number,
  z: number,
  yaw: number,
  seed: number,
  index: number,
): FaunaSim {
  const rng = mulberry32(seed);
  const rig = rigForFauna(model);
  const trait = traitForFauna(model);

  // Cycle initial behaviors across nearby animals so players immediately witness
  // grazing, running, strolling, and cozy napping without waiting!
  const initialPalette: FaunaState[] = ['eat', 'walk', 'sleep', 'run', 'eat', 'idle', 'walk'];
  const startState = initialPalette[(index + Math.floor(rng() * 3)) % initialPalette.length];

  return {
    model,
    rig,
    trait,
    homeX: x,
    homeZ: z,
    x,
    y,
    z,
    yaw,
    targetYaw: wrapAng(yaw + (rng() - 0.5) * 1.2),
    state: startState,
    timer: durationForState(startState, rng) * (0.45 + rng() * 0.6),
    gaitPhase: rng() * Math.PI * 2,
    breathPhase: rng() * Math.PI * 2,
    moveAmp: startState === 'run' ? 1.35 : startState === 'walk' ? 0.68 : 0,
    eatBlend: startState === 'eat' ? 1 : 0,
    sleepBlend: startState === 'sleep' ? 1 : 0,
    alertBlend: 0,
    headYaw: 0,
    targetHeadYaw: (rng() - 0.5) * 0.5,
    tailAmp: startState === 'run' ? 1.2 : startState === 'sleep' ? 0.08 : 0.45,
    bodyLift: 0,
    bodyPitch: 0,
    bodyRoll: 0,
    calm: 0,
    playTimer: 0,
    rng,
  };
}

/** Chinese display names & cheerful greeting messages for non-violent wildlife friendship. */
export const FAUNA_LABELS: Record<string, { name: string; greet: string }> = {
  cc0_deer: { name: '林间小鹿', greet: '林间小鹿向你微微低头致意' },
  cc0_fox: { name: '赤尾小狐', greet: '小狐狸摇着尾巴好奇地凑近嗅了嗅' },
  cc0_cow: { name: '草甸野牛', greet: '温顺的野牛轻轻晃头回应了你' },
  cc0_cat: { name: '流浪小猫', greet: '小猫开心地晃尾蹭了过来' },
  cc0_hedgehog: { name: '林下刺猬', greet: '小刺猬舒展开身子冲你眨眨眼' },
  cc0_chicken: { name: '丛林野鸡', greet: '野鸡扑棱翅膀原地跳了跳' },
  cc0_frog: { name: '水畔青蛙', greet: '青蛙“呱”地蹦起了一个高高的弧线' },
};

/** Trigger a non-violent joyful play reaction when the player slime greets an animal with `E`. */
export function greetFaunaSim(sim: FaunaSim, playerX: number, playerZ: number): void {
  sim.state = 'play';
  sim.playTimer = 3.4;
  sim.timer = 3.4;
  sim.calm = Math.min(1, sim.calm + 0.55);
  sim.targetYaw = Math.atan2(playerX - sim.x, playerZ - sim.z);
  sim.targetHeadYaw = 0;
}

/**
 * Advances one animal's behavioral AI, terrain-following locomotion, and smoothly
 * damped skeletal animation channels by `dt` seconds.
 */
export function stepFaunaSim(
  sim: FaunaSim,
  dt: number,
  terrain: FaunaTerrainQuery,
  playerX: number,
  playerZ: number,
  dayTime = 0.42,
  playerSpeed = 3.5,
  rainAmount = 0,
): void {
  if (dt <= 0) return;
  const stepDt = Math.min(dt, 0.05);
  const tr = sim.trait;

  const pdx = sim.x - playerX;
  const pdz = sim.z - playerZ;
  const pDist = Math.hypot(pdx, pdz);

  sim.timer -= stepDt;
  if (sim.playTimer > 0) sim.playTimer = Math.max(0, sim.playTimer - stepDt);

  // Build trust when the player moves gently or pauses within curious distance
  const gentleApproach = playerSpeed < 2.2 && pDist < tr.curiousRadius && pDist > 1.3;
  if (gentleApproach) {
    sim.calm = Math.min(1, sim.calm + stepDt * 0.42);
  } else if (playerSpeed > 4.5 && pDist < tr.curiousRadius) {
    sim.calm = Math.max(0, sim.calm - stepDt * 0.85);
  } else {
    sim.calm = Math.max(0, sim.calm - stepDt * 0.08);
  }

  // 1. Reactive awareness of the player slime & weather shelter
  const scaredBySprint = tr.shy && tr.fleeRadius > 0 && pDist < tr.fleeRadius && pDist > 0.05 && sim.calm < 0.35 && playerSpeed >= 2.2;
  if (sim.playTimer > 0) {
    sim.state = 'play';
    sim.targetYaw = Math.atan2(playerX - sim.x, playerZ - sim.z);
  } else if (sim.state === 'sleep' && pDist < tr.wakeRadius) {
    if (tr.shy && tr.fleeRadius > 0 && playerSpeed >= 2.2) {
      sim.state = 'flee';
      sim.targetYaw = Math.atan2(pdx, pdz);
      sim.timer = durationForState('flee', sim.rng);
    } else {
      sim.state = 'idle';
      sim.timer = 2.0 + sim.rng() * 2.0;
    }
  } else if (scaredBySprint) {
    sim.state = 'flee';
    sim.targetYaw = Math.atan2(pdx, pdz);
    sim.timer = Math.max(sim.timer, 1.5);
  } else if (gentleApproach && sim.calm > 0.45 && pDist > 2.3 && pDist < 6.8 && sim.state !== 'sleep') {
    // Non-violent trust: curious approach toward a gentle slime!
    sim.state = 'trust';
    sim.targetYaw = Math.atan2(playerX - sim.x, playerZ - sim.z);
    sim.timer = Math.max(sim.timer, 1.4);
  } else if (sim.timer <= 0) {
    let next = pickNextState(sim, dayTime);
    // During heavy rain/storm, non-amphibian animals curl up to shelter more frequently
    if (rainAmount > 0.45 && sim.rig.mode !== 2 && next === 'run') next = 'sleep';
    if (rainAmount > 0.55 && sim.rig.mode !== 2 && sim.rng() < 0.42) next = 'sleep';
    sim.state = next;
    sim.timer = durationForState(next, sim.rng);
    if (next === 'walk' || next === 'run') {
      sim.targetYaw = chooseHeading(sim, next === 'run');
    } else if (next === 'idle' || next === 'eat') {
      sim.targetHeadYaw = (sim.rng() - 0.5) * 0.72;
    }
  }

  // 2. Smooth heading & curious head tracking
  const moving = sim.state === 'walk' || sim.state === 'run' || sim.state === 'flee' || sim.state === 'trust';
  const turnRate =
    sim.state === 'flee' ? 8.2
      : sim.state === 'play' ? 6.5
        : sim.state === 'run' ? 5.6
          : sim.state === 'walk' || sim.state === 'trust' ? 3.6
            : 0.8;
  if (moving || sim.state === 'play') {
    sim.yaw = wrapAng(sim.yaw + wrapAng(sim.targetYaw - sim.yaw) * Math.min(1, turnRate * stepDt));
  }

  // Occasional curious glances while idling or eating
  let desiredAlert = 0;
  if (sim.state !== 'sleep' && pDist < tr.curiousRadius && pDist > 0.1) {
    const toPlayerYaw = Math.atan2(playerX - sim.x, playerZ - sim.z);
    const relYaw = wrapAng(toPlayerYaw - sim.yaw);
    if (Math.abs(relYaw) < 1.35) {
      sim.targetHeadYaw = Math.max(-0.58, Math.min(0.58, relYaw * 0.75));
      desiredAlert = 1 - pDist / tr.curiousRadius;
    }
  } else if (sim.state === 'idle') {
    if (sim.rng() < stepDt * 0.65) {
      sim.targetHeadYaw = (sim.rng() - 0.5) * 0.75;
    }
  } else if (sim.state === 'eat') {
    sim.targetHeadYaw = Math.sin(sim.breathPhase * 0.7) * 0.24;
  } else if (sim.state === 'sleep') {
    sim.targetHeadYaw = 0.45;
  } else {
    // Lean head subtly into turns while running/walking
    const turnErr = wrapAng(sim.targetYaw - sim.yaw);
    sim.targetHeadYaw = Math.max(-0.35, Math.min(0.35, turnErr * 0.45));
  }

  // 3. Locomotion + terrain boundary avoidance
  let targetMoveAmp = 0;
  let targetLift = 0;
  let targetPitch = 0;
  let targetRoll = 0;

  // Wait until animal has mostly risen from sleep before striding forward
  const awakeFactor = Math.max(0, 1 - sim.sleepBlend * 1.4);

  if (moving && awakeFactor > 0.15) {
    const isFast = sim.state === 'run' || sim.state === 'flee';
    const baseSpd =
      sim.state === 'flee' ? tr.runSpeed * 1.18
        : sim.state === 'trust' ? tr.walkSpeed * 0.65
          : isFast ? tr.runSpeed : tr.walkSpeed;
    const spd = baseSpd * awakeFactor;

    // Frogs surge forward mainly during the airborne part of their hop!
    const frogHopBoost = sim.rig.mode === 2 ? Math.max(0.12, Math.sin(sim.gaitPhase)) * 1.55 : 1.0;
    const stepDist = spd * frogHopBoost * stepDt;
    const nx = sim.x + Math.sin(sim.yaw) * stepDist;
    const nz = sim.z + Math.cos(sim.yaw) * stepDist;
    const nh = terrain.height(nx, nz);
    const nSlope = terrain.slope(nx, nz);
    const distHome = Math.hypot(nx - sim.homeX, nz - sim.homeZ);
    // Pad by full horizontal body reach (head-to-tail half-length) so deer/cows never graze into boulders
    const bodyPad = Math.max(sim.rig.halfW, (sim.rig.headMaxZ - sim.rig.tailZ) * 0.46) + 0.35;
    const hitSolid = terrain.isBlocked ? terrain.isBlocked(nx, nz, bodyPad) : false;

    let blocked = false;
    if (!hitSolid && nh > 0.28 && nSlope < 0.56 && distHome < tr.roamR * 1.48) {
      sim.x = nx;
      sim.z = nz;
      sim.y = nh;
    } else {
      blocked = true;
      const hx = sim.homeX - sim.x;
      const hz = sim.homeZ - sim.z;
      const inward = hitSolid
        ? sim.yaw + (sim.rng() > 0.5 ? 1 : -1) * (1.2 + sim.rng() * 0.9)
        : Math.hypot(hx, hz) > 0.6
          ? Math.atan2(hx, hz)
          : sim.yaw + Math.PI * 0.78;
      sim.targetYaw = wrapAng(inward + (sim.rng() - 0.5) * 0.6);
      // Curve sharply away from water or tree trunks without stalling frozen
      sim.yaw = wrapAng(sim.yaw + wrapAng(sim.targetYaw - sim.yaw) * Math.min(1, 7.2 * stepDt));
    }

    const freq = isFast ? tr.runFreq * (sim.state === 'flee' ? 1.12 : 1.0) : tr.walkFreq;
    sim.gaitPhase += stepDt * freq * (blocked ? 0.65 : 1.0);
    targetMoveAmp = (sim.state === 'flee' ? 1.45 : isFast ? 1.25 : 0.68) * (blocked ? 0.55 : 1.0);

    if (sim.rig.mode === 2) {
      // Frog leap arc: clear ballistic jump, crouch on ground
      const arc = Math.max(0, Math.sin(sim.gaitPhase));
      targetLift = arc * tr.hopH * (isFast ? 1.35 : 0.95);
      targetPitch = Math.cos(sim.gaitPhase) * (arc > 0.05 ? -0.34 : 0.08);
      targetRoll = 0;
    } else if (isFast) {
      // Gallop / excited run: lively suspension bounce + slight forward-back gallop pitch
      const bound = Math.max(0, Math.sin(sim.gaitPhase));
      targetLift = bound * tr.hopH * 1.45;
      targetPitch = Math.cos(sim.gaitPhase) * 0.14;
      targetRoll = Math.sin(sim.gaitPhase * 0.5) * tr.waddle * 0.85;
    } else {
      // Walk / trot: crisp subtle double-beat vertical stride + natural shoulder sway
      const stride = Math.abs(Math.sin(sim.gaitPhase));
      targetLift = stride * tr.hopH * 0.55;
      targetPitch = (stride - 0.5) * 0.04;
      targetRoll = Math.sin(sim.gaitPhase) * tr.waddle;
    }
  } else if (sim.state === 'play') {
    // Cheerful bounce + friendly head nod/bow when greeted by the player slime
    sim.gaitPhase += stepDt * tr.runFreq * 0.9;
    const hop = Math.max(0, Math.sin(sim.gaitPhase));
    targetLift = hop * Math.max(0.14, tr.hopH * 1.45);
    targetPitch = sim.model === 'cc0_deer' ? 0.22 * Math.sin(sim.breathPhase * 1.6) : -hop * 0.16;
    targetRoll = Math.sin(sim.gaitPhase * 0.5) * 0.12;
    targetMoveAmp = 0.55;
    desiredAlert = 1.0;
  } else {
    sim.gaitPhase += stepDt * 0.6;
  }

  // Advance independent breathing / chewing / pecking / tail phase
  const breathRate = sim.state === 'sleep' ? 1.15 : sim.state === 'play' ? 3.2 : sim.state === 'eat' ? 2.4 : sim.state === 'flee' ? 3.6 : 1.75;
  sim.breathPhase += stepDt * breathRate;

  // 4. Smooth exponential damping for all skeletal shader channels (zero snapping!)
  const targetEat = sim.state === 'eat' ? 1 : 0;
  const targetSleep = sim.state === 'sleep' ? 1 : 0;
  const targetTail =
    sim.state === 'sleep'
      ? 0.06
      : sim.state === 'play' || sim.state === 'trust'
        ? 1.5
        : sim.state === 'run' || sim.state === 'flee'
          ? 1.35
          : sim.state === 'eat'
            ? 0.65
            : sim.state === 'walk'
              ? 0.85
              : 0.42;

  sim.moveAmp = damp(sim.moveAmp, targetMoveAmp, 8.5, stepDt);
  sim.eatBlend = damp(sim.eatBlend, targetEat, 4.8, stepDt);
  sim.sleepBlend = damp(sim.sleepBlend, targetSleep, 2.8, stepDt);
  sim.alertBlend = damp(sim.alertBlend, desiredAlert, 5.5, stepDt);
  sim.headYaw = damp(sim.headYaw, sim.targetHeadYaw, 5.2, stepDt);
  sim.tailAmp = damp(sim.tailAmp, targetTail, 6.0, stepDt);
  sim.bodyLift = damp(sim.bodyLift, targetLift, 14.0, stepDt);
  sim.bodyPitch = damp(sim.bodyPitch, targetPitch, 10.0, stepDt);
  sim.bodyRoll = damp(sim.bodyRoll, targetRoll, 10.0, stepDt);
}
