import * as THREE from 'three';
import { IslandField, tileBounds } from './world';
import { mulberry32, lerp, clamp01 } from '../lib/noise';

/**
 * Living Underwater World ecosystem:
 * - Giant swaying kelp forests anchored to coastal shelves & deep reefs
 * - Glowing sea anemones & fluted giant pearl clams
 * - Swimming tropical fish schools that circle coral reefs and playfully dodge the slime
 * - Pulsing bioluminescent jellyfish drifting through mid-water
 * - Gliding winged manta rays cruising serenely above deep coral valleys
 * - Volumetric sunlit god rays descending from the water surface
 * - Rising seabed bubble vents and luminous marine snow
 */

export interface SeabedSpot {
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
  height: number;
  colorIndex: number;
}

export interface FishAgent {
  cx: number;
  cz: number;
  baseY: number;
  orbitR: number;
  orbitSpeed: number;
  angle: number;
  bobPhase: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  pitch: number;
  bank: number;
  scale: number;
  species: number;
  phase: number;
}

export interface JellyAgent {
  cx: number;
  cz: number;
  baseY: number;
  minY: number;
  maxY: number;
  x: number;
  y: number;
  z: number;
  driftR: number;
  phase: number;
  speed: number;
  scale: number;
  colorIndex: number;
}

export interface MantaAgent {
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  baseY: number;
  angle: number;
  speed: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  bank: number;
  pitch: number;
  scale: number;
  phase: number;
}

export interface BubbleVent {
  x: number;
  y: number;
  z: number;
  topY: number;
}

export interface DolphinAgent {
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  angle: number;
  speed: number;
  leapPhase: number;
  leapPeriod: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  bank: number;
  scale: number;
  phase: number;
}

export interface UnderwaterPlan {
  kelp: SeabedSpot[];
  anemones: SeabedSpot[];
  clams: SeabedSpot[];
  vents: BubbleVent[];
  fish: FishAgent[];
  jellies: JellyAgent[];
  mantas: MantaAgent[];
  dolphins: DolphinAgent[];
}

export interface Bounds2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Pure deterministic planner for all underwater flora, landmarks, and swimming wildlife.
 */
export function planSeabedFeatures(
  bounds: Bounds2D,
  heightFn: (x: number, z: number) => number,
  slopeFn: (x: number, z: number) => number,
  seed: number,
  surfaceHeight?: (x: number, z: number) => number,
): UnderwaterPlan {
  const rnd = mulberry32(seed ^ 0x2c8f91);
  const sampleY = surfaceHeight ?? heightFn;
  const spanX = bounds.maxX - bounds.minX;
  const spanZ = bounds.maxZ - bounds.minZ;

  const kelp: SeabedSpot[] = [];
  const anemones: SeabedSpot[] = [];
  const clams: SeabedSpot[] = [];
  const vents: BubbleVent[] = [];
  const fish: FishAgent[] = [];
  const jellies: JellyAgent[] = [];
  const mantas: MantaAgent[] = [];
  const dolphins: DolphinAgent[] = [];

  // 1. Giant kelp groves on coastal shelves & mid-deep slopes (-9.2 < h < -1.1)
  const kelpClusters: { x: number; z: number; h: number }[] = [];
  let tries = 1400;
  while (kelpClusters.length < 56 && tries-- > 0) {
    const x = bounds.minX + rnd() * spanX;
    const z = bounds.minZ + rnd() * spanZ;
    const h = heightFn(x, z);
    if (h < -8.6 || h > -1.35) continue;
    if (slopeFn(x, z) > 0.65) continue;
    kelpClusters.push({ x, z, h });
  }
  for (const c of kelpClusters) {
    const count = 6 + Math.floor(rnd() * 6);
    for (let k = 0; k < count && kelp.length < 440; k++) {
      const a = rnd() * Math.PI * 2;
      const d = rnd() * 3.4;
      const x = c.x + Math.cos(a) * d;
      const z = c.z + Math.sin(a) * d;
      const h = heightFn(x, z);
      if (h < -9.4 || h > -1.05) continue;
      const depth = -h;
      const maxH = Math.max(0.7, depth - 0.35);
      const stalkH = Math.min(maxH, lerp(1.3, 5.2, rnd()));
      kelp.push({
        x,
        y: sampleY(x, z) - 0.04,
        z,
        rot: rnd() * Math.PI * 2,
        scale: lerp(0.95, 1.48, rnd()),
        height: stalkH,
        colorIndex: Math.floor(rnd() * 4),
      });
    }
  }

  // 2. Glowing sea anemones clustered around kelp groves & shallow coral terraces (-8.4 < h < -0.55)
  tries = 2800;
  while (anemones.length < 260 && tries-- > 0) {
    let x: number;
    let z: number;
    if (kelpClusters.length && rnd() < 0.65) {
      const c = kelpClusters[Math.floor(rnd() * kelpClusters.length)];
      const a = rnd() * Math.PI * 2;
      const d = Math.sqrt(rnd()) * 6.5;
      x = c.x + Math.cos(a) * d;
      z = c.z + Math.sin(a) * d;
    } else {
      x = bounds.minX + rnd() * spanX;
      z = bounds.minZ + rnd() * spanZ;
    }
    const h = heightFn(x, z);
    if (h < -8.4 || h > -0.55) continue;
    if (slopeFn(x, z) > 0.6) continue;
    anemones.push({
      x,
      y: sampleY(x, z),
      z,
      rot: rnd() * Math.PI * 2,
      scale: lerp(0.85, 1.6, rnd()),
      height: 1,
      colorIndex: Math.floor(rnd() * 5),
    });
  }

  // 3. Fluted giant pearl clams nestled on sandy reef terraces (-7.8 < h < -0.75)
  tries = 1800;
  while (clams.length < 82 && tries-- > 0) {
    let x: number;
    let z: number;
    if (kelpClusters.length && rnd() < 0.65) {
      const c = kelpClusters[Math.floor(rnd() * kelpClusters.length)];
      const a = rnd() * Math.PI * 2;
      const d = Math.sqrt(rnd()) * 7.0;
      x = c.x + Math.cos(a) * d;
      z = c.z + Math.sin(a) * d;
    } else {
      x = bounds.minX + rnd() * spanX;
      z = bounds.minZ + rnd() * spanZ;
    }
    const h = heightFn(x, z);
    if (h < -7.8 || h > -0.75) continue;
    if (slopeFn(x, z) > 0.46) continue;
    clams.push({
      x,
      y: sampleY(x, z),
      z,
      rot: rnd() * Math.PI * 2,
      scale: lerp(0.95, 1.55, rnd()),
      height: 1,
      colorIndex: Math.floor(rnd() * 3),
    });
  }

  // 4. Seabed bubble vents rising through coral & kelp hubs
  tries = 1200;
  while (vents.length < 44 && tries-- > 0) {
    const c = kelpClusters.length && rnd() < 0.7 ? kelpClusters[Math.floor(rnd() * kelpClusters.length)] : null;
    const x = c ? c.x + (rnd() - 0.5) * 6 : bounds.minX + rnd() * spanX;
    const z = c ? c.z + (rnd() - 0.5) * 6 : bounds.minZ + rnd() * spanZ;
    const h = heightFn(x, z);
    if (h < -9.2 || h > -1.3) continue;
    vents.push({ x, y: sampleY(x, z) + 0.08, z, topY: -0.08 });
  }

  // 5. Swimming tropical fish schools circling directly around kelp groves & coral reefs
  const schoolCenters: { x: number; z: number; baseY: number; species: number }[] = [];
  for (let i = 0; i < kelpClusters.length && schoolCenters.length < 26; i++) {
    const c = kelpClusters[i];
    if (c.h < -8.2 && c.h > -1.45) continue;
    const baseY = Math.min(-0.65, Math.max(c.h + 0.55, lerp(c.h + 0.7, -0.7, 0.52)));
    schoolCenters.push({ x: c.x, z: c.z, baseY, species: schoolCenters.length % 4 });
  }
  tries = 800;
  while (schoolCenters.length < 28 && tries-- > 0) {
    const x = bounds.minX + rnd() * spanX;
    const z = bounds.minZ + rnd() * spanZ;
    const h = heightFn(x, z);
    if (h < -8.8 || h > -1.45) continue;
    const baseY = lerp(h + 0.55, -0.55, lerp(0.25, 0.72, rnd()));
    schoolCenters.push({ x, z, baseY: Math.min(-0.55, Math.max(h + 0.45, baseY)), species: schoolCenters.length % 4 });
  }
  for (const sc of schoolCenters) {
    const count = 6 + Math.floor(rnd() * 4);
    const dir = rnd() > 0.5 ? 1 : -1;
    const baseSpeed = lerp(0.42, 0.78, rnd()) * dir;
    for (let k = 0; k < count && fish.length < 185; k++) {
      const orbitR = lerp(1.5, 4.8, rnd());
      const angle = (k / count) * Math.PI * 2 + rnd() * 0.6;
      const x = sc.x + Math.cos(angle) * orbitR;
      const z = sc.z + Math.sin(angle) * orbitR;
      const y = Math.min(-0.42, sc.baseY + (rnd() - 0.5) * 0.7);
      fish.push({
        cx: sc.x,
        cz: sc.z,
        baseY: y,
        orbitR,
        orbitSpeed: baseSpeed * lerp(0.86, 1.16, rnd()),
        angle,
        bobPhase: rnd() * Math.PI * 2,
        x,
        y,
        z,
        vx: 0,
        vz: 0,
        yaw: angle + (dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5),
        pitch: 0,
        bank: 0,
        scale: lerp(0.8, 1.38, rnd()),
        species: sc.species,
        phase: rnd() * Math.PI * 2,
      });
    }
  }

  // 6. Bioluminescent jellyfish drifting gracefully around reefs & mid-water (-8.8 < h < -1.9)
  tries = 1800;
  while (jellies.length < 48 && tries-- > 0) {
    const c = kelpClusters.length && rnd() < 0.6 ? kelpClusters[Math.floor(rnd() * kelpClusters.length)] : null;
    const x = c ? c.x + (rnd() - 0.5) * 9.5 : bounds.minX + rnd() * spanX;
    const z = c ? c.z + (rnd() - 0.5) * 9.5 : bounds.minZ + rnd() * spanZ;
    const h = heightFn(x, z);
    if (h < -9.4 || h > -1.9) continue;
    const minY = h + 0.8;
    const maxY = Math.min(-0.68, h + Math.min(3.8, (-h) * 0.8));
    if (maxY <= minY + 0.2) continue;
    const baseY = lerp(minY, maxY, rnd());
    jellies.push({
      cx: x,
      cz: z,
      baseY,
      minY,
      maxY,
      x,
      y: baseY,
      z,
      driftR: lerp(0.7, 2.2, rnd()),
      phase: rnd() * Math.PI * 2,
      speed: lerp(0.45, 0.85, rnd()),
      scale: lerp(0.85, 1.48, rnd()),
      colorIndex: jellies.length % 3,
    });
  }

  // 7. Graceful gliding manta rays cruising over coastal valleys (-9.5 < h < -2.6)
  tries = 1400;
  while (mantas.length < 14 && tries-- > 0) {
    const c = kelpClusters.length && rnd() < 0.55 ? kelpClusters[Math.floor(rnd() * kelpClusters.length)] : null;
    const x = c ? c.x + (rnd() - 0.5) * 10 : bounds.minX + rnd() * spanX;
    const z = c ? c.z + (rnd() - 0.5) * 10 : bounds.minZ + rnd() * spanZ;
    const h = heightFn(x, z);
    if (h < -9.5 || h > -2.6) continue;
    const rx = lerp(6.5, 12.5, rnd());
    const rz = lerp(5.5, 10.5, rnd());
    const angle = rnd() * Math.PI * 2;
    const baseY = Math.min(-1.35, Math.max(h + 1.25, lerp(h + 1.5, -1.6, 0.55)));
    mantas.push({
      cx: x,
      cz: z,
      rx,
      rz,
      baseY,
      angle,
      speed: lerp(0.16, 0.28, rnd()) * (rnd() > 0.5 ? 1 : -1),
      x: x + Math.cos(angle) * rx,
      y: baseY,
      z: z + Math.sin(angle) * rz,
      yaw: 0,
      bank: 0,
      pitch: 0,
      scale: lerp(0.92, 1.38, rnd()),
      phase: rnd() * Math.PI * 2,
    });
  }

  // 8. Playful coastal leaping dolphin pods over open deep waters (h < -3.0)
  let podTries = 600;
  let pods = 0;
  while (pods < 3 && podTries-- > 0) {
    const cx = bounds.minX + rnd() * spanX;
    const cz = bounds.minZ + rnd() * spanZ;
    if (heightFn(cx, cz) > -3.4) continue;
    const rx = lerp(9, 15, rnd());
    const rz = lerp(8, 14, rnd());
    // Ensure orbit stays mostly over open water
    if (heightFn(cx + rx, cz) > -1.8 || heightFn(cx - rx, cz) > -1.8 || heightFn(cx, cz + rz) > -1.8 || heightFn(cx, cz - rz) > -1.8) {
      continue;
    }
    const podSize = 2 + (rnd() > 0.45 ? 1 : 0);
    const baseAngle = rnd() * Math.PI * 2;
    const dir = rnd() > 0.5 ? 1 : -1;
    const spd = lerp(0.28, 0.40, rnd()) * dir;
    for (let k = 0; k < podSize; k++) {
      const a = baseAngle - k * 0.22 * dir;
      const prx = rx + (k - 1) * 1.4;
      const prz = rz + (k - 1) * 1.2;
      dolphins.push({
        cx,
        cz,
        rx: prx,
        rz: prz,
        angle: a,
        speed: spd,
        leapPhase: rnd() * 7 + k * 0.45,
        leapPeriod: lerp(6.5, 9.5, rnd()),
        x: cx + Math.cos(a) * prx,
        y: -1.1,
        z: cz + Math.sin(a) * prz,
        yaw: 0,
        pitch: 0,
        bank: 0,
        scale: lerp(0.92, 1.18, rnd()),
        phase: rnd() * Math.PI * 2,
      });
    }
    pods++;
  }

  return { kelp, anemones, clams, vents, fish, jellies, mantas, dolphins };
}

/** Per-frame step for leaping coastal dolphins (graceful wave breaches & playful swim arcs). */
export function stepDolphins(agents: DolphinAgent[], dt: number, elapsed: number, playerPos?: THREE.Vector3) {
  if (dt <= 0) return;
  for (let i = 0; i < agents.length; i++) {
    const d = agents[i];
    const prevX = d.x;
    const prevY = d.y;
    const prevZ = d.z;
    // Slight speed excitement if player is swimming nearby
    const nearSwim = playerPos && playerPos.y < 0.2 && Math.hypot(d.x - playerPos.x, d.z - playerPos.z) < 28;
    d.angle += d.speed * (nearSwim ? 1.25 : 1.0) * dt;
    d.x = d.cx + Math.cos(d.angle) * d.rx;
    d.z = d.cz + Math.sin(d.angle) * d.rz;

    const cycle = ((elapsed + d.leapPhase) % d.leapPeriod) / d.leapPeriod;
    if (cycle < 0.28) {
      // Smooth parabolic breach high above ocean waves (+2.1 BU peak)
      const u = cycle / 0.28;
      d.y = -1.1 + Math.sin(u * Math.PI) * 3.25;
    } else {
      // Graceful subsurface porpoising undulation
      d.y = -1.05 + Math.sin(elapsed * 2.2 + d.phase) * 0.34;
    }

    const vx = d.x - prevX;
    const vy = d.y - prevY;
    const vz = d.z - prevZ;
    const horiz = Math.hypot(vx, vz);
    if (horiz > 1e-4) {
      d.yaw = Math.atan2(vx, vz);
      d.pitch = -Math.atan2(vy, horiz);
      d.bank = d.speed > 0 ? -0.18 : 0.18;
    }
  }
}

/** Pure per-frame step for swimming fish schools (with slime evasion & seabed clearance). */
export function stepFishSchools(
  agents: FishAgent[],
  dt: number,
  elapsed: number,
  px: number,
  py: number,
  pz: number,
  heightFn: (x: number, z: number) => number,
) {
  if (dt <= 0) return;
  const stepDt = Math.min(0.05, dt);
  const kPos = 1 - Math.exp(-stepDt * 4.5);
  const kRot = 1 - Math.exp(-stepDt * 6.5);

  for (let i = 0; i < agents.length; i++) {
    const f = agents[i];
    f.angle += f.orbitSpeed * stepDt;
    let tx = f.cx + Math.cos(f.angle) * f.orbitR + Math.sin(elapsed * 0.7 + f.phase) * 0.45;
    let tz = f.cz + Math.sin(f.angle) * f.orbitR + Math.cos(elapsed * 0.6 + f.phase) * 0.45;
    let ty = f.baseY + Math.sin(elapsed * 1.4 + f.bobPhase) * 0.24;

    // Playful evasion when the slime swims right into a school
    const ex = f.x - px;
    const ey = f.y - py;
    const ez = f.z - pz;
    const ed2 = ex * ex + ey * ey + ez * ez;
    if (ed2 < 12.25 && ed2 > 1e-4) {
      const ed = Math.sqrt(ed2);
      const push = (3.5 - ed) * 0.85;
      tx += (ex / ed) * push;
      tz += (ez / ed) * push;
      ty += (ey / ed) * push * 0.35;
    }

    const ground = heightFn(tx, tz);
    // Keep every fish safely submerged and above the seabed
    const minY = ground + 0.38;
    const maxY = -0.35;
    if (minY >= maxY) {
      // Gently steer back toward school center if orbit brushed shallow shore
      tx = lerp(tx, f.cx, 0.55);
      tz = lerp(tz, f.cz, 0.55);
      ty = maxY;
    } else {
      ty = Math.max(minY, Math.min(maxY, ty));
    }

    const prevX = f.x;
    const prevY = f.y;
    const prevZ = f.z;
    f.x += (tx - f.x) * kPos;
    f.y += (ty - f.y) * kPos;
    f.z += (tz - f.z) * kPos;

    // Re-clamp actual y after smoothing so fish never clip seabed or poke above water
    const gNow = heightFn(f.x, f.z);
    const clampedMin = Math.min(-0.32, gNow + 0.32);
    f.y = Math.max(clampedMin, Math.min(-0.32, f.y));

    const dx = f.x - prevX;
    const dy = f.y - prevY;
    const dz = f.z - prevZ;
    const horiz = Math.hypot(dx, dz);
    if (horiz > 1e-4) {
      const targetYaw = Math.atan2(dx, dz);
      let diff = targetYaw - f.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      f.yaw += diff * kRot;
      const targetBank = Math.max(-0.42, Math.min(0.42, -diff * 2.2));
      f.bank += (targetBank - f.bank) * kRot;
      const targetPitch = Math.max(-0.45, Math.min(0.45, -Math.atan2(dy, horiz)));
      f.pitch += (targetPitch - f.pitch) * kRot;
    }
  }
}

/** Pure per-frame step for pulsing bioluminescent jellyfish. */
export function stepJellyfish(agents: JellyAgent[], _dt: number, elapsed: number) {
  for (let i = 0; i < agents.length; i++) {
    const j = agents[i];
    const t = elapsed * j.speed + j.phase;
    j.x = j.cx + Math.cos(t * 0.42) * j.driftR;
    j.z = j.cz + Math.sin(t * 0.36 + 0.7) * j.driftR;
    // Asymmetric rhythmic propulsion pulse: quick upward stroke, gentle slow drift down
    const pulse = 0.5 + 0.5 * Math.sin(t * 1.45 - Math.sin(t * 1.45) * 0.35);
    const y = lerp(j.minY, j.maxY, clamp01(pulse));
    j.y = Math.min(-0.55, Math.max(j.minY, y));
  }
}

/** Pure per-frame step for gliding manta rays. */
export function stepMantaRays(agents: MantaAgent[], dt: number, elapsed: number) {
  if (dt <= 0) return;
  const stepDt = Math.min(0.05, dt);
  for (let i = 0; i < agents.length; i++) {
    const m = agents[i];
    const prevX = m.x;
    const prevY = m.y;
    const prevZ = m.z;
    m.angle += m.speed * stepDt;
    m.x = m.cx + Math.cos(m.angle) * m.rx;
    m.z = m.cz + Math.sin(m.angle) * m.rz;
    m.y = Math.min(-1.1, m.baseY + Math.sin(elapsed * 0.55 + m.phase) * 0.42);
    const dx = m.x - prevX;
    const dy = m.y - prevY;
    const dz = m.z - prevZ;
    const horiz = Math.hypot(dx, dz);
    if (horiz > 1e-4) {
      m.yaw = Math.atan2(dx, dz);
      m.pitch = Math.max(-0.28, Math.min(0.28, -Math.atan2(dy, horiz)));
      m.bank = m.speed > 0 ? -0.22 : 0.22;
    }
  }
}

// --------------------------------------------------------------------------- Procedural organic geometries

function mergeGeos(list: { geo: THREE.BufferGeometry; color: THREE.Color }[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  let baseVert = 0;

  for (const item of list) {
    const g = item.geo.index ? item.geo.toNonIndexed() : item.geo;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const cAttr = g.getAttribute('color');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      norm.push(n.getX(i), n.getY(i), n.getZ(i));
      if (cAttr) {
        col.push(cAttr.getX(i), cAttr.getY(i), cAttr.getZ(i));
      } else {
        col.push(item.color.r, item.color.g, item.color.b);
      }
      idx.push(baseVert + i);
    }
    baseVert += p.count;
    if (g !== item.geo) g.dispose();
    item.geo.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.setIndex(idx);
  return out;
}

/** Unit-height (y in 0..1) giant swaying kelp stalk with alternating translucent ribbon blades. */
function buildKelpGeometry(): THREE.BufferGeometry {
  const parts: { geo: THREE.BufferGeometry; color: THREE.Color }[] = [];
  const stemDark = new THREE.Color(0x1f6d4d);
  const leafMid = new THREE.Color(0x36a26d);
  const leafTip = new THREE.Color(0x6ad68e);

  // Slender curving stem
  const segs = 10;
  const stem = new THREE.CylinderGeometry(0.022, 0.048, 1.0, 6, segs);
  stem.translate(0, 0.5, 0);
  const sp = stem.getAttribute('position');
  for (let i = 0; i < sp.count; i++) {
    const y = sp.getY(i);
    sp.setX(i, sp.getX(i) + Math.sin(y * Math.PI * 2.2) * 0.045 * y);
    sp.setZ(i, sp.getZ(i) + Math.cos(y * Math.PI * 1.8) * 0.035 * y);
  }
  stem.computeVertexNormals();
  parts.push({ geo: stem, color: stemDark });

  // Alternating lush outward-arching wavy ribbon fronds along the stalk
  const bladeCount = 12;
  for (let k = 0; k < bladeCount; k++) {
    const t = 0.12 + (k / (bladeCount - 1)) * 0.84;
    const ang = k * 2.39996; // golden angle spiral for natural fullness from every angle
    const len = lerp(0.42, 0.24, t) * (k % 2 === 0 ? 1.08 : 0.92);
    const width = lerp(0.15, 0.085, t);
    const blade = new THREE.PlaneGeometry(width, len, 2, 6);
    const bp = blade.getAttribute('position');
    for (let i = 0; i < bp.count; i++) {
      const u = clamp01(bp.getY(i) / len + 0.5); // 0 at attachment, 1 at tip
      // Soft botanical teardrop taper with ruffled edges
      const taper = Math.sin(Math.pow(u, 0.72) * Math.PI * 0.94 + 0.08);
      const ruffle = Math.sin(u * Math.PI * 4.0) * 0.018 * (Math.abs(bp.getX(i)) > 0.001 ? 1 : 0);
      bp.setX(i, bp.getX(i) * taper);
      // Graceful outward arch drooping gently in the ocean current
      bp.setZ(i, Math.sin(u * Math.PI * 0.85) * 0.11 + ruffle);
      bp.setY(i, u * len);
    }
    blade.rotateX(1.08 + (1 - t) * 0.28);
    blade.rotateY(ang);
    blade.translate(Math.sin(t * Math.PI * 2.2) * 0.045 * t, t, Math.cos(t * Math.PI * 1.8) * 0.035 * t);
    blade.computeVertexNormals();
    const c = leafMid.clone().lerp(leafTip, t * 0.85);
    parts.push({ geo: blade, color: c });
  }

  return mergeGeos(parts);
}

/** Lush glowing sea anemone: soft rounded cushion + crown of 15 curved tentacles with bright tips. */
function buildAnemoneGeometry(): THREE.BufferGeometry {
  const parts: { geo: THREE.BufferGeometry; color: THREE.Color }[] = [];
  // Use neutral light base so vibrant instance colors shine crisply underwater
  const baseCol = new THREE.Color(0xc8c0cc);
  const tipCol = new THREE.Color(0xffffff);

  const foot = new THREE.SphereGeometry(0.24, 10, 7);
  foot.scale(1.0, 0.48, 1.0);
  foot.translate(0, 0.08, 0);
  parts.push({ geo: foot, color: baseCol });

  const rings = [
    { n: 6, r: 0.09, tilt: 0.32, h: 0.36 },
    { n: 9, r: 0.17, tilt: 0.68, h: 0.32 },
  ];
  for (const ring of rings) {
    for (let i = 0; i < ring.n; i++) {
      const a = (i / ring.n) * Math.PI * 2 + ring.r * 3;
      const tent = new THREE.CylinderGeometry(0.018, 0.038, ring.h, 6, 4);
      tent.translate(0, ring.h * 0.5, 0);
      const p = tent.getAttribute('position');
      const cols = new Float32Array(p.count * 3);
      for (let v = 0; v < p.count; v++) {
        const u = clamp01(p.getY(v) / ring.h);
        p.setZ(v, p.getZ(v) + u * u * 0.08);
        const c = baseCol.clone().lerp(tipCol, Math.pow(u, 1.4));
        cols[v * 3] = c.r;
        cols[v * 3 + 1] = c.g;
        cols[v * 3 + 2] = c.b;
      }
      tent.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      tent.rotateX(ring.tilt);
      tent.rotateY(a);
      tent.translate(Math.sin(a) * ring.r, 0.12, Math.cos(a) * ring.r);
      tent.computeVertexNormals();
      parts.push({ geo: tent, color: baseCol });
    }
  }
  return mergeGeos(parts);
}

/** Fluted giant pearl clam resting open on the seabed with an iridescent glowing pearl inside. */
function buildPearlClamGeometry(): THREE.BufferGeometry {
  const parts: { geo: THREE.BufferGeometry; color: THREE.Color }[] = [];
  const shellOuter = new THREE.Color(0xe6c8e0);
  const shellInner = new THREE.Color(0x985ea8);
  const pearlCol = new THREE.Color(0xfffef4);

  const makeValve = (openAngle: number, flip: number) => {
    const g = new THREE.SphereGeometry(0.46, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const ang = Math.atan2(x, z + 0.45);
      const flute = Math.sin(ang * 14) * 0.032;
      p.setX(i, x * 1.15);
      p.setY(i, (y * 0.34 + flute) * flip);
      p.setZ(i, z + 0.38);
    }
    g.rotateX(openAngle);
    g.translate(0, 0.15, -0.32);
    g.computeVertexNormals();
    return g;
  };

  parts.push({ geo: makeValve(0.12, -1), color: shellOuter });
  parts.push({ geo: makeValve(-0.68, 1), color: shellOuter });

  // Soft mantle cushion inside the open clam
  const mantle = new THREE.SphereGeometry(0.32, 12, 8);
  mantle.scale(1.15, 0.25, 0.85);
  mantle.translate(0, 0.15, 0.02);
  parts.push({ geo: mantle, color: shellInner });

  // Glowing luminous pearl centered inside
  const pearl = new THREE.SphereGeometry(0.145, 14, 12);
  pearl.translate(0, 0.24, 0.05);
  parts.push({ geo: pearl, color: pearlCol });

  return mergeGeos(parts);
}

/** Sleek organic tropical reef fish facing +Z (tail at -Z for GPU swim undulation). */
function buildFishGeometry(): THREE.BufferGeometry {
  const parts: { geo: THREE.BufferGeometry; color: THREE.Color }[] = [];
  const bodyWhite = new THREE.Color(0xffffff);
  const stripeTint = new THREE.Color(0xfff5e4);
  const finTint = new THREE.Color(0xffe0a8);
  const eyeCol = new THREE.Color(0x16202a);

  // Streamlined ellipsoid body with gentle vertical stripe accents
  const body = new THREE.SphereGeometry(0.18, 14, 10);
  body.scale(0.46, 0.86, 1.55);
  const bp = body.getAttribute('position');
  const bcols = new Float32Array(bp.count * 3);
  for (let i = 0; i < bp.count; i++) {
    const z = bp.getZ(i);
    // Taper tail end narrower than rounded nose
    if (z < 0) {
      const k = 1 - clamp01(-z / 0.28) * 0.58;
      bp.setX(i, bp.getX(i) * k);
      bp.setY(i, bp.getY(i) * (0.45 + 0.55 * k));
    }
    // Bright tropical belly + subtle clownfish/tang contrast band
    const band = Math.abs(z - 0.04) < 0.045 || Math.abs(z + 0.11) < 0.035;
    const c = band ? stripeTint : bodyWhite;
    bcols[i * 3] = c.r;
    bcols[i * 3 + 1] = c.g;
    bcols[i * 3 + 2] = c.b;
  }
  body.setAttribute('color', new THREE.BufferAttribute(bcols, 3));
  body.computeVertexNormals();
  parts.push({ geo: body, color: bodyWhite });

  // Swept forked tail fin at -Z
  const tail = new THREE.ConeGeometry(0.15, 0.22, 4);
  tail.scale(0.18, 1.0, 1.0);
  tail.rotateX(Math.PI * 0.5);
  tail.translate(0, 0, -0.34);
  parts.push({ geo: tail, color: finTint });

  // Top dorsal fin
  const dorsal = new THREE.ConeGeometry(0.08, 0.2, 4);
  dorsal.scale(0.22, 1.0, 1.5);
  dorsal.rotateX(-0.42);
  dorsal.translate(0, 0.16, -0.02);
  parts.push({ geo: dorsal, color: finTint });

  // Pair of side pectoral fins
  for (const s of [-1, 1]) {
    const pec = new THREE.ConeGeometry(0.055, 0.14, 4);
    pec.scale(0.25, 1.0, 0.9);
    pec.rotateZ(s * -1.05);
    pec.rotateY(s * -0.4);
    pec.translate(s * 0.09, -0.02, 0.04);
    parts.push({ geo: pec, color: finTint });

    const eye = new THREE.SphereGeometry(0.026, 8, 6);
    eye.translate(s * 0.068, 0.04, 0.17);
    parts.push({ geo: eye, color: eyeCol });
  }

  return mergeGeos(parts);
}

/** Bioluminescent jellyfish: translucent scalloped umbrella bell + trailing glowing tentacles. */
function buildJellyfishGeometry(): THREE.BufferGeometry {
  const parts: { geo: THREE.BufferGeometry; color: THREE.Color }[] = [];
  const bellCol = new THREE.Color(0xffffff);
  const coreCol = new THREE.Color(0xfff0ff);
  const tentCol = new THREE.Color(0xd8f8ff);

  // Scalloped dome bell (y from 0 to +0.34)
  const bell = new THREE.SphereGeometry(0.32, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const bp = bell.getAttribute('position');
  for (let i = 0; i < bp.count; i++) {
    const x = bp.getX(i);
    const y = bp.getY(i);
    const z = bp.getZ(i);
    const ang = Math.atan2(z, x);
    const rim = 1 - clamp01(y / 0.3);
    const scallop = 1 + Math.sin(ang * 8) * 0.08 * rim;
    bp.setX(i, x * scallop);
    bp.setZ(i, z * scallop);
    bp.setY(i, y * 0.92 + 0.06);
  }
  bell.computeVertexNormals();
  parts.push({ geo: bell, color: bellCol });

  // Glowing inner gonad core
  const core = new THREE.SphereGeometry(0.14, 10, 8);
  core.scale(1.0, 0.72, 1.0);
  core.translate(0, 0.14, 0);
  parts.push({ geo: core, color: coreCol });

  // 8 long sinuous trailing tentacles hanging into negative Y
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const rad = i % 2 === 0 ? 0.18 : 0.10;
    const len = i % 2 === 0 ? 0.78 : 0.62;
    const t = new THREE.CylinderGeometry(0.015, 0.005, len, 5, 6);
    t.translate(0, -len * 0.5 + 0.06, 0);
    const tp = t.getAttribute('position');
    for (let v = 0; v < tp.count; v++) {
      const d = clamp01(-tp.getY(v) / len);
      tp.setX(v, tp.getX(v) + Math.cos(a) * rad + Math.sin(d * 6 + i) * 0.035);
      tp.setZ(v, tp.getZ(v) + Math.sin(a) * rad + Math.cos(d * 5 + i) * 0.035);
    }
    t.computeVertexNormals();
    parts.push({ geo: t, color: tentCol });
  }

  return mergeGeos(parts);
}

/** Graceful diamond-winged manta ray facing +Z (wide wings along +-X for sinusoidal flap shader). */
function buildMantaGeometry(): THREE.BufferGeometry {
  const parts: { geo: THREE.BufferGeometry; color: THREE.Color }[] = [];
  const backCol = new THREE.Color(0x225a78);
  const bellyCol = new THREE.Color(0xdcf6ff);
  const wingTipCol = new THREE.Color(0x3ba8c6);

  // Sweeping sculpted manta wing disc
  const disc = new THREE.PlaneGeometry(2.6, 1.6, 20, 12);
  disc.rotateX(-Math.PI * 0.5);
  const dp = disc.getAttribute('position');
  const cols = new Float32Array(dp.count * 3);
  for (let i = 0; i < dp.count; i++) {
    const u = dp.getX(i) / 1.3; // -1..1 across wingspan
    const v = dp.getZ(i) / 0.8; // -1..1 tail to nose
    const au = Math.abs(u);
    // Diamond-swept manta wing silhouette: wide swept wings tapering cleanly to tips
    const chord = Math.max(0.08, 1 - au * 0.84);
    const zSweep = -au * 0.42 + (1 - au) * 0.14;
    const zPos = v * 0.78 * chord + zSweep;
    const xPos = u * 1.45;
    // Smooth dorsal camber thickest along centerline spine
    const thickness = Math.max(0, (1 - au * 0.92) * (1 - v * v * 0.75)) * 0.15;
    dp.setX(i, xPos);
    dp.setY(i, thickness);
    dp.setZ(i, zPos);

    const c = backCol.clone().lerp(wingTipCol, smoothstepLocal(0.45, 1.0, au));
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  disc.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  disc.computeVertexNormals();
  parts.push({ geo: disc, color: backCol });

  // Soft pale underside fuselage
  const belly = new THREE.SphereGeometry(0.42, 12, 8);
  belly.scale(1.1, 0.28, 1.55);
  belly.translate(0, 0.03, 0.04);
  parts.push({ geo: belly, color: bellyCol });

  // Cephalic horn lobes at front (+Z)
  for (const s of [-1, 1]) {
    const lobe = new THREE.ConeGeometry(0.07, 0.34, 6);
    lobe.rotateX(Math.PI * 0.5);
    lobe.rotateY(s * -0.18);
    lobe.translate(s * 0.22, 0.04, 0.74);
    parts.push({ geo: lobe, color: backCol });
  }

  // Slender whip tail trailing behind (-Z)
  const tail = new THREE.CylinderGeometry(0.008, 0.04, 1.55, 6);
  tail.rotateX(Math.PI * 0.5);
  tail.translate(0, 0.02, -1.22);
  parts.push({ geo: tail, color: backCol });

  return mergeGeos(parts);
}

function smoothstepLocal(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function makeSoftBubbleTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(26, 24, 3, 32, 32, 29);
  gr.addColorStop(0, 'rgba(255,255,255,0.96)');
  gr.addColorStop(0.42, 'rgba(204,248,255,0.52)');
  gr.addColorStop(0.76, 'rgba(148,234,255,0.72)');
  gr.addColorStop(0.92, 'rgba(255,255,255,0.35)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.beginPath();
  g.arc(32, 32, 29, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// --------------------------------------------------------------------------- Main UnderwaterWorld subsystem

const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _scale = new THREE.Vector3();
const _color = new THREE.Color();

const KELP_PALETTE = [0x2ea06c, 0x3eb87a, 0x268b66, 0x52c882];
const ANEMONE_PALETTE = [0xff72b4, 0xff9466, 0x56f0d8, 0xc97eff, 0xffd166];
const CLAM_PALETTE = [0xf2d4ea, 0xd4eaf6, 0xf8e2cc];
const FISH_PALETTE = [
  0xff7a2e, // bright clownfish coral-orange
  0x28b8ff, // electric blue reef tang
  0xffd43b, // golden butterflyfish
  0xff5ca8, // orchid fairy basslet
];
function buildDolphinGeometry(): THREE.BufferGeometry {
  const parts: { geo: THREE.BufferGeometry; color: THREE.Color }[] = [];
  const add = (geo: THREE.BufferGeometry, hex: number) => parts.push({ geo, color: new THREE.Color(hex) });
  // Smooth streamlined body facing +Z (sculpted 2-subdiv organic ellipsoid, zero blocky primitives)
  const torso = new THREE.SphereGeometry(0.42, 12, 8);
  torso.scale(0.80, 0.86, 2.72);
  add(torso, 0x5c8fb8);

  // Pale silver-blue underbelly
  const belly = new THREE.SphereGeometry(0.34, 10, 7);
  belly.scale(0.76, 0.55, 2.22);
  belly.translate(0, -0.15, 0.14);
  add(belly, 0xd8eef9);

  // Smooth tapered rostrum / snout
  const snout = new THREE.ConeGeometry(0.15, 0.68, 8);
  snout.rotateX(Math.PI / 2);
  snout.translate(0, -0.05, 1.26);
  add(snout, 0x6ea2ca);

  // Swept curved dorsal fin (flattened tapered cone)
  const dorsal = new THREE.ConeGeometry(0.19, 0.56, 6);
  dorsal.scale(0.28, 1.0, 1.32);
  dorsal.rotateX(-0.46);
  dorsal.translate(0, 0.44, -0.06);
  add(dorsal, 0x4b7ba3);

  // Swept curved pectoral flippers (tapered teardrop cones, zero BoxGeometry!)
  for (const side of [-1, 1]) {
    const fin = new THREE.ConeGeometry(0.14, 0.64, 6);
    fin.scale(1.0, 1.0, 0.30);
    fin.rotateZ(-side * 1.28);
    fin.rotateY(-side * 0.44);
    fin.translate(side * 0.44, -0.15, 0.24);
    add(fin, 0x4b7ba3);
  }

  // Tapered tail stock + twin swept crescent tail flukes
  const tailStock = new THREE.ConeGeometry(0.19, 0.90, 7);
  tailStock.rotateX(-Math.PI / 2);
  tailStock.translate(0, 0, -1.20);
  add(tailStock, 0x4f80a8);

  for (const side of [-1, 1]) {
    const fluke = new THREE.ConeGeometry(0.18, 0.62, 6);
    fluke.scale(0.26, 1.0, 0.92);
    fluke.rotateZ(-side * 1.48);
    fluke.rotateY(side * 0.34);
    fluke.translate(side * 0.34, 0, -1.66);
    add(fluke, 0x426f96);
  }

  return mergeGeos(parts);
}

const JELLY_PALETTE = [0x58f2ff, 0xf084ff, 0x7effc8];

const RAY_COUNT = 18;
const BUBBLE_PER_VENT = 6;
const SNOW_COUNT = 140;

export class UnderwaterWorld {
  readonly group = new THREE.Group();
  private field!: IslandField;
  private plan: UnderwaterPlan = { kelp: [], anemones: [], clams: [], vents: [], fish: [], jellies: [], mantas: [], dolphins: [] };

  private kelpMesh: THREE.InstancedMesh | null = null;
  private anemoneMesh: THREE.InstancedMesh | null = null;
  private clamMesh: THREE.InstancedMesh | null = null;
  private fishMesh: THREE.InstancedMesh | null = null;
  private jellyMesh: THREE.InstancedMesh | null = null;
  private mantaMesh: THREE.InstancedMesh | null = null;
  private dolphinMesh: THREE.InstancedMesh | null = null;

  private rayGroup = new THREE.Group();
  private rayMat: THREE.ShaderMaterial;
  private bubbleTex: THREE.CanvasTexture;
  private bubblePoints: THREE.Points | null = null;
  private bubbleSeeds: { vent: number; offset: number; speed: number; wobble: number }[] = [];
  private snowPoints: THREE.Points;
  private snowSeeds: { x: number; y: number; z: number; phase: number }[] = [];

  private timeUniform = { value: 0 };
  private sunUniform = { value: 1 };
  private camYUniform = { value: 4 };

  constructor() {
    this.group.name = 'Underwater_World';
    this.bubbleTex = makeSoftBubbleTex();

    // Volumetric sunlit god rays descending beneath the ocean surface
    this.rayMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: this.timeUniform,
        uSun: this.sunUniform,
        uCamY: this.camYUniform,
      },
      vertexShader: /* glsl */ `
        attribute float aPhase;
        varying vec2 vUv;
        varying float vPhase;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vPhase = aPhase;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormalV = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uSun;
        uniform float uCamY;
        varying vec2 vUv;
        varying float vPhase;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          // Only glow vividly once camera approaches or enters the water
          float subK = smoothstep(0.6, -0.35, uCamY);
          if (subK < 0.01) discard;
          float topFade = smoothstep(1.0, 0.82, vUv.y);
          float botFade = smoothstep(0.0, 0.55, vUv.y);
          float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 1.55);
          float shimmer = 0.65 + 0.35 * sin(uTime * 1.15 + vPhase + vUv.y * 4.0);
          float alpha = topFade * botFade * edge * shimmer * 0.22 * subK * uSun;
          vec3 col = mix(vec3(0.28, 0.86, 0.96), vec3(0.84, 0.99, 1.0), vUv.y * 0.7);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.rayGroup.name = 'Underwater_Sunbeams';
    for (let i = 0; i < RAY_COUNT; i++) {
      const ang = (i / RAY_COUNT) * Math.PI * 2 + (i % 3) * 0.23;
      const dist = 3.2 + (i % 5) * 3.1;
      const radiusTop = 0.55 + (i % 3) * 0.24;
      const radiusBot = 1.6 + (i % 4) * 0.45;
      const h = 11.5;
      const geo = new THREE.CylinderGeometry(radiusTop, radiusBot, h, 10, 1, true);
      const count = geo.getAttribute('position').count;
      const phaseArr = new Float32Array(count).fill(i * 1.37);
      geo.setAttribute('aPhase', new THREE.BufferAttribute(phaseArr, 1));
      const m = new THREE.Mesh(geo, this.rayMat);
      m.position.set(Math.cos(ang) * dist, -h * 0.48, Math.sin(ang) * dist);
      m.rotation.z = 0.22;
      m.rotation.x = -0.1;
      m.renderOrder = 3;
      m.frustumCulled = false;
      this.rayGroup.add(m);
    }
    this.group.add(this.rayGroup);

    // Ambient luminous marine snow / plankton drifting around the player underwater
    const snowPos = new Float32Array(SNOW_COUNT * 3);
    const rnd = mulberry32(4242);
    for (let i = 0; i < SNOW_COUNT; i++) {
      const s = {
        x: (rnd() - 0.5) * 28,
        y: -0.35 - rnd() * 9.5,
        z: (rnd() - 0.5) * 28,
        phase: rnd() * Math.PI * 2,
      };
      this.snowSeeds.push(s);
      snowPos[i * 3] = s.x;
      snowPos[i * 3 + 1] = s.y;
      snowPos[i * 3 + 2] = s.z;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
    const snowMat = new THREE.PointsMaterial({
      map: this.bubbleTex,
      color: 0xb6f7ff,
      size: 0.14,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.snowPoints = new THREE.Points(snowGeo, snowMat);
    this.snowPoints.frustumCulled = false;
    this.snowPoints.visible = false;
    this.snowPoints.renderOrder = 3;
    this.group.add(this.snowPoints);
  }

  private clearDynamicMeshes() {
    for (const m of [this.kelpMesh, this.anemoneMesh, this.clamMesh, this.fishMesh, this.jellyMesh, this.mantaMesh, this.dolphinMesh, this.bubblePoints]) {
      if (!m) continue;
      this.group.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.kelpMesh = null;
    this.anemoneMesh = null;
    this.clamMesh = null;
    this.fishMesh = null;
    this.jellyMesh = null;
    this.mantaMesh = null;
    this.dolphinMesh = null;
    this.bubblePoints = null;
    this.bubbleSeeds = [];
  }

  /** Rebuilds all underwater kelp, anemones, pearl clams, fish schools, jellyfish, manta rays, and bubble vents. */
  rebuild(field: IslandField, seed: number, surfaceHeight?: (x: number, z: number) => number) {
    this.clearDynamicMeshes();
    this.field = field;
    const bounds = tileBounds(field.list(), 32);
    this.plan = planSeabedFeatures(
      bounds,
      (x, z) => field.height(x, z),
      (x, z) => field.slope(x, z),
      seed,
      surfaceHeight,
    );

    // 1. Giant swaying kelp forest
    if (this.plan.kelp.length) {
      const geo = buildKelpGeometry();
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.52,
        metalness: 0.02,
        side: THREE.DoubleSide,
        emissive: new THREE.Color(0x0b352a),
        emissiveIntensity: 0.25,
      });
      const uTime = this.timeUniform;
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = uTime;
        sh.vertexShader = `uniform float uTime;\n${sh.vertexShader}`.replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          float kH = clamp(position.y, 0.0, 1.0);
          float kPhase = instanceMatrix[3][0] * 0.27 + instanceMatrix[3][2] * 0.31;
          transformed.x += sin(uTime * 1.45 + kPhase + kH * 3.8) * 0.16 * kH * kH;
          transformed.z += cos(uTime * 1.15 + kPhase * 1.2 + kH * 3.1) * 0.12 * kH * kH;
          `,
        );
      };
      const im = new THREE.InstancedMesh(geo, mat, this.plan.kelp.length);
      im.frustumCulled = false;
      im.receiveShadow = true;
      for (let i = 0; i < this.plan.kelp.length; i++) {
        const k = this.plan.kelp[i];
        _pos.set(k.x, k.y, k.z);
        _euler.set(0, k.rot, 0);
        _quat.setFromEuler(_euler);
        _scale.set(k.scale, k.height, k.scale);
        _mat.compose(_pos, _quat, _scale);
        im.setMatrixAt(i, _mat);
        im.setColorAt(i, _color.setHex(KELP_PALETTE[k.colorIndex % KELP_PALETTE.length]));
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.kelpMesh = im;
      this.group.add(im);
    }

    // 2. Glowing sea anemones
    if (this.plan.anemones.length) {
      const geo = buildAnemoneGeometry();
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.45,
        metalness: 0.04,
        emissive: new THREE.Color(0x3a1834),
        emissiveIntensity: 0.48,
      });
      const uTime = this.timeUniform;
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = uTime;
        sh.vertexShader = `uniform float uTime;\n${sh.vertexShader}`.replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          float aTip = smoothstep(0.12, 0.44, position.y);
          float aPhase = instanceMatrix[3][0] * 0.5 + instanceMatrix[3][2] * 0.4;
          transformed.x += sin(uTime * 2.1 + aPhase + position.z * 6.0) * 0.055 * aTip;
          transformed.z += cos(uTime * 1.85 + aPhase + position.x * 6.0) * 0.055 * aTip;
          `,
        );
      };
      const im = new THREE.InstancedMesh(geo, mat, this.plan.anemones.length);
      im.frustumCulled = false;
      for (let i = 0; i < this.plan.anemones.length; i++) {
        const a = this.plan.anemones[i];
        _pos.set(a.x, a.y, a.z);
        _euler.set(0, a.rot, 0);
        _quat.setFromEuler(_euler);
        _scale.set(a.scale, a.scale, a.scale);
        _mat.compose(_pos, _quat, _scale);
        im.setMatrixAt(i, _mat);
        im.setColorAt(i, _color.setHex(ANEMONE_PALETTE[a.colorIndex % ANEMONE_PALETTE.length]));
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.anemoneMesh = im;
      this.group.add(im);
    }

    // 3. Fluted giant pearl clams
    if (this.plan.clams.length) {
      const geo = buildPearlClamGeometry();
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.32,
        metalness: 0.12,
        emissive: new THREE.Color(0x2d3240),
        emissiveIntensity: 0.42,
      });
      const im = new THREE.InstancedMesh(geo, mat, this.plan.clams.length);
      im.frustumCulled = false;
      for (let i = 0; i < this.plan.clams.length; i++) {
        const cl = this.plan.clams[i];
        _pos.set(cl.x, cl.y, cl.z);
        _euler.set(0, cl.rot, 0);
        _quat.setFromEuler(_euler);
        _scale.set(cl.scale, cl.scale, cl.scale);
        _mat.compose(_pos, _quat, _scale);
        im.setMatrixAt(i, _mat);
        im.setColorAt(i, _color.setHex(CLAM_PALETTE[cl.colorIndex % CLAM_PALETTE.length]));
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.clamMesh = im;
      this.group.add(im);
    }

    // 4. Swimming tropical fish schools
    if (this.plan.fish.length) {
      const geo = buildFishGeometry();
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.34,
        metalness: 0.14,
        emissive: new THREE.Color(0x162432),
        emissiveIntensity: 0.32,
      });
      const uTime = this.timeUniform;
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = uTime;
        sh.vertexShader = `uniform float uTime;\n${sh.vertexShader}`.replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          float fTail = smoothstep(0.14, -0.36, position.z);
          float fPhase = instanceMatrix[3][0] * 0.7 + instanceMatrix[3][2] * 0.5;
          transformed.x += sin(uTime * 11.5 + fPhase + position.z * 8.0) * 0.068 * fTail;
          `,
        );
      };
      const im = new THREE.InstancedMesh(geo, mat, this.plan.fish.length);
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < this.plan.fish.length; i++) {
        im.setColorAt(i, _color.setHex(FISH_PALETTE[this.plan.fish[i].species % FISH_PALETTE.length]));
      }
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.fishMesh = im;
      this.group.add(im);
    }

    // 5. Bioluminescent pulsing jellyfish
    if (this.plan.jellies.length) {
      const geo = buildJellyfishGeometry();
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.2,
        metalness: 0.05,
        transparent: true,
        opacity: 0.84,
        side: THREE.DoubleSide,
        emissive: new THREE.Color(0x3ad8f5),
        emissiveIntensity: 0.82,
      });
      const uTime = this.timeUniform;
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = uTime;
        sh.vertexShader = `uniform float uTime;\n${sh.vertexShader}`.replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          float jPhase = instanceMatrix[3][0] * 0.4 + instanceMatrix[3][2] * 0.6;
          float jPulse = sin(uTime * 2.5 + jPhase);
          if (position.y > 0.05) {
            float bellRim = 1.0 - smoothstep(0.06, 0.34, position.y);
            float expand = 1.0 + jPulse * 0.16 * bellRim;
            transformed.x *= expand;
            transformed.z *= expand;
            transformed.y *= (1.0 - jPulse * 0.08);
          } else {
            float drop = clamp(-position.y / 0.78, 0.0, 1.0);
            transformed.x += sin(uTime * 3.1 + jPhase + drop * 4.5) * 0.085 * drop;
            transformed.z += cos(uTime * 2.6 + jPhase + drop * 4.0) * 0.085 * drop;
          }
          `,
        );
      };
      const im = new THREE.InstancedMesh(geo, mat, this.plan.jellies.length);
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.renderOrder = 2;
      for (let i = 0; i < this.plan.jellies.length; i++) {
        im.setColorAt(i, _color.setHex(JELLY_PALETTE[this.plan.jellies[i].colorIndex % JELLY_PALETTE.length]));
      }
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.jellyMesh = im;
      this.group.add(im);
    }

    // 6. Gliding winged manta rays
    if (this.plan.mantas.length) {
      const geo = buildMantaGeometry();
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.38,
        metalness: 0.08,
        side: THREE.DoubleSide,
        emissive: new THREE.Color(0x0b2c3d),
        emissiveIntensity: 0.25,
      });
      const uTime = this.timeUniform;
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = uTime;
        sh.vertexShader = `uniform float uTime;\n${sh.vertexShader}`.replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          float mSpan = abs(position.x);
          float mPhase = instanceMatrix[3][0] * 0.15 + instanceMatrix[3][2] * 0.15;
          // Traveling graceful sinusoidal wing undulation from shoulder to wingtip
          transformed.y += sin(uTime * 2.25 + mPhase - mSpan * 1.85) * 0.24 * smoothstep(0.18, 1.35, mSpan);
          `,
        );
      };
      const im = new THREE.InstancedMesh(geo, mat, this.plan.mantas.length);
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mantaMesh = im;
      this.group.add(im);
    }

    // 6b. Playful coastal leaping dolphins with vertical tail-fluke undulation
    if (this.plan.dolphins.length) {
      const geo = buildDolphinGeometry();
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.34,
        metalness: 0.06,
        flatShading: true,
      });
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = this.timeUniform;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>\nuniform float uTime;`)
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float dPhase = instanceMatrix[3][0] * 0.4 + instanceMatrix[3][2] * 0.3;
            float dTail = clamp( -position.z * 0.65, 0.0, 1.0 );
            transformed.y += sin( uTime * 8.5 + dPhase + position.z * 3.0 ) * 0.16 * dTail;`,
          );
      };
      const im = new THREE.InstancedMesh(geo, mat, this.plan.dolphins.length);
      im.frustumCulled = false;
      im.castShadow = true;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.dolphinMesh = im;
      this.group.add(im);
    }

    // 7. Rising seabed bubble streams from coral vents
    if (this.plan.vents.length) {
      const total = this.plan.vents.length * BUBBLE_PER_VENT;
      const pos = new Float32Array(total * 3);
      const rnd = mulberry32(seed ^ 0x77b1);
      for (let v = 0; v < this.plan.vents.length; v++) {
        for (let b = 0; b < BUBBLE_PER_VENT; b++) {
          this.bubbleSeeds.push({
            vent: v,
            offset: b / BUBBLE_PER_VENT + rnd() * 0.12,
            speed: lerp(0.14, 0.26, rnd()),
            wobble: rnd() * Math.PI * 2,
          });
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({
        map: this.bubbleTex,
        color: 0xe2fbff,
        size: 0.24,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        sizeAttenuation: true,
      });
      this.bubblePoints = new THREE.Points(geo, mat);
      this.bubblePoints.frustumCulled = false;
      this.bubblePoints.renderOrder = 3;
      this.group.add(this.bubblePoints);
    }

    // Populate initial dynamic matrices immediately so frame 0 is already alive
    this.update(0.016, 0, new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, 4, 0), 1);
  }

  /** Per-frame update of swimming wildlife, sunbeams, rising bubbles, and marine snow. */
  update(dt: number, elapsed: number, playerPos: THREE.Vector3, camPos: THREE.Vector3, sunStrength: number) {
    this.timeUniform.value = elapsed;
    this.sunUniform.value = clamp01(sunStrength);
    this.camYUniform.value = camPos.y;

    if (!this.field) return;
    const heightFn = (x: number, z: number) => this.field.height(x, z);

    // 1. Update fish schools
    if (this.fishMesh && this.plan.fish.length) {
      stepFishSchools(this.plan.fish, dt, elapsed, playerPos.x, playerPos.y, playerPos.z, heightFn);
      for (let i = 0; i < this.plan.fish.length; i++) {
        const f = this.plan.fish[i];
        _pos.set(f.x, f.y, f.z);
        _euler.set(f.pitch, f.yaw, f.bank, 'YXZ');
        _quat.setFromEuler(_euler);
        _scale.set(f.scale, f.scale, f.scale);
        _mat.compose(_pos, _quat, _scale);
        this.fishMesh.setMatrixAt(i, _mat);
      }
      this.fishMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Update jellyfish
    if (this.jellyMesh && this.plan.jellies.length) {
      stepJellyfish(this.plan.jellies, dt, elapsed);
      for (let i = 0; i < this.plan.jellies.length; i++) {
        const j = this.plan.jellies[i];
        _pos.set(j.x, j.y, j.z);
        _euler.set(Math.sin(elapsed * 0.7 + j.phase) * 0.12, j.phase + elapsed * 0.15, Math.cos(elapsed * 0.6 + j.phase) * 0.12, 'YXZ');
        _quat.setFromEuler(_euler);
        _scale.set(j.scale, j.scale, j.scale);
        _mat.compose(_pos, _quat, _scale);
        this.jellyMesh.setMatrixAt(i, _mat);
      }
      this.jellyMesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Update manta rays
    if (this.mantaMesh && this.plan.mantas.length) {
      stepMantaRays(this.plan.mantas, dt, elapsed);
      for (let i = 0; i < this.plan.mantas.length; i++) {
        const m = this.plan.mantas[i];
        _pos.set(m.x, m.y, m.z);
        _euler.set(m.pitch, m.yaw, m.bank, 'YXZ');
        _quat.setFromEuler(_euler);
        _scale.set(m.scale, m.scale, m.scale);
        _mat.compose(_pos, _quat, _scale);
        this.mantaMesh.setMatrixAt(i, _mat);
      }
      this.mantaMesh.instanceMatrix.needsUpdate = true;
    }

    // 3b. Update leaping coastal dolphins
    if (this.dolphinMesh && this.plan.dolphins.length) {
      stepDolphins(this.plan.dolphins, dt, elapsed, playerPos);
      for (let i = 0; i < this.plan.dolphins.length; i++) {
        const d = this.plan.dolphins[i];
        _pos.set(d.x, d.y, d.z);
        _euler.set(d.pitch, d.yaw, d.bank, 'YXZ');
        _quat.setFromEuler(_euler);
        _scale.set(d.scale, d.scale, d.scale);
        _mat.compose(_pos, _quat, _scale);
        this.dolphinMesh.setMatrixAt(i, _mat);
      }
      this.dolphinMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Update rising seabed bubble columns
    if (this.bubblePoints && this.bubbleSeeds.length) {
      const attr = this.bubblePoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < this.bubbleSeeds.length; i++) {
        const b = this.bubbleSeeds[i];
        const v = this.plan.vents[b.vent];
        const cycle = (elapsed * b.speed + b.offset) % 1;
        const y = lerp(v.y, v.topY, cycle);
        const sway = 0.08 + cycle * 0.22;
        arr[i * 3] = v.x + Math.sin(elapsed * 2.2 + b.wobble + cycle * 6) * sway;
        arr[i * 3 + 1] = y;
        arr[i * 3 + 2] = v.z + Math.cos(elapsed * 1.9 + b.wobble + cycle * 5) * sway;
      }
      attr.needsUpdate = true;
    }

    // 5. Center sunbeams and ambient marine snow around camera/player when underwater
    const underwater = camPos.y < 0.5;
    this.rayGroup.visible = underwater && sunStrength > 0.06;
    if (this.rayGroup.visible) {
      this.rayGroup.position.set(playerPos.x, 0, playerPos.z);
    }

    this.snowPoints.visible = camPos.y < 0.05;
    if (this.snowPoints.visible) {
      const attr = this.snowPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < this.snowSeeds.length; i++) {
        const s = this.snowSeeds[i];
        arr[i * 3] = camPos.x + s.x + Math.sin(elapsed * 0.45 + s.phase) * 0.65;
        arr[i * 3 + 1] = Math.min(-0.18, s.y + Math.cos(elapsed * 0.35 + s.phase) * 0.35);
        arr[i * 3 + 2] = camPos.z + s.z + Math.cos(elapsed * 0.42 + s.phase) * 0.65;
      }
      attr.needsUpdate = true;
    }
  }

  /** Summary counts for diagnostics/tests. */
  get summary() {
    return {
      kelp: this.plan.kelp.length,
      anemones: this.plan.anemones.length,
      clams: this.plan.clams.length,
      fish: this.plan.fish.length,
      jellies: this.plan.jellies.length,
      mantas: this.plan.mantas.length,
      dolphins: this.plan.dolphins.length,
      vents: this.plan.vents.length,
    };
  }

  /** Finds the richest multi-species underwater reef hub (kelp + anemones + fish + jellyfish). */
  featuredReefSpot(): { x: number; y: number; z: number } | null {
    if (this.plan.fish.length) {
      let best = this.plan.fish[0];
      let bestScore = -1;
      for (let i = 0; i < this.plan.fish.length; i += 4) {
        const f = this.plan.fish[i];
        if (f.baseY > -1.3 || f.baseY < -5.8) continue;
        let score = 0;
        for (const k of this.plan.kelp) {
          if ((k.x - f.cx) ** 2 + (k.z - f.cz) ** 2 < 64) score += 2;
        }
        for (const j of this.plan.jellies) {
          if ((j.cx - f.cx) ** 2 + (j.cz - f.cz) ** 2 < 144) score += 5;
        }
        for (const a of this.plan.anemones) {
          if ((a.x - f.cx) ** 2 + (a.z - f.cz) ** 2 < 64) score += 2;
        }
        if (score > bestScore) {
          bestScore = score;
          best = f;
        }
      }
      return { x: best.cx, y: best.baseY, z: best.cz };
    }
    if (this.plan.kelp.length) {
      const k = this.plan.kelp[0];
      return { x: k.x, y: k.y + 1.2, z: k.z };
    }
    return null;
  }

  dispose() {
    this.clearDynamicMeshes();
    this.rayMat.dispose();
    for (const c of this.rayGroup.children) (c as THREE.Mesh).geometry.dispose();
    this.snowPoints.geometry.dispose();
    (this.snowPoints.material as THREE.Material).dispose();
    this.bubbleTex.dispose();
  }
}
