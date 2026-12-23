import * as THREE from 'three';
import { IslandField, TILE, SEA, tileKey, tileOf, tileBounds, TileState } from './world';
import { AssetLibrary, materialFor, materialForFauna, ModelEntry } from './assets';
import { mulberry32, lerp } from '../lib/noise';
import { SPECIES, LANDMARKS } from './biomes';
import type { BiomeWeights, PropRule, SpeciesRule } from './biomes';
import { createFaunaSim, FAUNA_LABELS, greetFaunaSim, rigForFauna, stepFaunaSim, type FaunaRig, type FaunaSim } from './faunaAI';
import type { ResolvedPlacement } from './spatialReferee';

/**
 * Everything standing on the ground: where each prefab instance is, and the
 * instanced meshes that draw them.
 *
 * Instances never move, so each one owns its matrix. The renderer only decides,
 * a few times a second, which instances are near the player (full-detail mesh)
 * and which are in the far ring (decimated mesh); everything beyond the fog is
 * not drawn at all.
 */
export interface PropInstance {
  model: string;
  x: number;
  y: number;
  z: number;
  scale: number;
  matrix: THREE.Matrix4;
  /** collision + camera-occlusion cylinder; all zero for walk-through detail */
  r: number;
  top: number;
  /** a model that stands on several feet (an arch): one cylinder per foot, in world space */
  shape?: { x: number; z: number; r: number; top: number }[];
  crownR: number;
  solid: boolean;
  shrub?: boolean;
  spacing: number;
  tile: number;
  fade: number;
  /** seconds to keep the instance invisible before it fades in (staggered reveal) */
  hold: number;
}

const HASH_CELL = 4;

export class PropSet {
  all: PropInstance[] = [];
  byTile = new Map<number, PropInstance[]>();
  byModel = new Map<string, PropInstance[]>();
  private hash = new Map<number, PropInstance[]>();
  version = 0;
  private stamp = 0;

  add(tile: number, list: PropInstance[]) {
    if (!list.length) return;
    const cur = this.byTile.get(tile) ?? [];
    this.byTile.set(tile, cur.concat(list));
    for (const p of list) {
      this.all.push(p);
      const m = this.byModel.get(p.model);
      if (m) m.push(p);
      else this.byModel.set(p.model, [p]);
      const k = hashKey(p.x, p.z);
      const h = this.hash.get(k);
      if (h) h.push(p);
      else this.hash.set(k, [p]);
    }
    this.version++;
  }

  removeTile(tile: number) {
    const list = this.byTile.get(tile);
    if (!list) return;
    const gone = new Set(list);
    this.byTile.delete(tile);
    this.all = this.all.filter((p) => !gone.has(p));
    for (const [id, arr] of this.byModel) {
      const kept = arr.filter((p) => !gone.has(p));
      if (kept.length) this.byModel.set(id, kept);
      else this.byModel.delete(id);
    }
    this.rehash();
    this.version++;
  }

  clear() {
    this.all = [];
    this.byTile.clear();
    this.byModel.clear();
    this.hash.clear();
    this.version++;
  }

  private rehash() {
    this.hash.clear();
    for (const p of this.all) {
      const k = hashKey(p.x, p.z);
      const h = this.hash.get(k);
      if (h) h.push(p);
      else this.hash.set(k, [p]);
    }
  }

  /** Instances within `r` of a point (deduplicated). */
  near(x: number, z: number, r: number, out: PropInstance[]): PropInstance[] {
    out.length = 0;
    const s = ++this.stamp;
    const c0 = Math.floor((x - r) / HASH_CELL);
    const c1 = Math.floor((x + r) / HASH_CELL);
    const d0 = Math.floor((z - r) / HASH_CELL);
    const d1 = Math.floor((z + r) / HASH_CELL);
    const r2 = r * r;
    for (let j = d0; j <= d1; j++) {
      for (let i = c0; i <= c1; i++) {
        const list = this.hash.get((i + 512) * 4096 + (j + 512));
        if (!list) continue;
        for (const p of list) {
          if ((p as unknown as { _s?: number })._s === s) continue;
          (p as unknown as { _s?: number })._s = s;
          const dx = p.x - x;
          const dz = p.z - z;
          if (dx * dx + dz * dz < r2) out.push(p);
        }
      }
    }
    return out;
  }
}

function hashKey(x: number, z: number): number {
  return (Math.floor(x / HASH_CELL) + 512) * 4096 + (Math.floor(z / HASH_CELL) + 512);
}

export interface Avoid {
  x: number;
  z: number;
  r: number;
  /** only keep solid props (trees, rocks, landmarks) out; ground cover may grow here */
  solidOnly?: boolean;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _qy = new THREE.Quaternion();
const _tilt = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _axis = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function instanceOf(entry: ModelEntry, x: number, y: number, z: number, slope: number, nrm: [number, number, number], s: number, rot: number, tile: number, spacing: number, waterSurface = false, upright = false): PropInstance {
  const solid = !!entry.collide;
  const isShrub = entry.kind === 'shrub';
  const isGroundCover = !solid && !isShrub && (entry.kind === 'plant' || entry.kind === 'detail');
  // Ground cover (grass tufts, ferns, wildflowers, starfish) sits flush on the exact triangle
  // surface and tilts closely with the hillside normal so no leaf tips bury into slopes.
  // Explicit architectural landmarks (`upright = true`) stand plumb vertical with gentle foundation grounding.
  const sink = upright ? Math.max(0.06, entry.sink + slope * 0.45) : solid ? entry.sink + slope * 0.95 : isShrub ? Math.max(0.02, entry.sink + slope * 0.32) : 0;
  _p.set(x, y - sink * s, z);
  _qy.setFromAxisAngle(UP, rot);
  if (!waterSurface && !upright && (solid || isShrub || isGroundCover)) {
    _axis.set(-nrm[2], 0, nrm[0]);
    if (_axis.lengthSq() > 1e-6) {
      _axis.normalize();
      const tiltWeight = isGroundCover ? 0.82 : isShrub ? 0.55 : entry.kind === 'tree' ? 0.1 : 0.42;
      _tilt.setFromAxisAngle(_axis, Math.acos(Math.max(-1, Math.min(1, nrm[1]))) * tiltWeight);
      _q.copy(_qy).premultiply(_tilt);
    } else {
      _q.copy(_qy);
    }
  } else {
    _q.copy(_qy);
  }
  _s.set(s, upright ? s : s * (0.94 + (rot / (Math.PI * 2)) * 0.15), s);
  _m.compose(_p, _q, _s);
  // one foot: one cylinder round it. Several feet (an arch, a rib cage): a cylinder
  // each, turned with the instance, so the opening between them stays open to walk through
  const col = entry.collide;
  const feet = solid && Array.isArray(col) ? col : null;
  let r = 0;
  let top = 0;
  let shape: PropInstance['shape'];
  if (solid && feet) {
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    shape = feet.map((c) => {
      r = Math.max(r, (Math.hypot(c.x, c.z) + c.r) * s);
      top = Math.max(top, _p.y + c.h * s);
      return { x: x + (c.x * cr + c.z * sr) * s, z: z + (-c.x * sr + c.z * cr) * s, r: c.r * s, top: _p.y + c.h * s };
    });
  } else if (solid && col) {
    r = (col as { r: number }).r * s;
    top = y + (col as { h: number }).h * s;
  }
  const horizSpan = Math.max(entry.size[0], entry.size[2]) * s;
  const visualR =
    entry.kind === 'tree'
      ? Math.max(r, horizSpan * 0.36)
      : entry.kind === 'landmark' || entry.kind === 'rock'
        ? Math.max(r, horizSpan * 0.48)
        : Math.max(r, horizSpan * 0.42);
  return {
    model: entry.id,
    x,
    y,
    z,
    scale: s,
    matrix: _m.clone(),
    r,
    top,
    shape,
    crownR: visualR,
    solid,
    shrub: isShrub,
    spacing,
    tile,
    fade: 1,
    hold: 0,
  };
}

/**
 * Places one tile's props. A tile with a card grows what the card asked for; any
 * other tile grows whatever its climate supports: every species of the table, as
 * dense as its niche is at each spot, so the vegetation changes with the climate
 * and not at the tile's edge. Landmarks go first (each claims a clearing), then
 * trees, rocks and ground cover respect each other's spacing.
 */
export function scatterTile(
  field: IslandField,
  tile: TileState,
  library: AssetLibrary,
  set: PropSet,
  seed: number,
  avoid: Avoid[],
  surfaceHeight?: (x: number, z: number) => number,
  explicitPlacements?: ResolvedPlacement[],
): { placed: PropInstance[]; missing: string[] } {
  const rnd = mulberry32(seed);
  const placed: PropInstance[] = [];
  const missing: string[] = [];
  const key = tileKey(tile.x, tile.z);
  const sampleH = surfaceHeight ?? ((x: number, z: number) => field.height(x, z));
  const scratch: PropInstance[] = [];
  const w: BiomeWeights = { snow: 0, desert: 0, swamp: 0, forest: 0, meadow: 0, volcanic: 0, taiga: 0, jungle: 0, badlands: 0, tundra: 0, highland: 0, glacier: 0 };
  const tm: [number, number] = [0, 0];

  // Phase 1: Explicit WorldClaw-style Scene Graph placements (already vetted by SpatialReferee)
  const localAvoid: Avoid[] = [...avoid];
  if (explicitPlacements && explicitPlacements.length) {
    for (const ep of explicitPlacements) {
      const lib = library.get(ep.model);
      if (!lib) {
        missing.push(ep.model);
        continue;
      }
      const entry = lib.entry;
      const isWater = ep.zone === 'water' || ep.zone === 'shore';
      const y = ep.zone === 'water' ? SEA - 0.12 : ep.zone === 'shore' ? SEA - 0.08 : sampleH(ep.x, ep.z);
      const slope = isWater ? 0 : field.slope(ep.x, ep.z);
      const nrm: [number, number, number] = isWater ? [0, 1, 0] : field.normal(ep.x, ep.z);
      const sc = ep.scale * lerp(entry.scale[0], entry.scale[1], 0.5);
      const inst = instanceOf(entry, ep.x, y, ep.z, slope, nrm, sc, ep.yaw, key, Math.max(2.0, ep.footprintR * 1.4), isWater, ep.upright);
      placed.push(inst);
      // Reserve clearing around explicit structures so background trees/rocks never clip into them
      localAvoid.push({
        x: ep.x,
        z: ep.z,
        r: Math.max(1.8, ep.footprintR + (ep.op === 'hero_place' ? 2.4 : 1.4)),
        solidOnly: ep.op !== 'hero_place',
      });
    }
  }

  // what to grow, and how much of it. A species' niche, averaged over the tile,
  // turns "this dense where it is at home" into a number of plants to expect here.
  interface Job {
    rule: PropRule;
    niche?: SpeciesRule['niche'];
    target: number;
    priority?: number;
  }
  const jobs: Job[] = [];
  const hasExtra = !!(tile.spec.extra && tile.spec.extra.length > 0);
  const hasExplicitLayout = !!(explicitPlacements && explicitPlacements.length > 0);
  const hasExtraLandmark =
    !!tile.spec.extra?.some((r) => r.landmark) ||
    !!explicitPlacements?.some((ep) => ep.op === 'hero_place');
  const isPromptTile = (tile.spec.source === 'ai' || tile.spec.source === 'local') && (hasExtra || hasExplicitLayout);
  const explicitPropModels = new Set<string>();
  if (tile.props && tile.props.length > 0) {
    for (const rule of tile.props) {
      jobs.push({ rule, target: rule.n, priority: 2 });
      explicitPropModels.add(rule.model);
    }
  }
  // Always populate the full natural biome ecosystem (trees, shrubs, grass, wildflowers, rocks & wildlife/animals)
  // so generated islands are complete living ecosystems rather than bare terrain with a few isolated props.
  {
    const N = 7;
    const speciesSum = new Float64Array(SPECIES.length);
    const landmarkSum = new Float64Array(LANDMARKS.length);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = tile.x * TILE + ((i + 0.5) / N - 0.5) * TILE;
        const z = tile.z * TILE + ((j + 0.5) / N - 0.5) * TILE;
        field.weights(x, z, w);
        field.climate(x, z, tm);
        SPECIES.forEach((s, k) => (speciesSum[k] += Math.min(1, s.niche(w, tm[0], tm[1]))));
        LANDMARKS.forEach((s, k) => (landmarkSum[k] += Math.min(1, s.niche(w, tm[0], tm[1]))));
      }
    }
    const n = N * N;
    const climateScale = isPromptTile ? 0.92 : 1.0;
    SPECIES.forEach((s, k) => {
      if (explicitPropModels.has(s.model)) return;
      const a = speciesSum[k] / n;
      if (a > 0.03) jobs.push({ rule: s, niche: s.niche, target: s.n * a * climateScale, priority: 0 });
    });
    // one climate landmark at most, unless the prompt card already supplies its own landmark(s)
    if (!hasExtraLandmark) {
      let best = -1;
      let bestA = 0.5;
      LANDMARKS.forEach((_s, k) => {
        const a = landmarkSum[k] / n;
        if (a > bestA) {
          bestA = a;
          best = k;
        }
      });
      if (best >= 0) jobs.push({ rule: LANDMARKS[best], niche: LANDMARKS[best].niche, target: 1, priority: 1 });
    }
  }
  // Prompt-authored landmarks & custom models go FIRST so they claim prime central terrain
  for (const rule of tile.spec.extra ?? []) jobs.push({ rule, target: rule.n, priority: rule.landmark ? 3 : 2 });
  jobs.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || (b.rule.landmark ? 1 : 0) - (a.rule.landmark ? 1 : 0));

  const blocked = (x: number, z: number, solid: boolean) => {
    for (const a of localAvoid) {
      if (a.solidOnly && !solid) continue;
      const dx = x - a.x;
      const dz = z - a.z;
      if (dx * dx + dz * dz < a.r * a.r) return true;
    }
    return false;
  };
  // Spacing is NOT symmetric. Two solid props (trees, rocks, landmarks) keep
  // their own spacing from each other, but ground cover only has to clear its own
  // spacing and the trunk it would otherwise grow through. Applying a tree's 4 BU
  // spacing to every blade of grass left a bare ring around each trunk.
  // A solid prop (tree, rock, animal) does NOT have to clear ground cover: grass and
  // flowers grow right up to a trunk, and an animal standing in a meadow is standing in
  // grass. Returning 0 for that pair is what lets wide-spaced rules place at all — with
  // spacing*0.5 they collided with the nearest blade of grass and every candidate failed.
  // Spacing rules prevent interpenetration without creating bare dead zones:
  // - Two solid props honour both spacings (plus physical radii)
  // - Shrubs keep clear of boulders, trunks and other shrubs so bushes never clip into rocks
  // - Ground cover (grass/flowers) clears solid prop radii with a clean margin
  const limit = (spacing: number, solid: boolean, isShrub: boolean, selfR: number, p: PropInstance) => {
    if (solid && p.solid) return Math.max(spacing, p.spacing, selfR + p.crownR + 0.45);
    if ((solid && p.shrub) || (isShrub && p.solid)) return Math.max(1.35, Math.min(spacing, p.spacing) * 0.75, (solid ? selfR : p.crownR) + 0.78);
    if (isShrub && p.shrub) return Math.max(1.25, Math.max(spacing, p.spacing) * 0.8);
    if (solid) return 0; // solid prop placed after small ground cover ignores grass blades
    if (p.solid) return Math.max(p.r, p.crownR * 0.65) + 0.48; // ground cover keeps outside boulders & trunks
    return spacing * 0.52;
  };
  const crowded = (x: number, z: number, spacing: number, solid: boolean, isShrub: boolean, selfR: number) => {
    for (const p of placed) {
      const lim = limit(spacing, solid, isShrub, selfR, p);
      if (lim <= 0) continue;
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz < lim * lim) return true;
    }
    const reach = spacing + 11; // the widest spacing a rule may ask for
    for (const p of set.near(x, z, reach, scratch)) {
      const lim = limit(spacing, solid, isShrub, selfR, p);
      if (lim <= 0) continue;
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz < lim * lim) return true;
    }
    return false;
  };

  interface Spot {
    x: number;
    z: number;
    h: number;
    slope: number;
    nrm: [number, number, number];
  }

  // one random candidate that satisfies a job's constraints, or null
  const candidate = (job: Job, spread: number): Spot | null => {
    const rule = job.rule;
    const x = tile.x * TILE + (rnd() * 2 - 1) * spread * TILE;
    const z = tile.z * TILE + (rnd() * 2 - 1) * spread * TILE;
    // only inside this tile's own cell: the neighbours fill their side by the same rule
    const [tx, tz] = tileOf(x, z);
    if (tx !== tile.x || tz !== tile.z) return null;
    const h = field.height(x, z);
    if (h < (rule.minH ?? (rule.water ? -2 : 0.4)) || h > (rule.maxH ?? (rule.water ? -0.1 : 40))) return null;
    if (
      tile.feature?.type === 'lake' &&
      /^(coral_|beach_starfish)/.test(rule.model) &&
      Math.hypot(x - tile.feature.x, z - tile.feature.z) < tile.feature.r * 1.18
    ) {
      return null;
    }
    if (rule.cluster !== undefined && field.patchNoise(x, z) < rule.cluster) return null;
    // the climate decides, spot by spot (the field keeps what it sampled for this point)
    if (job.niche) {
      field.weights(x, z, w);
      field.climate(x, z, tm);
      const k = job.niche(w, tm[0], tm[1]);
      if (k <= 0.02 || rnd() > Math.min(1, k)) return null;
    }
    const slope = field.slope(x, z);
    if (slope > (rule.maxSlope ?? 0.7)) return null;
    const entryForBlock = library.get(rule.model)?.entry;
    const isSolidModel = !!entryForBlock?.collide;
    if (blocked(x, z, isSolidModel || entryForBlock?.kind === 'shrub')) return null;
    // Keep stamped gravel walking paths clear of blocking trees, boulders, and shrubs
    if (isSolidModel && field.isOnPath(x, z, 0.85)) return null;
    // Keep 3D cave mouths, skylights, waterfalls, and flowing river channels clear of blocking trees, canopies & boulders
    const caves = field.getCaves();
    const isTreeLike = entryForBlock?.kind === 'tree';
    if (caves && caves.isNearEntrance(x, z, isTreeLike ? 9.5 : isSolidModel ? 6.2 : 2.6)) return null;
    const hydro = field.getHydrology();
    if (hydro && !rule.water) {
      if (isSolidModel && hydro.isNearWaterfall?.(x, z, isTreeLike ? 7.8 : 5.2)) return null;
      const hs = hydro.sample(x, z);
      if (hs.inWater > 0.01 || hs.bankWet > (isSolidModel ? 0.35 : 0.62)) return null;
    }
    return { x, z, h, slope, nrm: [0, 1, 0] as [number, number, number] };
  };

  for (const job of jobs) {
    const rule = job.rule;
    const lib = library.get(rule.model);
    if (!lib) {
      missing.push(rule.model);
      continue;
    }
    const entry = lib.entry;
    const spacing = rule.spacing ?? 1.2;
    const isSolid = !!entry.collide;
    const isShrub = entry.kind === 'shrub';
    const avgScale = (entry.scale[0] + entry.scale[1]) * 0.5 * (rule.scale ? (rule.scale[0] + rule.scale[1]) * 0.5 : 1);
    const colR = isSolid
      ? Array.isArray(entry.collide)
        ? Math.max(...entry.collide.map((c) => Math.hypot(c.x, c.z) + c.r)) * avgScale
        : (entry.collide as { r: number }).r * avgScale
      : 0;
    const horizSpan = Math.max(entry.size[0], entry.size[2]) * avgScale;
    const baseR = isSolid
      ? entry.kind === 'tree'
        ? Math.max(colR, horizSpan * 0.36)
        : Math.max(colR, horizSpan * 0.48)
      : horizSpan * 0.35;
    if (rule.landmark) {
      // A rainbow arch on a lake tile spans dramatically right across the lake basin!
      if (tile.feature?.type === 'lake' && /rainbow|prism_arch|虹/i.test(rule.model)) {
        const lx = tile.feature.x;
        const lz = tile.feature.z;
        const sc = lerp(entry.scale[0], entry.scale[1], rnd()) * (rule.scale ? lerp(rule.scale[0], rule.scale[1], rnd()) : 1);
        const inst = instanceOf(entry, lx, SEA - 0.15, lz, 0, [0, 1, 0], sc, rnd() * Math.PI, key, spacing, true);
        placed.push(inst);
        continue;
      }
      // a landmark takes the flattest free spot in the inner part of the tile,
      // so it never hangs off a bank or lands on top of something else
      let best: Spot | null = null;
      for (let k = 0; k < 70; k++) {
        const c = candidate(job, 0.32);
        if (c && !crowded(c.x, c.z, spacing, true, false, baseR) && (!best || c.slope < best.slope)) best = c;
      }
      // Fallback pass for steep mountain/volcano land tiles (never relocate underwater rules onto dry land!)
      const isUnderwaterRule = rule.maxH !== undefined && rule.maxH < 0;
      if (!best && !isUnderwaterRule) {
        const relaxedJob: Job = {
          ...job,
          rule: {
            ...rule,
            maxSlope: Math.max(rule.maxSlope ?? 0.4, 0.78),
            minH: Math.min(rule.minH ?? 0.6, 0.3),
            maxH: Math.max(rule.maxH ?? 40, 40),
          },
        };
        for (let k = 0; k < 100; k++) {
          const c = candidate(relaxedJob, 0.44);
          if (c && !crowded(c.x, c.z, Math.min(spacing, 4.5), true, false, baseR) && (!best || c.slope < best.slope)) best = c;
        }
      }
      if (best) {
        best.nrm = field.normal(best.x, best.z);
        const sc = lerp(entry.scale[0], entry.scale[1], rnd()) * (rule.scale ? lerp(rule.scale[0], rule.scale[1], rnd()) : 1);
        const inst = instanceOf(entry, best.x, sampleH(best.x, best.z), best.z, best.slope, best.nrm, sc, rnd() * Math.PI * 2, key, spacing, false);
        placed.push(inst);
        // and claims a clearing around itself
        localAvoid.push({ x: best.x, z: best.z, r: entry.size[0] * 0.55 + 2.2 });
      }
      continue;
    }
    let tries = Math.round(job.target) * 14 + 20;
    let made = 0;
    while (made < job.target && tries-- > 0) {
      const c = candidate(job, 0.5);
      if (!c || crowded(c.x, c.z, spacing, isSolid, isShrub, baseR)) continue;
      const sc = lerp(entry.scale[0], entry.scale[1], rnd()) * (rule.scale ? lerp(rule.scale[0], rule.scale[1], rnd()) : 1);
      const y = rule.water ? SEA + 0.06 : sampleH(c.x, c.z);
      const inst = instanceOf(entry, c.x, y, c.z, c.slope, field.normal(c.x, c.z), sc, rnd() * Math.PI * 2, key, spacing, !!rule.water);
      placed.push(inst);
      made++;
    }
    // If an explicitly authored prop (e.g. AI-generated custom model) couldn't place due to overly tight AI height/slope bounds, retry relaxed
    if (made === 0 && !job.niche && !rule.water && job.target >= 1) {
      const relaxedJob: Job = {
        ...job,
        rule: {
          ...rule,
          maxSlope: Math.max(rule.maxSlope ?? 0.65, 0.82),
          minH: Math.min(rule.minH ?? 0.4, 0.25),
          maxH: Math.max(rule.maxH ?? 40, 40),
        },
      };
      let rTries = Math.max(40, Math.round(job.target) * 10);
      while (made < Math.min(job.target, 6) && rTries-- > 0) {
        const c = candidate(relaxedJob, 0.48);
        if (!c || crowded(c.x, c.z, Math.min(spacing, 2.5), isSolid, isShrub, baseR)) continue;
        const sc = lerp(entry.scale[0], entry.scale[1], rnd()) * (rule.scale ? lerp(rule.scale[0], rule.scale[1], rnd()) : 1);
        const inst = instanceOf(entry, c.x, sampleH(c.x, c.z), c.z, c.slope, field.normal(c.x, c.z), sc, rnd() * Math.PI * 2, key, spacing, false);
        placed.push(inst);
        made++;
      }
    }
  }
  return { placed, missing };
}

export const UNDERWATER_TILE_KEY = -999999;

/**
 * Populates the surrounding coastal shelves, submerged bays, and inland lakebeds
 * (`-10.2 < h < -0.22`) with vibrant coral reefs, starfish, seabed boulders,
 * glowing deep crystals, sunken stone arches, whalebone ribs, and sunken boats.
 */
export function scatterUnderwater(
  field: IslandField,
  library: AssetLibrary,
  set: PropSet,
  seed: number,
  surfaceHeight?: (x: number, z: number) => number,
): PropInstance[] {
  const rnd = mulberry32(seed ^ 0x51a7b3);
  const sampleH = surfaceHeight ?? ((x: number, z: number) => field.height(x, z));
  const bounds = tileBounds(field.list(), 32);
  const placed: PropInstance[] = [];
  const scratch: PropInstance[] = [];

  interface ReefSpec {
    model: string;
    target: number;
    minH: number;
    maxH: number;
    spacing: number;
    scale: [number, number];
    maxSlope?: number;
    cluster?: number;
  }

  const specs: ReefSpec[] = [
    // Iconic underwater landmarks scattered along outer reefs & coves
    { model: 'cc0_rock_arch', target: 6, minH: -8.6, maxH: -2.6, spacing: 24, scale: [0.95, 1.35], maxSlope: 0.44 },
    { model: 'landmark_ribs', target: 5, minH: -8.8, maxH: -2.8, spacing: 26, scale: [0.9, 1.3], maxSlope: 0.46 },
    { model: 'cc0_boat', target: 6, minH: -7.5, maxH: -2.0, spacing: 22, scale: [1.0, 1.28], maxSlope: 0.4 },
    // Seabed reef boulders & mossy reef ledges (kept deep enough not to break surface unintentionally)
    { model: 'cc0_boulder_a', target: 58, minH: -9.6, maxH: -1.6, spacing: 5.2, scale: [0.75, 1.4], maxSlope: 0.58 },
    { model: 'cc0_boulder_b', target: 54, minH: -9.6, maxH: -1.45, spacing: 4.8, scale: [0.75, 1.3], maxSlope: 0.58 },
    { model: 'cc0_mossrock_a', target: 52, minH: -8.8, maxH: -1.4, spacing: 4.6, scale: [0.75, 1.3], maxSlope: 0.58 },
    // Glowing deep-sea crystal formations in deeper valleys
    { model: 'cc0_crystal_a', target: 42, minH: -9.8, maxH: -2.2, spacing: 5.2, scale: [1.0, 1.75], maxSlope: 0.58 },
    { model: 'cc0_crystal_b', target: 38, minH: -9.8, maxH: -2.2, spacing: 5.0, scale: [0.95, 1.65], maxSlope: 0.58 },
    { model: 'cc0_crystal_f', target: 28, minH: -9.8, maxH: -2.5, spacing: 5.8, scale: [0.95, 1.6], maxSlope: 0.58 },
    // Dense sunlit coral gardens strictly submerged below the waterline
    { model: 'coral_branch', target: 260, minH: -8.6, maxH: -1.45, spacing: 1.65, scale: [1.05, 1.9], maxSlope: 0.68 },
    { model: 'coral_brain', target: 220, minH: -8.2, maxH: -1.05, spacing: 1.55, scale: [1.0, 1.8], maxSlope: 0.68 },
    { model: 'coral_fan', target: 250, minH: -8.8, maxH: -1.5, spacing: 1.5, scale: [1.05, 1.95], maxSlope: 0.7 },
    // Colorful starfish dotting sandy shallows & reef clearings
    { model: 'beach_starfish', target: 165, minH: -7.2, maxH: -0.45, spacing: 1.4, scale: [1.0, 1.65], maxSlope: 0.55 },
  ];

  const isTooClose = (x: number, z: number, spacing: number, solid: boolean, selfR: number) => {
    for (const p of placed) {
      const lim = solid && p.solid ? Math.max(spacing, p.spacing, selfR + p.r + 0.5) : p.solid ? Math.max(spacing * 0.55, p.r + 0.55) : spacing * 0.62;
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz < lim * lim) return true;
    }
    for (const p of set.near(x, z, spacing + 6, scratch)) {
      const lim = solid && p.solid ? Math.max(spacing, p.spacing, selfR + p.r + 0.5) : p.solid ? p.r + 0.55 : spacing * 0.6;
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz < lim * lim) return true;
    }
    return false;
  };

  const spanX = bounds.maxX - bounds.minX;
  const spanZ = bounds.maxZ - bounds.minZ;

  // Pick 42 lush coastal coral-garden hubs so underwater vistas have rich multi-species reef clusters
  const hubs: { x: number; z: number }[] = [];
  let hubTries = 1400;
  while (hubs.length < 42 && hubTries-- > 0) {
    const x = bounds.minX + rnd() * spanX;
    const z = bounds.minZ + rnd() * spanZ;
    const h = field.height(x, z);
    if (h < -7.5 || h > -0.9) continue;
    if (field.slope(x, z) > 0.55) continue;
    hubs.push({ x, z });
  }

  for (const spec of specs) {
    const lib = library.get(spec.model);
    if (!lib) continue;
    const entry = lib.entry;
    const isSolid = !!entry.collide;
    const avgScale = (entry.scale[0] + entry.scale[1]) * 0.5 * (spec.scale ? (spec.scale[0] + spec.scale[1]) * 0.5 : 1);
    const colR = isSolid
      ? Array.isArray(entry.collide)
        ? Math.max(...entry.collide.map((c) => Math.hypot(c.x, c.z) + c.r)) * avgScale
        : (entry.collide as { r: number }).r * avgScale
      : 0;
    const horizSpan = Math.max(entry.size[0], entry.size[2]) * avgScale;
    const baseR = isSolid
      ? entry.kind === 'tree'
        ? Math.max(colR, horizSpan * 0.36)
        : Math.max(colR, horizSpan * 0.48)
      : horizSpan * 0.35;
    const isCoral = spec.model.startsWith('coral_') || spec.model === 'beach_starfish' || spec.model.startsWith('cc0_crystal');
    let made = 0;
    let tries = spec.target * 24 + 90;
    while (made < spec.target && tries-- > 0) {
      let x: number;
      let z: number;
      if (isCoral && hubs.length && rnd() < 0.72) {
        const hub = hubs[Math.floor(rnd() * hubs.length)];
        const ang = rnd() * Math.PI * 2;
        const rad = Math.sqrt(rnd()) * 7.8;
        x = hub.x + Math.cos(ang) * rad;
        z = hub.z + Math.sin(ang) * rad;
      } else {
        x = bounds.minX + rnd() * spanX;
        z = bounds.minZ + rnd() * spanZ;
      }
      const h = field.height(x, z);
      if (h < spec.minH || h > spec.maxH) continue;
      if (spec.cluster !== undefined && field.patchNoise(x, z) < spec.cluster) continue;
      const slope = field.slope(x, z);
      if (slope > (spec.maxSlope ?? 0.65)) continue;
      if (isTooClose(x, z, spec.spacing, isSolid, baseR)) continue;
      const sc = lerp(entry.scale[0], entry.scale[1], rnd()) * lerp(spec.scale[0], spec.scale[1], rnd());
      const y = sampleH(x, z);
      const inst = instanceOf(entry, x, y, z, slope, field.normal(x, z), sc, rnd() * Math.PI * 2, UNDERWATER_TILE_KEY, spec.spacing, false);
      placed.push(inst);
      made++;
    }
  }
  return placed;
}

interface MeshSet {
  entry: ModelEntry;
  list: PropInstance[];
  near: THREE.InstancedMesh;
  far: THREE.InstancedMesh;
  glowNear: THREE.InstancedMesh | null;
  glowFar: THREE.InstancedMesh | null;
  nearOcc: PropInstance[];
  farOcc: PropInstance[];
  isFauna: boolean;
}

interface FaunaAgent {
  inst: PropInstance;
  sim: FaunaSim;
  rig: FaunaRig;
  scaleY: number;
  sink: number;
}

const _fPos = new THREE.Vector3();
const _fQuat = new THREE.Quaternion();
const _fScale = new THREE.Vector3();
const _fEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _fTilt = new THREE.Quaternion();
const _fAxis = new THREE.Vector3();
const _sMat = new THREE.Matrix4();
const _sPos = new THREE.Vector3();
const _sQuat = new THREE.Quaternion();
const _sScale = new THREE.Vector3();
const _sRotX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI * 0.5);
const _zMat = new THREE.Matrix4();
const _zPos = new THREE.Vector3();
const _zQuat = new THREE.Quaternion();
const _zScale = new THREE.Vector3();
const _zTilt = new THREE.Quaternion();
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _obstacleScratch: PropInstance[] = [];

const MAX_FAUNA_SHADOWS = 160;
const MAX_SLEEP_Z = 96;

function makeFaunaShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(48, 48, 4, 48, 48, 46);
  g.addColorStop(0, 'rgba(18, 36, 42, 0.44)');
  g.addColorStop(0.55, 'rgba(22, 42, 50, 0.24)');
  g.addColorStop(0.84, 'rgba(26, 48, 56, 0.07)');
  g.addColorStop(1, 'rgba(26, 48, 56, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 96, 96);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSleepZTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 96, 96);
  // Soft dreamy halo behind crisp rounded Z glyph
  const g = ctx.createRadialGradient(48, 48, 4, 48, 48, 42);
  g.addColorStop(0, 'rgba(255, 250, 224, 0.55)');
  g.addColorStop(0.65, 'rgba(218, 240, 255, 0.16)');
  g.addColorStop(1, 'rgba(218, 240, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 96, 96);

  ctx.font = '700 56px "Nunito", "PingFang SC", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(42, 74, 102, 0.72)';
  ctx.strokeText('Z', 48, 52);
  ctx.fillStyle = '#fff9e6';
  ctx.fillText('Z', 48, 52);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class PropRenderer {
  readonly group = new THREE.Group();
  /** every instanced mesh that carries the per-instance fade attribute */
  readonly fadeMeshes: THREE.InstancedMesh[] = [];
  private sets = new Map<string, MeshSet>();
  private faunaGroups: { set: MeshSet; agents: FaunaAgent[] }[] = [];
  private library: AssetLibrary;
  private faunaShadowMesh: THREE.InstancedMesh;
  private sleepZMesh: THREE.InstancedMesh;
  private lastX = 1e9;
  private lastZ = 1e9;
  nearRadius = 34;
  farRadius = 62;

  constructor(library: AssetLibrary) {
    this.library = library;
    this.group.name = 'Props';

    // Grounded soft contact shadows under every nearby animal
    const shGeo = new THREE.PlaneGeometry(2, 2);
    const shMat = new THREE.MeshBasicMaterial({
      map: makeFaunaShadowTexture(),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.faunaShadowMesh = new THREE.InstancedMesh(shGeo, shMat, MAX_FAUNA_SHADOWS);
    this.faunaShadowMesh.count = 0;
    this.faunaShadowMesh.frustumCulled = false;
    this.faunaShadowMesh.renderOrder = 1;
    this.faunaShadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.faunaShadowMesh);

    // Floating dreamy "Zzz" sprites above sleeping wildlife
    const zGeo = new THREE.PlaneGeometry(0.48, 0.48);
    const zMat = new THREE.MeshBasicMaterial({
      map: makeSleepZTexture(),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      opacity: 0.96,
    });
    this.sleepZMesh = new THREE.InstancedMesh(zGeo, zMat, MAX_SLEEP_Z);
    this.sleepZMesh.count = 0;
    this.sleepZMesh.frustumCulled = false;
    this.sleepZMesh.renderOrder = 4;
    this.sleepZMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.sleepZMesh);
  }

  private make(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    n: number,
    shadow: boolean,
    fade?: THREE.InstancedBufferAttribute,
    withFaunaAnim = false,
    sharedAnim?: THREE.InstancedBufferAttribute,
    sharedAnim2?: THREE.InstancedBufferAttribute,
  ): THREE.InstancedMesh {
    // share the position/colour buffers with the library; only the fade/anim attributes are per mesh
    const g = new THREE.BufferGeometry();
    g.setIndex(geo.index ? geo.index : null);
    for (const name of Object.keys(geo.attributes)) g.setAttribute(name, geo.attributes[name]);
    g.boundingSphere = geo.boundingSphere ? geo.boundingSphere.clone() : null;
    // a glow sub-mesh passes its base mesh's attribute, so one write fades/animates both
    const fades = fade ? (fade.array as Float32Array) : new Float32Array(n).fill(1);
    g.setAttribute('aFade', fade ?? new THREE.InstancedBufferAttribute(fades, 1));
    let animArr: Float32Array | null = null;
    let anim2Arr: Float32Array | null = null;
    if (withFaunaAnim) {
      const a1 = sharedAnim ?? new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      const a2 = sharedAnim2 ?? new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      a1.setUsage(THREE.DynamicDrawUsage);
      a2.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aAnim', a1);
      g.setAttribute('aAnim2', a2);
      animArr = a1.array as Float32Array;
      anim2Arr = a2.array as Float32Array;
    }
    const im = new THREE.InstancedMesh(g, mat, n);
    im.count = 0;
    im.frustumCulled = false;
    im.castShadow = shadow;
    im.receiveShadow = true;
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.userData.fades = fades;
    if (animArr) im.userData.anim = animArr;
    if (anim2Arr) im.userData.anim2 = anim2Arr;
    if (!fade) this.fadeMeshes.push(im);
    this.group.add(im);
    return im;
  }

  /** Rebuilds every mesh after instances were added or removed. */
  sync(set: PropSet) {
    for (const s of this.sets.values()) {
      for (const m of [s.near, s.far, s.glowNear, s.glowFar]) {
        if (!m) continue;
        this.group.remove(m);
        // drop the per-mesh attributes first: the shared buffers must stay alive
        m.geometry.deleteAttribute('aFade');
        if (s.isFauna) {
          m.geometry.deleteAttribute('aAnim');
          m.geometry.deleteAttribute('aAnim2');
        }
        m.geometry.dispose();
      }
    }
    this.sets.clear();
    this.faunaGroups.length = 0;
    this.fadeMeshes.length = 0;
    this.faunaShadowMesh.count = 0;
    this.sleepZMesh.count = 0;

    let globalFaunaIdx = 0;
    for (const [id, list] of set.byModel) {
      const lib = this.library.get(id);
      if (!lib || !list.length) continue;
      const n = list.length;
      const e = lib.entry;
      const isFauna = e.kind === 'fauna';
      const rig = isFauna ? rigForFauna(id) : null;
      const base = isFauna && rig ? materialForFauna(e, rig, false) : materialFor(e, false);
      const glow = lib.glowNear ? (isFauna && rig ? materialForFauna(e, rig, true) : materialFor(e, true)) : null;
      // Fauna uses dedicated terrain-conforming contact shadows so sleeping/grazing silhouettes never detach
      const near = this.make(lib.near, base, n, isFauna ? false : e.castShadow, undefined, isFauna);
      const far = this.make(lib.far !== lib.near ? lib.far : lib.near, base, n, false, undefined, isFauna);
      const ms: MeshSet = {
        entry: e,
        list,
        near,
        far,
        glowNear:
          glow && lib.glowNear
            ? this.make(
                lib.glowNear,
                glow,
                n,
                false,
                near.geometry.getAttribute('aFade') as THREE.InstancedBufferAttribute,
                isFauna,
                near.geometry.getAttribute('aAnim') as THREE.InstancedBufferAttribute | undefined,
                near.geometry.getAttribute('aAnim2') as THREE.InstancedBufferAttribute | undefined,
              )
            : null,
        glowFar:
          glow && lib.glowFar
            ? this.make(
                lib.glowFar,
                glow,
                n,
                false,
                far.geometry.getAttribute('aFade') as THREE.InstancedBufferAttribute,
                isFauna,
                far.geometry.getAttribute('aAnim') as THREE.InstancedBufferAttribute | undefined,
                far.geometry.getAttribute('aAnim2') as THREE.InstancedBufferAttribute | undefined,
              )
            : null,
        nearOcc: new Array(n),
        farOcc: new Array(n),
        isFauna,
      };
      near.userData.occ = ms.nearOcc;
      far.userData.occ = ms.farOcc;
      this.sets.set(id, ms);

      if (isFauna && rig) {
        const bodyPad = Math.max(rig.halfW, (rig.headMaxZ - rig.tailZ) * 0.45) + 0.42;
        const agents: FaunaAgent[] = list.map((inst, idx) => {
          inst.matrix.decompose(_fPos, _fQuat, _fScale);
          _fEuler.setFromQuaternion(_fQuat, 'YXZ');
          // Push fauna clear of any adjacent solid boulders/trunks on spawn
          let sx = inst.x;
          let sz = inst.z;
          const nearSolid = set.near(sx, sz, 4.2, _obstacleScratch);
          for (let pass = 0; pass < 3; pass++) {
            for (let k = 0; k < nearSolid.length; k++) {
              const p = nearSolid[k];
              if (!p.solid || p === inst || p.model.startsWith('cc0_deer') || p.model.startsWith('cc0_fox') || p.model.startsWith('cc0_cow') || p.model.startsWith('cc0_cat') || p.model.startsWith('cc0_hedgehog') || p.model.startsWith('cc0_chicken') || p.model.startsWith('cc0_frog')) continue;
              const dx = sx - p.x;
              const dz = sz - p.z;
              const minD = p.r + bodyPad;
              const d2 = dx * dx + dz * dz;
              if (d2 < minD * minD) {
                const d = Math.sqrt(d2) || 0.01;
                const push = minD - d + 0.15;
                sx += (dx / d) * push;
                sz += (dz / d) * push;
              }
            }
          }
          inst.x = sx;
          inst.z = sz;
          const seed = Math.abs(Math.round(sx * 97 + sz * 193 + idx * 37)) + 1;
          const sim = createFaunaSim(id, sx, inst.y, sz, _fEuler.y, seed, globalFaunaIdx++);
          return {
            inst,
            sim,
            rig,
            scaleY: _fScale.y,
            sink: e.sink,
          };
        });
        this.faunaGroups.push({ set: ms, agents });
      }
    }
    this.lastX = 1e9;
    this.lastZ = 1e9;
    if (!this.farVisible) this.setFarVisible(false);
  }

  /** Sparse mode: skip the far ring of detail entirely. */
  setFarVisible(v: boolean) {
    this.farVisible = v;
    for (const s of this.sets.values()) {
      s.far.visible = v;
      if (s.glowFar) s.glowFar.visible = v;
    }
  }

  private farVisible = true;

  /**
   * Autonomous per-frame wildlife AI & GPU skeletal pose driver:
   * animals walk, gallop/run, dip to graze/peck, curl up & breathe while sleeping
   * (with drifting "Zzz" sprites), turn their heads curiously, and cast soft grounded
   * contact shadows across the terrain.
   */
  animateFauna(
    dt: number,
    field: IslandField,
    px: number,
    pz: number,
    dayTime = 0.42,
    camQuat?: THREE.Quaternion,
    propSet?: PropSet,
    surfaceHeight?: (x: number, z: number) => number,
    playerSpeed = 3.5,
    rainAmount = 0,
  ) {
    if (!this.faunaGroups.length || dt <= 0) return;
    const activeR2 = (this.farRadius + 12) ** 2;
    let shadowCount = 0;
    let zCount = 0;
    const sampleH = surfaceHeight ?? ((x: number, z: number) => field.height(x, z));

    const terrainQuery = {
      height: sampleH,
      slope: (x: number, z: number) => field.slope(x, z),
      isBlocked: propSet
        ? (x: number, z: number, pad = 0.5) => {
            const near = propSet.near(x, z, 3.6, _obstacleScratch);
            for (let i = 0; i < near.length; i++) {
              const p = near[i];
              if (!p.solid || p.model.startsWith('cc0_deer') || p.model.startsWith('cc0_fox') || p.model.startsWith('cc0_cow') || p.model.startsWith('cc0_cat') || p.model.startsWith('cc0_hedgehog') || p.model.startsWith('cc0_chicken') || p.model.startsWith('cc0_frog')) continue;
              const lim = p.r + pad;
              const dx = p.x - x;
              const dz = p.z - z;
              if (dx * dx + dz * dz < lim * lim) return true;
            }
            return false;
          }
        : undefined,
    };

    for (const group of this.faunaGroups) {
      const s = group.set;
      const small = Math.max(...s.entry.size) < 1.4;
      const nearR2 = (small ? 18 : this.nearRadius) ** 2;
      const farR2 = (small ? 34 : this.farRadius) ** 2;

      let ni = 0;
      let fi = 0;
      const fn = s.near.userData.fades as Float32Array;
      const ff = s.far.userData.fades as Float32Array;
      const animN = s.near.userData.anim as Float32Array;
      const anim2N = s.near.userData.anim2 as Float32Array;
      const animF = s.far.userData.anim as Float32Array;
      const anim2F = s.far.userData.anim2 as Float32Array;

      for (const a of group.agents) {
        const inst = a.inst;
        const sim = a.sim;
        const pdx = sim.x - px;
        const pdz = sim.z - pz;
        const pd2 = pdx * pdx + pdz * pdz;
        if (pd2 > activeR2) continue;

        stepFaunaSim(sim, dt, terrainQuery, px, pz, dayTime, playerSpeed, rainAmount);
        inst.x = sim.x;
        inst.y = sim.y;
        inst.z = sim.z;

        const nrm = field.normal(sim.x, sim.z);
        const slope = field.slope(sim.x, sim.z);
        // Keep feet flush on terrain while running/grazing, and settle cleanly when sleeping
        const sinkY = (a.sink + slope * 0.25) * inst.scale * (1 - sim.sleepBlend * 0.5);
        _fPos.set(sim.x, sim.y - sinkY + sim.bodyLift, sim.z);
        _fEuler.set(sim.bodyPitch, sim.yaw, sim.bodyRoll, 'YXZ');
        _fQuat.setFromEuler(_fEuler);
        _fAxis.set(-nrm[2], 0, nrm[0]);
        const hasTilt = _fAxis.lengthSq() > 1e-6;
        if (hasTilt) {
          _fAxis.normalize();
          _fTilt.setFromAxisAngle(_fAxis, Math.acos(Math.max(-1, Math.min(1, nrm[1]))) * 0.55);
          _fQuat.premultiply(_fTilt);
        }
        _fScale.set(inst.scale, a.scaleY, inst.scale);
        inst.matrix.compose(_fPos, _fQuat, _fScale);

        if (pd2 < nearR2) {
          s.near.setMatrixAt(ni, inst.matrix);
          s.glowNear?.setMatrixAt(ni, inst.matrix);
          fn[ni] = inst.fade;
          const o = ni * 4;
          animN[o] = sim.gaitPhase;
          animN[o + 1] = sim.moveAmp;
          animN[o + 2] = sim.eatBlend;
          animN[o + 3] = sim.sleepBlend;
          anim2N[o] = sim.headYaw;
          anim2N[o + 1] = sim.tailAmp;
          anim2N[o + 2] = sim.breathPhase;
          anim2N[o + 3] = sim.alertBlend;
          s.nearOcc[ni] = inst;
          ni++;
        } else if (pd2 < farR2) {
          s.far.setMatrixAt(fi, inst.matrix);
          s.glowFar?.setMatrixAt(fi, inst.matrix);
          ff[fi] = inst.fade;
          const o = fi * 4;
          animF[o] = sim.gaitPhase;
          animF[o + 1] = sim.moveAmp;
          animF[o + 2] = sim.eatBlend;
          animF[o + 3] = sim.sleepBlend;
          anim2F[o] = sim.headYaw;
          anim2F[o + 1] = sim.tailAmp;
          anim2F[o + 2] = sim.breathPhase;
          anim2F[o + 3] = sim.alertBlend;
          s.farOcc[fi] = inst;
          fi++;
        }

        // Grounded oval contact shadow beneath visible near animals
        if (pd2 < nearR2 && shadowCount < MAX_FAUNA_SHADOWS) {
          const airShrink = Math.max(0.55, 1 - sim.bodyLift * 0.65);
          const sleepWiden = 1 + sim.sleepBlend * 0.16;
          const sleepShorten = 1 - sim.sleepBlend * 0.12;
          _sPos.set(sim.x, sim.y + 0.038, sim.z);
          _sQuat.setFromAxisAngle(UP, sim.yaw).multiply(_sRotX);
          if (hasTilt) _sQuat.premultiply(_fTilt);
          _sScale.set(
            a.rig.shadowRx * inst.scale * airShrink * sleepWiden,
            a.rig.shadowRz * inst.scale * airShrink * sleepShorten,
            1,
          );
          _sMat.compose(_sPos, _sQuat, _sScale);
          this.faunaShadowMesh.setMatrixAt(shadowCount++, _sMat);
        }

        // Floating golden-white "Zzz" sprites drifting up from sleeping wildlife
        if (sim.sleepBlend > 0.62 && pd2 < 28 * 28 && camQuat && zCount + 3 <= MAX_SLEEP_Z) {
          const headFwd = a.rig.neckZ * inst.scale;
          const baseX = sim.x + Math.sin(sim.yaw) * headFwd;
          const baseZ = sim.z + Math.cos(sim.yaw) * headFwd;
          const baseY = sim.y + a.rig.sleepZHeight * inst.scale;
          for (let k = 0; k < 3; k++) {
            const cycle = ((sim.breathPhase * 0.24 + k / 3) % 1 + 1) % 1;
            const envelope = Math.sin(cycle * Math.PI);
            const scale = (0.48 + 0.62 * cycle) * envelope * sim.sleepBlend * (0.85 + Math.min(0.65, a.rig.bodyH * 0.45));
            if (scale < 0.04) continue;
            const driftSide = Math.sin(cycle * Math.PI * 2.2 + k * 1.7) * 0.2;
            const rise = cycle * (0.95 + a.rig.bodyH * 0.25);
            _zPos.set(baseX + driftSide, baseY + rise, baseZ + driftSide * 0.5);
            _zQuat.copy(camQuat);
            _zTilt.setFromAxisAngle(Z_AXIS, Math.sin(cycle * 4 + k) * 0.18);
            _zQuat.multiply(_zTilt);
            _zScale.set(scale, scale, scale);
            _zMat.compose(_zPos, _zQuat, _zScale);
            this.sleepZMesh.setMatrixAt(zCount, _zMat);
            zCount++;
          }
        }
      }

      s.near.count = ni;
      s.far.count = fi;
      s.near.instanceMatrix.needsUpdate = true;
      s.far.instanceMatrix.needsUpdate = true;
      (s.near.geometry.getAttribute('aFade') as THREE.InstancedBufferAttribute).needsUpdate = true;
      (s.far.geometry.getAttribute('aFade') as THREE.InstancedBufferAttribute).needsUpdate = true;
      (s.near.geometry.getAttribute('aAnim') as THREE.InstancedBufferAttribute).needsUpdate = true;
      (s.near.geometry.getAttribute('aAnim2') as THREE.InstancedBufferAttribute).needsUpdate = true;
      (s.far.geometry.getAttribute('aAnim') as THREE.InstancedBufferAttribute).needsUpdate = true;
      (s.far.geometry.getAttribute('aAnim2') as THREE.InstancedBufferAttribute).needsUpdate = true;
      if (s.glowNear) {
        s.glowNear.count = ni;
        s.glowNear.instanceMatrix.needsUpdate = true;
      }
      if (s.glowFar) {
        s.glowFar.count = fi;
        s.glowFar.instanceMatrix.needsUpdate = true;
      }
    }

    this.faunaShadowMesh.count = shadowCount;
    this.faunaShadowMesh.instanceMatrix.needsUpdate = true;
    this.sleepZMesh.count = zCount;
    this.sleepZMesh.instanceMatrix.needsUpdate = true;
  }

  /** Find nearest friendly/observable animal within reach for contextual `E` greeting prompt. */
  nearestFriendlyFauna(px: number, pz: number, maxDist = 7.2): { model: string; name: string; x: number; y: number; z: number; dist: number } | null {
    let best: { model: string; name: string; x: number; y: number; z: number; dist: number } | null = null;
    let bestD = maxDist;
    for (const group of this.faunaGroups) {
      for (const a of group.agents) {
        const sim = a.sim;
        if (sim.state === 'flee') continue;
        const d = Math.hypot(sim.x - px, sim.z - pz);
        if (d < bestD) {
          bestD = d;
          const info = FAUNA_LABELS[sim.model] ?? { name: '小动物', greet: '小动物开心地回应了你' };
          best = { model: sim.model, name: info.name, x: sim.x, y: sim.y, z: sim.z, dist: d };
        }
      }
    }
    return best;
  }

  /** Greet the nearest animal within `maxDist` — triggers a cheerful `play` reaction and returns toast copy. */
  greetNearestFauna(px: number, pz: number, maxDist = 7.5): { model: string; message: string } | null {
    let bestSim: FaunaSim | null = null;
    let bestD = maxDist;
    for (const group of this.faunaGroups) {
      for (const a of group.agents) {
        const sim = a.sim;
        if (sim.state === 'flee') continue;
        const d = Math.hypot(sim.x - px, sim.z - pz);
        if (d < bestD) {
          bestD = d;
          bestSim = sim;
        }
      }
    }
    if (!bestSim) return null;
    greetFaunaSim(bestSim, px, pz);
    const info = FAUNA_LABELS[bestSim.model] ?? { name: '小动物', greet: '小动物开心地回应了你' };
    return { model: bestSim.model, message: info.greet };
  }

  /** Snapshot of live fauna positions, states, and animation blends. */
  faunaPositions(): {
    model: string;
    x: number;
    y: number;
    z: number;
    state: string;
    moveAmp: number;
    eatBlend: number;
    sleepBlend: number;
  }[] {
    const out: {
      model: string;
      x: number;
      y: number;
      z: number;
      state: string;
      moveAmp: number;
      eatBlend: number;
      sleepBlend: number;
    }[] = [];
    for (const g of this.faunaGroups) {
      for (const a of g.agents) {
        out.push({
          model: a.inst.model,
          x: a.sim.x,
          y: a.sim.y,
          z: a.sim.z,
          state: a.sim.state,
          moveAmp: Number(a.sim.moveAmp.toFixed(2)),
          eatBlend: Number(a.sim.eatBlend.toFixed(2)),
          sleepBlend: Number(a.sim.sleepBlend.toFixed(2)),
        });
      }
    }
    return out;
  }

  /**
   * Assigns instances to the near and far meshes around the player. Cheap enough
   * to run whenever the player has moved a few BU, so detail follows them.
   */
  update(px: number, pz: number, force = false): boolean {
    if (!force && (px - this.lastX) ** 2 + (pz - this.lastZ) ** 2 < 9) return false;
    this.lastX = px;
    this.lastZ = pz;
    for (const s of this.sets.values()) {
      // Fauna meshes are updated every frame with live skeletal animations in animateFauna()
      if (s.isFauna && !force) continue;
      const isReef = s.entry.id.startsWith('coral_') || s.entry.id === 'beach_starfish';
      const small = !isReef && (s.entry.kind === 'plant' || s.entry.kind === 'detail' || Math.max(...s.entry.size) < 1.4);
      const radius =
        s.entry.kind === 'landmark'
          ? Math.max(this.nearRadius, s.entry.farCut)
          : isReef
            ? 28
            : small
              ? 12
              : s.entry.kind === 'shrub'
                ? 14
                : this.nearRadius;
      const farSet = isReef ? 50 : small ? 24 : s.entry.kind === 'shrub' ? 28 : this.farRadius;
      const nearSet2 = radius * radius;
      const farSet2 = farSet * farSet;
      let ni = 0;
      let fi = 0;
      const fn = s.near.userData.fades as Float32Array;
      const ff = s.far.userData.fades as Float32Array;
      for (const p of s.list) {
        const dx = p.x - px;
        const dz = p.z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 < nearSet2) {
          s.near.setMatrixAt(ni, p.matrix);
          s.glowNear?.setMatrixAt(ni, p.matrix);
          fn[ni] = p.fade;
          s.nearOcc[ni] = p;
          ni++;
        } else if (d2 < farSet2) {
          s.far.setMatrixAt(fi, p.matrix);
          s.glowFar?.setMatrixAt(fi, p.matrix);
          ff[fi] = p.fade;
          s.farOcc[fi] = p;
          fi++;
        }
      }
      s.near.count = ni;
      s.far.count = fi;
      s.near.instanceMatrix.needsUpdate = true;
      s.far.instanceMatrix.needsUpdate = true;
      (s.near.geometry.getAttribute('aFade') as THREE.InstancedBufferAttribute).needsUpdate = true;
      (s.far.geometry.getAttribute('aFade') as THREE.InstancedBufferAttribute).needsUpdate = true;
      if (s.glowNear) {
        s.glowNear.count = ni;
        s.glowNear.instanceMatrix.needsUpdate = true;
      }
      if (s.glowFar) {
        s.glowFar.count = fi;
        s.glowFar.instanceMatrix.needsUpdate = true;
      }
    }
    return true;
  }

  /** Near/far instance lists of one mesh, for the camera fade test. */
  occludersOf(mesh: THREE.InstancedMesh): PropInstance[] | null {
    for (const s of this.sets.values()) {
      if (s.near === mesh) return s.nearOcc;
      if (s.far === mesh) return s.farOcc;
    }
    return null;
  }

  get drawMeshes(): number {
    let n = 0;
    for (const s of this.sets.values()) n += 2 + (s.glowNear ? 2 : 0);
    return n;
  }
}
