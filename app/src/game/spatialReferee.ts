/**
 * Deterministic Spatial Referee (WorldClaw-inspired physical & geometric placement verifier).
 *
 * Runs on every tile carrying explicit `layout[]` Scene Graph placements BEFORE background
 * natural scatter:
 *   1. Expands `hero_place`, `cluster`, `line_along`, and `ring_around` into concrete spots.
 *   2. Snaps coastal props (`zone: 'shore'`) to real shoreline shallows and land props to dry land.
 *   3. Keeps buildings clear of river channels, cave mouths/skylights, and stamped walkways.
 *   4. Resolves inter-prop overlaps via deterministic spiral separation.
 *   5. Auto-flattens steep architectural pads (`slope > 0.26`) by appending smooth `plateau`
 *      terrain stamps so castles, lighthouses, and village cottages never float or clip cliffs.
 */
import { mulberry32 } from '../lib/noise';
import {
  IslandField,
  SEA,
  STAMP_LOCAL_SCALE,
  TILE,
  type LayoutPlacement,
  type TileState,
} from './world';

export interface ModelFootprint {
  size: [number, number, number];
  kind?: string;
  solid: boolean;
  radius: number;
}

export interface ResolvedPlacement {
  model: string;
  x: number;
  z: number;
  yaw: number;
  scale: number;
  zone: 'land' | 'shore' | 'water' | 'peak';
  upright: boolean;
  footprintR: number;
  op: LayoutPlacement['op'];
  sourceIndex: number;
}

export interface RefereeIssue {
  model: string;
  action: 'snapped_land' | 'snapped_shore' | 'flattened_pad' | 'separated_overlap' | 'cleared_hazard' | 'dropped';
  detail: string;
}

export interface RefereeReport {
  totalRequested: number;
  placed: number;
  snappedToLand: number;
  snappedToShore: number;
  flattenedPads: number;
  separatedOverlaps: number;
  clearedHazards: number;
  dropped: number;
  issues: RefereeIssue[];
}

export interface RefereeResult {
  placements: ResolvedPlacement[];
  report: RefereeReport;
  terrainModified: boolean;
}

interface Candidate {
  model: string;
  x: number;
  z: number;
  yaw: number;
  scale: number;
  zone: 'land' | 'shore' | 'water' | 'peak';
  flattenRadius: number;
  allowOnPath: boolean;
  op: LayoutPlacement['op'];
  sourceIndex: number;
}

function expandLayout(tile: TileState, seed: number): Candidate[] {
  const layout = tile.spec.layout;
  if (!layout || !layout.length) return [];
  const rnd = mulberry32((seed ^ (tile.key * 2654435761)) >>> 0);
  const cx = tile.x * TILE;
  const cz = tile.z * TILE;
  const out: Candidate[] = [];

  for (let idx = 0; idx < layout.length; idx++) {
    const op = layout[idx];
    if (op.op === 'hero_place') {
      let wx = cx + op.at[0] * STAMP_LOCAL_SCALE;
      let wz = cz + op.at[1] * STAMP_LOCAL_SCALE;
      if (op.zone === 'water' && tile.feature?.type === 'lake' && /rainbow|prism_arch|虹/i.test(op.model)) {
        wx = tile.feature.x;
        wz = tile.feature.z;
      }
      out.push({
        model: op.model,
        x: wx,
        z: wz,
        yaw: typeof op.yaw === 'number' ? op.yaw : rnd() * Math.PI * 2,
        scale: op.scale ?? 1.0,
        zone: op.zone ?? 'land',
        flattenRadius: op.flattenRadius ?? (op.zone === 'water' || op.zone === 'shore' ? 0 : 4.5),
        allowOnPath: false,
        op: 'hero_place',
        sourceIndex: idx,
      });
    } else if (op.op === 'cluster') {
      const ax = cx + op.around[0] * STAMP_LOCAL_SCALE;
      const az = cz + op.around[1] * STAMP_LOCAL_SCALE;
      const count = Math.max(2, Math.min(12, Math.round(op.count)));
      const rad = Math.max(3, Math.min(15, op.radius * STAMP_LOCAL_SCALE));
      const baseAng = rnd() * Math.PI * 2;
      for (let i = 0; i < count; i++) {
        const ringAng = baseAng + (i / count) * Math.PI * 2 + (rnd() - 0.5) * 0.35;
        const dist = count <= 3 ? rad * (0.55 + rnd() * 0.35) : rad * (0.48 + (i % 2) * 0.34 + rnd() * 0.16);
        const px = ax + Math.cos(ringAng) * dist;
        const pz = az + Math.sin(ringAng) * dist;
        let yaw = rnd() * Math.PI * 2;
        if (op.facing === 'center') yaw = Math.atan2(ax - px, az - pz);
        else if (op.facing === 'outward') yaw = Math.atan2(px - ax, pz - az);
        out.push({
          model: op.model,
          x: px,
          z: pz,
          yaw,
          scale: 0.92 + rnd() * 0.16,
          zone: 'land',
          flattenRadius: op.flattenRadius ?? 3.4,
          allowOnPath: false,
          op: 'cluster',
          sourceIndex: idx,
        });
      }
    } else if (op.op === 'line_along') {
      const fx = cx + op.from[0] * STAMP_LOCAL_SCALE;
      const fz = cz + op.from[1] * STAMP_LOCAL_SCALE;
      const tx = cx + op.to[0] * STAMP_LOCAL_SCALE;
      const tz = cz + op.to[1] * STAMP_LOCAL_SCALE;
      const dx = tx - fx;
      const dz = tz - fz;
      const len = Math.hypot(dx, dz) || 1;
      const dirX = dx / len;
      const dirZ = dz / len;
      const perpX = -dirZ;
      const perpZ = dirX;
      const count = Math.max(2, Math.min(14, Math.round(op.count)));
      const off = op.offset ?? 0;
      const jitter = op.jitter ?? 0.3;
      const lineYaw = op.facing === 'perpendicular' ? Math.atan2(dirX, dirZ) : Math.atan2(perpX, perpZ);

      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0.5 : i / (count - 1);
        // Alternate sides cleanly when offset > 0 (e.g. lanterns flanking both sides of a path)
        const side = off > 0 ? (i % 2 === 0 ? 1 : -1) : 1;
        const px = fx + dx * t + perpX * (off * side) + (rnd() - 0.5) * jitter;
        const pz = fz + dz * t + perpZ * (off * side) + (rnd() - 0.5) * jitter;
        out.push({
          model: op.model,
          x: px,
          z: pz,
          yaw: lineYaw + (side < 0 && off > 0 ? Math.PI : 0),
          scale: 0.94 + rnd() * 0.12,
          zone: 'land',
          flattenRadius: 0,
          allowOnPath: off === 0, // e.g. torii gates straddling the path
          op: 'line_along',
          sourceIndex: idx,
        });
      }
    } else if (op.op === 'ring_around') {
      const rx = cx + op.center[0] * STAMP_LOCAL_SCALE;
      const rz = cz + op.center[1] * STAMP_LOCAL_SCALE;
      const rad = Math.max(3.5, Math.min(18.5, op.radius * STAMP_LOCAL_SCALE));
      const count = Math.max(3, Math.min(16, Math.round(op.count)));
      const startAng = rnd() * Math.PI * 2;
      for (let i = 0; i < count; i++) {
        const a = startAng + (i / count) * Math.PI * 2;
        const px = rx + Math.cos(a) * rad;
        const pz = rz + Math.sin(a) * rad;
        const yaw = op.facing === 'outward' ? Math.atan2(px - rx, pz - rz) : Math.atan2(rx - px, rz - pz);
        out.push({
          model: op.model,
          x: px,
          z: pz,
          yaw,
          scale: 0.9 + rnd() * 0.2,
          zone: 'land',
          flattenRadius: 0,
          allowOnPath: false,
          op: 'ring_around',
          sourceIndex: idx,
        });
      }
    }
  }
  return out;
}

function overlapsExisting(x: number, z: number, radius: number, resolved: ResolvedPlacement[]): boolean {
  for (let i = 0; i < resolved.length; i++) {
    const p = resolved[i];
    const pad = radius >= 1.5 || p.footprintR >= 1.5 ? 1.45 : 0.9;
    const minD = Math.max(1.5, radius + p.footprintR + pad);
    const dx = x - p.x;
    const dz = z - p.z;
    if (dx * dx + dz * dz < minD * minD) return true;
  }
  return false;
}

function hasHazard(
  field: IslandField,
  x: number,
  z: number,
  radius: number,
  zone: Candidate['zone'],
  allowOnPath: boolean,
): boolean {
  if (zone === 'water') return false;
  const caves = field.getCaves();
  if (caves && caves.isNearEntrance(x, z, Math.max(2.6, radius + 1.8))) return true;
  if (zone !== 'shore') {
    const hydro = field.getHydrology();
    if (hydro) {
      const hs = hydro.sample(x, z);
      if (hs.inWater > 0.14 || (radius >= 1.2 && hs.bankWet > 0.42)) return true;
    }
    if (!allowOnPath && radius >= 1.0 && field.isOnPath(x, z, radius * 0.4 + 0.35)) {
      return true;
    }
  }
  return false;
}

/**
 * Validates and resolves all explicit Scene Graph `layout[]` placements on a tile,
 * automatically snapping zones, clearing hazards, separating overlaps, and flattening steep pads.
 */
export function resolveTileLayout(
  field: IslandField,
  tile: TileState,
  lookupModel: (id: string) => ModelFootprint | null,
  seed: number,
): RefereeResult {
  const candidates = expandLayout(tile, seed);
  const report: RefereeReport = {
    totalRequested: candidates.length,
    placed: 0,
    snappedToLand: 0,
    snappedToShore: 0,
    flattenedPads: 0,
    separatedOverlaps: 0,
    clearedHazards: 0,
    dropped: 0,
    issues: [],
  };
  const resolved: ResolvedPlacement[] = [];
  let terrainModified = false;

  if (!candidates.length) {
    return { placements: resolved, report, terrainModified };
  }

  const cx = tile.x * TILE;
  const cz = tile.z * TILE;
  const maxOffset = TILE * 0.48;
  const inTile = (x: number, z: number) => Math.abs(x - cx) <= maxOffset && Math.abs(z - cz) <= maxOffset;

  for (const c of candidates) {
    const info = lookupModel(c.model);
    if (!info) {
      report.dropped++;
      report.issues.push({ model: c.model, action: 'dropped', detail: '模型未注册' });
      continue;
    }
    const radius = Math.max(0.55, info.radius * c.scale);
    let x = c.x;
    let z = c.z;
    let valid = false;

    if (c.zone === 'water') {
      valid = true;
    } else if (c.zone === 'shore') {
      const h0 = field.height(x, z);
      if (h0 >= -1.5 && h0 <= 0.38 && !overlapsExisting(x, z, radius, resolved)) {
        valid = true;
      } else {
        // Spiral outward/around tile to find genuine shoreline water/shallows
        let bestX = x, bestZ = z, bestScore = Infinity;
        for (let ring = 1; ring <= 8; ring++) {
          const r = ring * 2.4;
          for (let k = 0; k < 12; k++) {
            const a = (k / 12) * Math.PI * 2;
            const tx = x + Math.cos(a) * r;
            const tz = z + Math.sin(a) * r;
            if (!inTile(tx, tz)) continue;
            const h = field.height(tx, tz);
            if (h >= -1.6 && h <= 0.35 && !overlapsExisting(tx, tz, radius, resolved)) {
              const score = Math.abs(h + 0.35) + r * 0.08;
              if (score < bestScore) {
                bestScore = score;
                bestX = tx;
                bestZ = tz;
                valid = true;
              }
            }
          }
          if (valid) break;
        }
        if (valid) {
          x = bestX;
          z = bestZ;
          report.snappedToShore++;
          report.issues.push({ model: c.model, action: 'snapped_shore', detail: '已自动贴合海岸水线' });
        }
      }
    } else {
      // 'land' or 'peak'
      let h = field.height(x, z);
      if (c.zone === 'peak') {
        let bestH = h;
        let bx = x, bz = z;
        for (let ring = 1; ring <= 3; ring++) {
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            const tx = x + Math.cos(a) * ring * 2.2;
            const tz = z + Math.sin(a) * ring * 2.2;
            if (!inTile(tx, tz)) continue;
            const th = field.height(tx, tz);
            if (th > bestH && !hasHazard(field, tx, tz, radius, c.zone, c.allowOnPath)) {
              bestH = th;
              bx = tx;
              bz = tz;
            }
          }
        }
        x = bx;
        z = bz;
        h = bestH;
      }

      const needsLandSnap = h < SEA + 0.65;
      const needsHazardFix = hasHazard(field, x, z, radius, c.zone, c.allowOnPath);
      const needsOverlapFix = overlapsExisting(x, z, radius, resolved);

      if (!needsLandSnap && !needsHazardFix && !needsOverlapFix) {
        valid = true;
      } else {
        // Deterministic spiral search around target (also pulled slightly toward tile center if underwater)
        const baseX = needsLandSnap ? x * 0.6 + cx * 0.4 : x;
        const baseZ = needsLandSnap ? z * 0.6 + cz * 0.4 : z;
        for (let ring = 0; ring <= 9 && !valid; ring++) {
          const r = ring * 2.1;
          const samples = ring === 0 ? 1 : 12;
          for (let k = 0; k < samples; k++) {
            const a = (k / samples) * Math.PI * 2;
            const tx = baseX + Math.cos(a) * r;
            const tz = baseZ + Math.sin(a) * r;
            if (!inTile(tx, tz)) continue;
            const th = field.height(tx, tz);
            if (th < SEA + 0.65) continue;
            if (hasHazard(field, tx, tz, radius, c.zone, c.allowOnPath)) continue;
            if (overlapsExisting(tx, tz, radius, resolved)) continue;
            x = tx;
            z = tz;
            valid = true;
            if (needsLandSnap) {
              report.snappedToLand++;
              report.issues.push({ model: c.model, action: 'snapped_land', detail: '避开水域，吸附至稳固陆地' });
            } else if (needsHazardFix) {
              report.clearedHazards++;
              report.issues.push({ model: c.model, action: 'cleared_hazard', detail: '避开道路/河道/洞口阻塞' });
            } else if (needsOverlapFix) {
              report.separatedOverlaps++;
              report.issues.push({ model: c.model, action: 'separated_overlap', detail: '分离重叠建筑间距' });
            }
            break;
          }
        }
      }
    }

    if (!valid) {
      report.dropped++;
      report.issues.push({ model: c.model, action: 'dropped', detail: '周围无满足地形条件的落位点' });
      continue;
    }

    // Auto-flatten steep ground beneath architectural landmarks & village buildings so nothing floats or clips!
    const wantFlatten =
      (c.zone === 'land' || c.zone === 'peak') &&
      (c.flattenRadius > 0 || (info.solid && Math.max(info.size[0], info.size[2]) >= 2.6));
    if (wantFlatten) {
      const slope = field.slope(x, z);
      if (slope > 0.25) {
        const padR = Math.max(3.2, Math.min(8.5, c.flattenRadius || Math.max(info.size[0], info.size[2]) * 0.72 + 1.4));
        const padH = Math.max(1.4, Math.min(15.5, field.height(x, z)));
        field.appendTileStamp(tile.x, tile.z, {
          type: 'plateau',
          x: (x - cx) / STAMP_LOCAL_SCALE,
          z: (z - cz) / STAMP_LOCAL_SCALE,
          radius: padR,
          height: padH,
          blend: 3.4,
        });
        terrainModified = true;
        report.flattenedPads++;
        report.issues.push({ model: c.model, action: 'flattened_pad', detail: `陡坡(${slope.toFixed(2)})已自动整平建筑地基` });
      }
    }

    const upright =
      c.zone === 'water' ||
      c.zone === 'shore' ||
      c.flattenRadius > 0 ||
      info.kind === 'landmark' ||
      c.model.startsWith('ai_');

    resolved.push({
      model: c.model,
      x,
      z,
      yaw: c.yaw,
      scale: c.scale,
      zone: c.zone,
      upright,
      footprintR: radius,
      op: c.op,
      sourceIndex: c.sourceIndex,
    });
    report.placed++;
  }

  return { placements: resolved, report, terrainModified };
}
