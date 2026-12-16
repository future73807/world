import * as THREE from 'three';
import { mulberry32, smoothstep, clamp, lerp } from '../lib/noise';
import { SEA, TILE, type TileState } from './world';

/**
 * Stylized Hydrology System — Highland Springs, Meandering Rivers & Multi-Layered Waterfalls.
 *
 * Pure deterministic planning & riverbed carving live in `HydrologyField` (usable by
 * `IslandField.height()`, `groundColor()`, `mapColor()`, and unit tests without Three.js).
 * Visual flowing river ribbons, terrain-conforming waterfalls, bank-tucked plunge pools,
 * grounded smooth-sculpted boulders, and soft billboard mist puffs live in `HydrologyWorld`.
 */

export interface RiverNode {
  x: number;
  z: number;
  rawY: number;
  waterY: number;
  bedY: number;
  width: number;
  distAlong: number;
  steep: number;
}

export interface WaterfallSpec {
  id: number;
  topX: number;
  topY: number;
  topZ: number;
  botX: number;
  botY: number;
  botZ: number;
  dirX: number;
  dirZ: number;
  width: number;
  drop: number;
  poolRadius: number;
}

export interface RiverSpec {
  id: number;
  nodes: RiverNode[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  waterfalls: WaterfallSpec[];
}

export interface RiverSample {
  inWater: number;
  bankWet: number;
  waterY: number;
  dist: number;
}

export class HydrologyField {
  readonly rivers: RiverSpec[] = [];
  readonly waterfalls: WaterfallSpec[] = [];
  private minX = Infinity;
  private maxX = -Infinity;
  private minZ = Infinity;
  private maxZ = -Infinity;

  clear(): void {
    this.rivers.length = 0;
    this.waterfalls.length = 0;
    this.minX = Infinity;
    this.maxX = -Infinity;
    this.minZ = Infinity;
    this.maxZ = -Infinity;
  }

  plan(
    tiles: TileState[],
    rawHeight: (x: number, z: number) => number,
    seed: number,
  ): void {
    this.clear();
    if (!tiles.length) return;

    const rng = mulberry32((seed ^ 0x31a7c5e9) >>> 0);

    interface SpringCand {
      x: number;
      z: number;
      h: number;
      score: number;
    }
    const cands: SpringCand[] = [];
    for (const t of tiles) {
      if (t.biome === 'volcanic' || t.biome === 'desert' || t.biome === 'ocean' || t.biome === 'beach') {
        continue;
      }
      const cx = t.x * TILE;
      const cz = t.z * TILE;
      for (let gx = -1; gx <= 1; gx++) {
        for (let gz = -1; gz <= 1; gz++) {
          const sx = cx + gx * 11 + (rng() - 0.5) * 4;
          const sz = cz + gz * 11 + (rng() - 0.5) * 4;
          const h = rawHeight(sx, sz);
          if (h < 4.8 || h > 19.5) continue;
          const d = 1.6;
          const hx = (rawHeight(sx + d, sz) - rawHeight(sx - d, sz)) / (2 * d);
          const hz = (rawHeight(sx, sz + d) - rawHeight(sx, sz - d)) / (2 * d);
          const slope = Math.hypot(hx, hz);
          if (slope > 0.72) continue;
          const centerDist = Math.hypot(sx, sz - 12);
          const biomeBonus =
            t.biome === 'highland' || t.biome === 'snow' ? 2.4
              : t.biome === 'forest' || t.biome === 'meadow' ? 1.8
                : 1.0;
          const score = h * 0.75 + biomeBonus - centerDist * 0.035 + rng() * 1.2;
          cands.push({ x: sx, z: sz, h, score });
        }
      }
    }
    cands.sort((a, b) => b.score - a.score);

    const chosenSprings: SpringCand[] = [];
    const maxRivers = Math.min(3, Math.max(2, Math.floor(tiles.length / 7)));
    for (const c of cands) {
      if (chosenSprings.length >= maxRivers) break;
      let tooClose = false;
      for (const prev of chosenSprings) {
        if (Math.hypot(c.x - prev.x, c.z - prev.z) < 30) {
          tooClose = true;
          break;
        }
      }
      if (Math.hypot(c.x - 0, c.z - 12) < 9) continue;
      if (tooClose) continue;
      chosenSprings.push(c);
    }

    let fallId = 0;
    for (let rIdx = 0; rIdx < chosenSprings.length; rIdx++) {
      const sp = chosenSprings[rIdx];
      const trace = this.traceRiver(sp.x, sp.z, rawHeight, rng);
      if (trace.length < 7) continue;

      const smoothed = this.smoothPolyline(trace, rawHeight);
      const nodes: RiverNode[] = [];
      let distAcc = 0;
      let prevWaterY = smoothed[0].rawY - 0.14;

      for (let i = 0; i < smoothed.length; i++) {
        const p = smoothed[i];
        if (i > 0) {
          distAcc += Math.hypot(p.x - smoothed[i - 1].x, p.z - smoothed[i - 1].z);
        }
        const tFrac = i / Math.max(1, smoothed.length - 1);
        const width = lerp(1.55, 3.35, Math.pow(tFrac, 0.85));
        const targetWater = Math.max(SEA + 0.03, p.rawY - 0.16);
        const waterY = i === 0 ? targetWater : Math.min(prevWaterY - 0.015, targetWater);
        const finalWaterY = Math.max(SEA + 0.02, waterY);
        const dropPrev = i > 0 ? Math.max(0, prevWaterY - finalWaterY) : 0;
        const stepLen = i > 0 ? Math.max(0.5, Math.hypot(p.x - smoothed[i - 1].x, p.z - smoothed[i - 1].z)) : 1.8;
        const steep = clamp(dropPrev / (stepLen * 0.55), 0, 1);
        prevWaterY = finalWaterY;
        nodes.push({
          x: p.x,
          z: p.z,
          rawY: p.rawY,
          waterY: finalWaterY,
          bedY: finalWaterY - lerp(0.45, 0.72, tFrac),
          width,
          distAlong: distAcc,
          steep,
        });
      }

      const riverFalls: WaterfallSpec[] = [];
      let lastFallNode = -6;
      for (let i = 1; i < nodes.length - 2; i++) {
        if (i - lastFallNode < 6) continue;
        const j = Math.min(nodes.length - 1, i + 2);
        const top = nodes[i];
        const bot = nodes[j];
        const drop = top.waterY - bot.waterY;
        const horiz = Math.hypot(bot.x - top.x, bot.z - top.z);
        if (drop >= 1.75 && horiz <= 5.8 && bot.waterY > SEA + 0.15) {
          const invH = 1 / Math.max(0.001, horiz);
          const wf: WaterfallSpec = {
            id: fallId++,
            topX: top.x,
            topY: top.waterY,
            topZ: top.z,
            botX: bot.x,
            botY: bot.waterY,
            botZ: bot.z,
            dirX: (bot.x - top.x) * invH,
            dirZ: (bot.z - top.z) * invH,
            width: clamp(top.width * 1.12, 1.9, 3.4),
            drop,
            poolRadius: clamp(2.1 + drop * 0.24, 2.3, 3.4),
          };
          riverFalls.push(wf);
          this.waterfalls.push(wf);
          lastFallNode = j;
        }
      }

      let rMinX = Infinity, rMaxX = -Infinity, rMinZ = Infinity, rMaxZ = -Infinity;
      for (const n of nodes) {
        const pad = n.width * 0.5 + 4.2;
        if (n.x - pad < rMinX) rMinX = n.x - pad;
        if (n.x + pad > rMaxX) rMaxX = n.x + pad;
        if (n.z - pad < rMinZ) rMinZ = n.z - pad;
        if (n.z + pad > rMaxZ) rMaxZ = n.z + pad;
      }
      for (const wf of riverFalls) {
        const pad = wf.poolRadius + 3.8;
        rMinX = Math.min(rMinX, wf.botX - pad);
        rMaxX = Math.max(rMaxX, wf.botX + pad);
        rMinZ = Math.min(rMinZ, wf.botZ - pad);
        rMaxZ = Math.max(rMaxZ, wf.botZ + pad);
      }

      this.rivers.push({
        id: rIdx,
        nodes,
        minX: rMinX,
        maxX: rMaxX,
        minZ: rMinZ,
        maxZ: rMaxZ,
        waterfalls: riverFalls,
      });

      this.minX = Math.min(this.minX, rMinX);
      this.maxX = Math.max(this.maxX, rMaxX);
      this.minZ = Math.min(this.minZ, rMinZ);
      this.maxZ = Math.max(this.maxZ, rMaxZ);
    }

    if (this.waterfalls.length === 0 && this.rivers.length > 0) {
      let bestDrop = 0;
      let bestRiver: RiverSpec | null = null;
      let bestI = 1;
      for (const r of this.rivers) {
        for (let i = 1; i < r.nodes.length - 3; i++) {
          const drop = r.nodes[i].waterY - r.nodes[i + 2].waterY;
          if (drop > bestDrop && r.nodes[i + 2].waterY > SEA + 0.15) {
            bestDrop = drop;
            bestRiver = r;
            bestI = i;
          }
        }
      }
      if (bestRiver && bestDrop > 0.85) {
        const top = bestRiver.nodes[bestI];
        const bot = bestRiver.nodes[bestI + 2];
        const horiz = Math.max(0.5, Math.hypot(bot.x - top.x, bot.z - top.z));
        const stepDrop = Math.max(2.1, bestDrop);
        const wf: WaterfallSpec = {
          id: fallId++,
          topX: top.x,
          topY: top.waterY + (stepDrop - bestDrop) * 0.45,
          topZ: top.z,
          botX: bot.x,
          botY: Math.max(SEA + 0.15, bot.waterY - (stepDrop - bestDrop) * 0.35),
          botZ: bot.z,
          dirX: (bot.x - top.x) / horiz,
          dirZ: (bot.z - top.z) / horiz,
          width: clamp(top.width * 1.12, 2.0, 3.2),
          drop: stepDrop,
          poolRadius: 2.6,
        };
        bestRiver.waterfalls.push(wf);
        this.waterfalls.push(wf);
      }
    }
  }

  /**
   * Appends a prompt-stamped river + waterfall onto a newly created island without
   * disturbing existing starter rivers. Returns true when a new river was added.
   */
  addRiverStamp(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    width: number,
    cliffDrop: number,
    rawHeight: (x: number, z: number) => number,
  ): boolean {
    for (const rv of this.rivers) {
      const sp = rv.nodes[0];
      if (sp && Math.hypot(sp.x - fromX, sp.z - fromZ) < 7.5) return false;
    }
    const dx = toX - fromX;
    const dz = toZ - fromZ;
    const totalDist = Math.hypot(dx, dz);
    if (totalDist < 6) return false;
    const dirX = dx / totalDist;
    const dirZ = dz / totalDist;
    const perpX = -dirZ;
    const perpZ = dirX;

    const steps = Math.max(12, Math.min(22, Math.round(totalDist / 1.7)));
    const rawPts: { x: number; z: number; rawY: number }[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sway = Math.sin(t * Math.PI * 1.7) * Math.min(2.4, totalDist * 0.11);
      const px = fromX + dx * t + perpX * sway;
      const pz = fromZ + dz * t + perpZ * sway;
      rawPts.push({ x: px, z: pz, rawY: rawHeight(px, pz) });
    }

    const startY = Math.max(SEA + 3.4, rawPts[0].rawY - 0.15);
    const fallIdx = Math.max(2, Math.min(steps - 4, Math.floor(steps * 0.42)));
    const actualDrop = clamp(cliffDrop, 2.2, Math.max(2.4, startY - (SEA + 0.55)));
    const preFallY = Math.max(SEA + actualDrop + 0.45, startY - 0.85);
    const postFallY = Math.max(SEA + 0.25, preFallY - actualDrop);

    const nodes: RiverNode[] = [];
    let distAcc = 0;
    let prevWaterY = startY;
    const baseW = clamp(width, 1.6, 4.2);

    for (let i = 0; i <= steps; i++) {
      const p = rawPts[i];
      if (i > 0) distAcc += Math.hypot(p.x - rawPts[i - 1].x, p.z - rawPts[i - 1].z);
      const t = i / steps;
      const w = lerp(baseW * 0.78, baseW * 1.25, t);
      let targetY: number;
      if (i <= fallIdx) {
        targetY = lerp(startY, preFallY, i / Math.max(1, fallIdx));
      } else if (i === fallIdx + 1) {
        targetY = lerp(preFallY, postFallY, 0.52);
      } else {
        const afterT = (i - (fallIdx + 1)) / Math.max(1, steps - (fallIdx + 1));
        targetY = lerp(postFallY, Math.max(SEA + 0.04, Math.min(postFallY - 0.2, p.rawY - 0.14)), afterT);
      }
      const waterY = i === 0 ? targetY : Math.max(SEA + 0.03, Math.min(prevWaterY - 0.02, targetY));
      const dropPrev = i > 0 ? Math.max(0, prevWaterY - waterY) : 0;
      const stepLen = i > 0 ? Math.max(0.5, Math.hypot(p.x - rawPts[i - 1].x, p.z - rawPts[i - 1].z)) : 1.7;
      const steep = clamp(dropPrev / (stepLen * 0.55), 0, 1);
      prevWaterY = waterY;
      nodes.push({
        x: p.x,
        z: p.z,
        rawY: p.rawY,
        waterY,
        bedY: waterY - lerp(0.45, 0.7, t),
        width: w,
        distAlong: distAcc,
        steep,
      });
    }

    const top = nodes[fallIdx];
    const bot = nodes[Math.min(nodes.length - 1, fallIdx + 2)];
    const horiz = Math.max(0.5, Math.hypot(bot.x - top.x, bot.z - top.z));
    const wf: WaterfallSpec = {
      id: this.waterfalls.length,
      topX: top.x,
      topY: top.waterY,
      topZ: top.z,
      botX: bot.x,
      botY: bot.waterY,
      botZ: bot.z,
      dirX: (bot.x - top.x) / horiz,
      dirZ: (bot.z - top.z) / horiz,
      width: clamp(top.width * 1.12, 2.0, 3.6),
      drop: Math.max(2.0, top.waterY - bot.waterY),
      poolRadius: clamp(2.2 + actualDrop * 0.24, 2.4, 3.6),
    };
    this.waterfalls.push(wf);

    let rMinX = Infinity, rMaxX = -Infinity, rMinZ = Infinity, rMaxZ = -Infinity;
    for (const n of nodes) {
      const pad = n.width * 0.5 + 4.4;
      rMinX = Math.min(rMinX, n.x - pad);
      rMaxX = Math.max(rMaxX, n.x + pad);
      rMinZ = Math.min(rMinZ, n.z - pad);
      rMaxZ = Math.max(rMaxZ, n.z + pad);
    }
    const poolPad = wf.poolRadius + 4.0;
    rMinX = Math.min(rMinX, wf.botX - poolPad);
    rMaxX = Math.max(rMaxX, wf.botX + poolPad);
    rMinZ = Math.min(rMinZ, wf.botZ - poolPad);
    rMaxZ = Math.max(rMaxZ, wf.botZ + poolPad);

    this.rivers.push({
      id: this.rivers.length,
      nodes,
      minX: rMinX,
      maxX: rMaxX,
      minZ: rMinZ,
      maxZ: rMaxZ,
      waterfalls: [wf],
    });
    this.minX = Math.min(this.minX, rMinX);
    this.maxX = Math.max(this.maxX, rMaxX);
    this.minZ = Math.min(this.minZ, rMinZ);
    this.maxZ = Math.max(this.maxZ, rMaxZ);
    return true;
  }

  private traceRiver(
    startX: number,
    startZ: number,
    rawHeight: (x: number, z: number) => number,
    rng: () => number,
  ): { x: number; z: number; rawY: number }[] {
    const pts: { x: number; z: number; rawY: number }[] = [];
    let x = startX;
    let z = startZ;
    let y = rawHeight(x, z);
    pts.push({ x, z, rawY: y });

    const step = 1.9;
    let prevDx = 0;
    let prevDz = 0;
    let stallCount = 0;

    for (let s = 0; s < 62; s++) {
      let bestX = x;
      let bestZ = z;
      let bestScore = Infinity;
      let bestY = y;

      const baseAng = prevDx !== 0 || prevDz !== 0 ? Math.atan2(prevDz, prevDx) : rng() * Math.PI * 2;
      const dirs = 12;
      for (let k = 0; k < dirs; k++) {
        const ang = (k / dirs) * Math.PI * 2;
        const dx = Math.cos(ang);
        const dz = Math.sin(ang);
        if (s > 0 && dx * prevDx + dz * prevDz < -0.25) continue;
        const nx = x + dx * step;
        const nz = z + dz * step;
        const ny = rawHeight(nx, nz);
        const align = s > 0 ? Math.cos(ang - baseAng) : 0;
        const meander = Math.sin(s * 0.38 + startX * 0.1) * 0.16;
        const score = ny - align * 0.22 + (rng() - 0.5) * 0.14 + meander * Math.sin(ang - baseAng);
        if (score < bestScore) {
          bestScore = score;
          bestX = nx;
          bestZ = nz;
          bestY = ny;
        }
      }

      if (bestY >= y - 0.03) {
        stallCount++;
        if (stallCount > 4) break;
      } else {
        stallCount = 0;
      }

      const ndx = bestX - x;
      const ndz = bestZ - z;
      const nlen = Math.hypot(ndx, ndz);
      if (nlen < 0.1) break;
      prevDx = ndx / nlen;
      prevDz = ndz / nlen;
      x = bestX;
      z = bestZ;
      y = bestY;
      pts.push({ x, z, rawY: y });

      if (y <= SEA + 0.08) {
        const ex = x + prevDx * 2.2;
        const ez = z + prevDz * 2.2;
        pts.push({ x: ex, z: ez, rawY: Math.min(SEA - 0.2, rawHeight(ex, ez)) });
        break;
      }
    }
    return pts;
  }

  private smoothPolyline(
    pts: { x: number; z: number; rawY: number }[],
    rawHeight: (x: number, z: number) => number,
  ): { x: number; z: number; rawY: number }[] {
    if (pts.length <= 3) return pts;
    const out: { x: number; z: number; rawY: number }[] = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const ax = pts[i - 1].x * 0.25 + pts[i].x * 0.5 + pts[i + 1].x * 0.25;
      const az = pts[i - 1].z * 0.25 + pts[i].z * 0.5 + pts[i + 1].z * 0.25;
      out.push({ x: ax, z: az, rawY: rawHeight(ax, az) });
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  /** Fast U-shaped riverbed + level terraced plunge-pool basin carving. */
  carve(x: number, z: number, rawH: number): number {
    if (this.rivers.length === 0) return rawH;
    if (x < this.minX || x > this.maxX || z < this.minZ || z > this.maxZ) return rawH;

    let h = rawH;
    for (let r = 0; r < this.rivers.length; r++) {
      const rv = this.rivers[r];
      if (x < rv.minX || x > rv.maxX || z < rv.minZ || z > rv.maxZ) continue;

      const nodes = rv.nodes;
      let bestD2 = Infinity;
      let bestBedY = h;
      let bestHalfW = 1.2;

      for (let i = 0; i < nodes.length - 1; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        const vx = b.x - a.x;
        const vz = b.z - a.z;
        const segLen2 = vx * vx + vz * vz;
        const t = segLen2 > 1e-6 ? clamp(((x - a.x) * vx + (z - a.z) * vz) / segLen2, 0, 1) : 0;
        const px = a.x + vx * t;
        const pz = a.z + vz * t;
        const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestBedY = a.bedY + (b.bedY - a.bedY) * t;
          bestHalfW = (a.width + (b.width - a.width) * t) * 0.5;
        }
      }

      const bankSpan = bestHalfW + 2.4;
      if (bestD2 < bankSpan * bankSpan) {
        const d = Math.sqrt(bestD2);
        const k = 1 - smoothstep(bestHalfW * 0.45, bankSpan, d);
        const carved = lerp(h, Math.min(h, bestBedY), k);
        if (carved < h) h = carved;
      }

      // Carve a true level terraced plunge-pool bowl + gentle raised outer lip so pool water never pokes out of slopes
      for (let w = 0; w < rv.waterfalls.length; w++) {
        const wf = rv.waterfalls[w];
        const d = Math.hypot(x - wf.botX, z - wf.botZ);
        const outerRim = wf.poolRadius + 2.8;
        if (d < outerRim) {
          if (d < wf.poolRadius * 0.92) {
            const bowl = 1 - smoothstep(wf.poolRadius * 0.35, wf.poolRadius * 0.92, d);
            const targetY = lerp(wf.botY + 0.14, wf.botY - 0.85, bowl);
            h = lerp(h, targetY, smoothstep(outerRim, wf.poolRadius * 0.55, d));
          } else {
            // Soft outer lip ring cradles the pool on slopes EXCEPT along the downstream river exit channel
            const invD = 1 / Math.max(0.001, d);
            const dotOut = ((x - wf.botX) * wf.dirX + (z - wf.botZ) * wf.dirZ) * invD;
            const exitOpen = 1 - smoothstep(0.28, 0.72, dotOut);
            const lip =
              smoothstep(outerRim, wf.poolRadius * 1.1, d) *
              smoothstep(wf.poolRadius * 0.85, wf.poolRadius * 1.05, d) *
              exitOpen;
            h = lerp(h, Math.max(h, wf.botY + 0.24), lip * 0.75);
          }
        }
      }
    }
    return h;
  }

  sample(x: number, z: number): RiverSample {
    const empty: RiverSample = { inWater: 0, bankWet: 0, waterY: -99, dist: Infinity };
    if (this.rivers.length === 0) return empty;
    if (x < this.minX || x > this.maxX || z < this.minZ || z > this.maxZ) return empty;

    let inWater = 0;
    let bankWet = 0;
    let waterY = -99;
    let minDist = Infinity;

    for (let r = 0; r < this.rivers.length; r++) {
      const rv = this.rivers[r];
      if (x < rv.minX || x > rv.maxX || z < rv.minZ || z > rv.maxZ) continue;
      const nodes = rv.nodes;
      for (let i = 0; i < nodes.length - 1; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        const vx = b.x - a.x;
        const vz = b.z - a.z;
        const segLen2 = vx * vx + vz * vz;
        const t = segLen2 > 1e-6 ? clamp(((x - a.x) * vx + (z - a.z) * vz) / segLen2, 0, 1) : 0;
        const d = Math.hypot(x - (a.x + vx * t), z - (a.z + vz * t));
        if (d < minDist) {
          minDist = d;
          const halfW = (a.width + (b.width - a.width) * t) * 0.5;
          const wy = a.waterY + (b.waterY - a.waterY) * t;
          const iw = 1 - smoothstep(halfW * 0.72, halfW * 1.12, d);
          const bw = 1 - smoothstep(halfW * 0.85, halfW + 2.6, d);
          if (iw > inWater) {
            inWater = iw;
            waterY = wy;
          }
          if (bw > bankWet) bankWet = bw;
        }
      }
      for (let w = 0; w < rv.waterfalls.length; w++) {
        const wf = rv.waterfalls[w];
        const d = Math.hypot(x - wf.botX, z - wf.botZ);
        if (d < wf.poolRadius + 2.6) {
          const iw = 1 - smoothstep(wf.poolRadius * 0.72, wf.poolRadius * 1.05, d);
          const bw = 1 - smoothstep(wf.poolRadius * 0.85, wf.poolRadius + 2.6, d);
          if (iw > inWater) {
            inWater = iw;
            waterY = wf.botY;
          }
          if (bw > bankWet) bankWet = bw;
          if (d < minDist) minDist = d;
        }
      }
    }

    return { inWater, bankWet, waterY, dist: minDist };
  }
}

/* -------------------------------------------------------------------------- */
/*  Stylized 3D Hydrology Renderer (Watertight, Grounded, Soft Painterly Mist) */
/* -------------------------------------------------------------------------- */

const RIVER_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vSteep;
  varying vec3 vWorld;
  attribute float aSteep;
  void main() {
    vUv = uv;
    vSteep = aSteep;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const RIVER_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uFlowBoost;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uNight;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  varying vec2 vUv;
  varying float vSteep;
  varying vec3 vWorld;

  float h21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float n2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
      mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    float speed = 0.85 * (1.0 + uFlowBoost * 0.45);
    float edge = min(vUv.x, 1.0 - vUv.x);

    vec2 flow1 = vec2(vUv.x * 2.8, vUv.y * 0.42 - uTime * speed);
    vec2 flow2 = vec2(vUv.x * 5.2 + 1.7, vUv.y * 0.78 - uTime * speed * 1.45);
    float warp = (n2(flow1 * 1.4) - 0.5) * 0.35;
    float s1 = n2(flow1 + vec2(warp, 0.0));
    float s2 = n2(flow2 - vec2(warp * 0.6, 0.0));
    float streak = smoothstep(0.54, 0.76, s1 * 0.6 + s2 * 0.4);

    vec3 shallowCol = mix(vec3(0.42, 0.88, 0.86), vec3(0.14, 0.34, 0.44), uNight);
    vec3 centerCol  = mix(vec3(0.14, 0.66, 0.76), vec3(0.06, 0.22, 0.34), uNight);
    vec3 col = mix(shallowCol, centerCol, smoothstep(0.08, 0.38, edge));

    float bankFoam = (1.0 - smoothstep(0.04, 0.20, edge)) * smoothstep(0.32, 0.68, s2);
    float rapidFoam = streak * (0.28 + vSteep * 0.72);
    float foam = clamp(bankFoam * 0.85 + rapidFoam * 0.72, 0.0, 1.0);
    vec3 foamCol = mix(vec3(0.95, 0.99, 1.0), vec3(0.52, 0.68, 0.80), uNight);
    col = mix(col, foamCol, foam * 0.82);

    vec3 V = normalize(cameraPosition - vWorld);
    vec3 N = normalize(vec3((s1 - 0.5) * 0.28, 1.0, (s2 - 0.5) * 0.28));
    vec3 H = normalize(normalize(uSunDir) + V);
    float spec = pow(max(dot(N, H), 0.0), 42.0) * (1.0 - uNight * 0.65);
    col += uSunColor * spec * 0.55;

    float alpha = smoothstep(0.0, 0.16, edge) * (0.76 + foam * 0.22);
    float camDist = length(cameraPosition - vWorld);
    col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, camDist));
    gl_FragColor = vec4(col, alpha);
  }
`;

const WATERFALL_VERT = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vec3 p = position;
    float belly = sin(uv.y * 3.14159);
    p.z += sin(uv.x * 8.5 + uv.y * 6.0 - uTime * 5.2) * 0.055 * belly;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATERFALL_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uFlowBoost;
  uniform float uLayerAlpha;
  uniform vec3 uSunColor;
  uniform float uNight;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  varying vec2 vUv;
  varying vec3 vWorld;

  float h21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
    return fract(p.x * p.y);
  }
  float n2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
      mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    float speed = 1.95 * (1.0 + uFlowBoost * 0.45);
    float distort = (n2(vec2(vUv.x * 3.5, vUv.y * 2.2 - uTime * 1.1)) - 0.5) * 0.14;
    float s1 = n2(vec2((vUv.x + distort) * 7.5, vUv.y * 2.4 - uTime * speed));
    float s2 = n2(vec2((vUv.x - distort * 0.6) * 13.0, vUv.y * 4.5 - uTime * speed * 1.55));

    float edge = min(vUv.x, 1.0 - vUv.x);
    float edgeNoise = n2(vec2(vUv.x * 6.0, vUv.y * 3.0 - uTime * 1.6));
    float edgeMask = smoothstep(0.04, 0.21, edge + (edgeNoise - 0.5) * 0.14);
    if (edgeMask < 0.04) discard;

    float lipFoam = 1.0 - smoothstep(0.03, 0.18, vUv.y);
    float baseFoam = smoothstep(0.76, 0.96, vUv.y);
    float streaks = smoothstep(0.54, 0.72, s1 * 0.58 + s2 * 0.42);
    float foam = clamp(lipFoam * 0.92 + baseFoam * 0.95 + streaks * 0.78, 0.0, 1.0);

    vec3 bodyCol = mix(vec3(0.24, 0.78, 0.88), vec3(0.10, 0.30, 0.44), uNight);
    vec3 foamCol = mix(vec3(0.96, 0.99, 1.0), vec3(0.58, 0.74, 0.86), uNight);
    vec3 col = mix(bodyCol, foamCol, foam) + uSunColor * streaks * (1.0 - uNight * 0.7) * 0.16;

    float alpha = edgeMask * (0.72 + foam * 0.26) * uLayerAlpha;
    float camDist = length(cameraPosition - vWorld);
    col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, camDist));
    gl_FragColor = vec4(col, alpha);
  }
`;

const POOL_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float ring1 = sin(r * 16.0 - uTime * 4.4) * 0.5 + 0.5;
    float ring2 = sin(r * 9.0 - uTime * 2.7 + 1.4) * 0.5 + 0.5;
    float centerFoam = 1.0 - smoothstep(0.10, 0.48, r);
    float waveFoam = smoothstep(0.66, 0.90, ring1 * 0.65 + ring2 * 0.35) * (1.0 - smoothstep(0.50, 0.90, r));
    float foam = clamp(centerFoam * 0.85 + waveFoam * 0.58, 0.0, 1.0);

    vec3 waterCol = mix(vec3(0.20, 0.76, 0.86), vec3(0.08, 0.26, 0.38), uNight);
    vec3 foamCol  = mix(vec3(0.96, 0.99, 1.0), vec3(0.55, 0.72, 0.84), uNight);
    vec3 col = mix(waterCol, foamCol, foam);
    // Soft feathered outer alpha so plunge pool blends organically into carved basin with zero hard disc edge
    float alpha = (1.0 - smoothstep(0.52, 0.98, r)) * (0.78 + foam * 0.20);
    if (alpha < 0.02) discard;

    float camDist = length(cameraPosition - vWorld);
    col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, camDist));
    gl_FragColor = vec4(col, alpha);
  }
`;

function makeSoftMistTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 60);
  grad.addColorStop(0, 'rgba(246, 253, 255, 0.72)');
  grad.addColorStop(0.42, 'rgba(232, 248, 255, 0.38)');
  grad.addColorStop(0.75, 'rgba(218, 242, 255, 0.12)');
  grad.addColorStop(1, 'rgba(218, 242, 255, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface MistPuff {
  sprite: THREE.Sprite;
  originX: number;
  originY: number;
  originZ: number;
  dirX: number;
  dirZ: number;
  phase: number;
  speed: number;
  spread: number;
  baseScale: number;
}

export class HydrologyWorld {
  readonly group = new THREE.Group();
  private riverMat: THREE.ShaderMaterial;
  private fallMainMat: THREE.ShaderMaterial;
  private fallVeilMat: THREE.ShaderMaterial;
  private poolMat: THREE.ShaderMaterial;
  private mistTex: THREE.CanvasTexture;
  private mistPuffs: MistPuff[] = [];
  private rockMat: THREE.MeshStandardMaterial;

  constructor() {
    this.group.name = 'Hydrology_World';

    const common = {
      uTime: { value: 0 },
      uFlowBoost: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.4) },
      uSunColor: { value: new THREE.Color(0xfff4dd) },
      uNight: { value: 0 },
      uFogColor: { value: new THREE.Color(0xdbeaf4) },
      uFogNear: { value: 24 },
      uFogFar: { value: 110 },
    };

    this.riverMat = new THREE.ShaderMaterial({
      uniforms: { ...common },
      vertexShader: RIVER_VERT,
      fragmentShader: RIVER_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.fallMainMat = new THREE.ShaderMaterial({
      uniforms: { ...common, uLayerAlpha: { value: 0.94 } },
      vertexShader: WATERFALL_VERT,
      fragmentShader: WATERFALL_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.fallVeilMat = new THREE.ShaderMaterial({
      uniforms: { ...common, uLayerAlpha: { value: 0.52 } },
      vertexShader: WATERFALL_VERT,
      fragmentShader: WATERFALL_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.poolMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: common.uTime,
        uNight: common.uNight,
        uFogColor: common.uFogColor,
        uFogNear: common.uFogNear,
        uFogFar: common.uFogFar,
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorld;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: POOL_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // Smooth stylized painterly stone material matching Mist Isles boulders (vertex-colored AO + soft shading)
    this.rockMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.03,
      flatShading: false,
    });

    this.mistTex = makeSoftMistTex();
  }

  rebuild(
    field: HydrologyField,
    seed: number,
    heightFn?: (x: number, z: number) => number,
    colorFn?: (x: number, z: number, h: number) => THREE.Color,
  ): void {
    this.clearMeshes();
    const rng = mulberry32((seed ^ 0x6c8e9cf5) >>> 0);
    const sampleH = heightFn ?? (() => 0);

    // 1. Build flowing river ribbons with bank-conforming edge heights
    for (const rv of field.rivers) {
      const geo = this.buildRiverGeometry(rv);
      if (geo) {
        const mesh = new THREE.Mesh(geo, this.riverMat);
        mesh.name = `River_${rv.id}`;
        mesh.renderOrder = 3;
        mesh.receiveShadow = true;
        this.group.add(mesh);
      }
      // Grounded smooth river-worn stones cradling the spring source
      const sp = rv.nodes[0];
      if (sp) {
        for (let k = 0; k < 4; k++) {
          const ang = (k / 4) * Math.PI * 2 + rng() * 0.6;
          const rad = sp.width * 0.58 + 0.35 + rng() * 0.3;
          const rx = sp.x + Math.cos(ang) * rad;
          const rz = sp.z + Math.sin(ang) * rad;
          const groundY = heightFn ? sampleH(rx, rz) : sp.waterY;
          const rSize = 0.45 + rng() * 0.32;
          const tint = colorFn ? colorFn(rx, rz, groundY) : new THREE.Color(0x88989c);
          const rock = this.makeSculptedBoulder(rSize, tint, rng);
          rock.position.set(rx, groundY - rSize * 0.22, rz);
          this.group.add(rock);
        }
      }
    }

    // 2. Build waterfalls, terrain-draped plunge pools, grounded stones & soft sprite mist puffs
    this.mistPuffs = [];
    for (const wf of field.waterfalls) {
      const fallGroup = this.buildWaterfallAssembly(wf, rng, heightFn, colorFn);
      this.group.add(fallGroup);

      const puffCount = 14;
      for (let i = 0; i < puffCount; i++) {
        const mat = new THREE.SpriteMaterial({
          map: this.mistTex,
          color: 0xf0fbff,
          transparent: true,
          opacity: 0.4,
          depthWrite: false,
        });
        const sp = new THREE.Sprite(mat);
        sp.renderOrder = 4;
        this.group.add(sp);
        this.mistPuffs.push({
          sprite: sp,
          originX: wf.botX,
          originY: wf.botY + 0.2,
          originZ: wf.botZ,
          dirX: wf.dirX,
          dirZ: wf.dirZ,
          phase: rng(),
          speed: 0.34 + rng() * 0.26,
          spread: wf.poolRadius * (0.28 + rng() * 0.52),
          baseScale: 1.55 + rng() * 1.45,
        });
      }
    }
  }

  private buildRiverGeometry(rv: RiverSpec): THREE.BufferGeometry | null {
    const nodes = rv.nodes;
    if (nodes.length < 2) return null;
    const cols = 5;
    const positions: number[] = [];
    const uvs: number[] = [];
    const steeps: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i < nodes.length; i++) {
      const cur = nodes[i];
      const prev = nodes[Math.max(0, i - 1)];
      const next = nodes[Math.min(nodes.length - 1, i + 1)];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const tlen = Math.hypot(tx, tz) || 1;
      tx /= tlen;
      tz /= tlen;
      const rx = -tz;
      const rz = tx;
      const halfW = cur.width * 0.55;

      for (let c = 0; c < cols; c++) {
        const u = c / (cols - 1);
        const off = (u - 0.5) * 2 * halfW;
        const edgeDip = Math.abs(u - 0.5) * 2;
        const y = cur.waterY + (1 - edgeDip * edgeDip) * 0.05;
        positions.push(cur.x + rx * off, y, cur.z + rz * off);
        uvs.push(u, cur.distAlong);
        steeps.push(cur.steep);
      }

      if (i < nodes.length - 1) {
        const row0 = i * cols;
        const row1 = (i + 1) * cols;
        for (let c = 0; c < cols - 1; c++) {
          indices.push(row0 + c, row1 + c, row0 + c + 1);
          indices.push(row0 + c + 1, row1 + c, row1 + c + 1);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('aSteep', new THREE.Float32BufferAttribute(steeps, 1));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private buildWaterfallAssembly(
    wf: WaterfallSpec,
    rng: () => number,
    heightFn?: (x: number, z: number) => number,
    colorFn?: (x: number, z: number, h: number) => THREE.Color,
  ): THREE.Group {
    const g = new THREE.Group();
    g.name = `Waterfall_${wf.id}`;

    const horiz = Math.max(0.6, Math.hypot(wf.botX - wf.topX, wf.botZ - wf.topZ));
    const yaw = Math.atan2(wf.dirX, wf.dirZ);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    const buildCurtain = (segX: number, segY: number, widthMul: number, forwardOffset: number): THREE.BufferGeometry => {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      const w = wf.width * widthMul;
      const drop = Math.max(1.4, wf.topY - wf.botY + 0.25);

      for (let iy = 0; iy <= segY; iy++) {
        const v = iy / segY;
        const zFwd = forwardOffset + Math.pow(v, 0.72) * horiz;
        const baseY = wf.topY + 0.08 - Math.pow(v, 1.38) * drop;
        const flare = 1.0 + v * 0.22;
        for (let ix = 0; ix <= segX; ix++) {
          const u = ix / segX;
          const xLocal = (u - 0.5) * w * flare;
          const bow = Math.cos((u - 0.5) * Math.PI) * 0.26 * Math.sin(v * Math.PI);
          const lz = zFwd + bow;
          let yPos = baseY;
          // Ensure curtain glides cleanly ABOVE rock slope mid-drop so terrain never pokes through the water
          if (heightFn && v > 0.05 && v < 0.94) {
            const wx = wf.topX + xLocal * cosY + lz * sinY;
            const wz = wf.topZ - xLocal * sinY + lz * cosY;
            yPos = Math.max(yPos, heightFn(wx, wz) + 0.16);
          }
          pos.push(xLocal, yPos, lz);
          uv.push(u, v);
        }
      }
      const stride = segX + 1;
      for (let iy = 0; iy < segY; iy++) {
        for (let ix = 0; ix < segX; ix++) {
          const a = iy * stride + ix;
          const b = a + stride;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      return geo;
    };

    const curtainPivot = new THREE.Group();
    curtainPivot.position.set(wf.topX, 0, wf.topZ);
    curtainPivot.rotation.y = yaw;

    const mainMesh = new THREE.Mesh(buildCurtain(12, 18, 1.0, 0), this.fallMainMat);
    mainMesh.renderOrder = 3;
    curtainPivot.add(mainMesh);

    const veilMesh = new THREE.Mesh(buildCurtain(8, 10, 1.12, 0.16), this.fallVeilMat);
    veilMesh.renderOrder = 4;
    curtainPivot.add(veilMesh);
    g.add(curtainPivot);

    // Terrain-draped plunge pool mesh: center sits at pool water level, outer edges tuck smoothly into the terrain!
    const poolGeo = new THREE.PlaneGeometry(wf.poolRadius * 2.0, wf.poolRadius * 2.0, 14, 14);
    poolGeo.rotateX(-Math.PI / 2);
    const pPos = poolGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pPos.count; i++) {
      const lx = pPos.getX(i);
      const lz = pPos.getZ(i);
      const rFrac = clamp(Math.hypot(lx, lz) / wf.poolRadius, 0, 1);
      const wx = wf.botX + lx;
      const wz = wf.botZ + lz;
      const gh = heightFn ? heightFn(wx, wz) : wf.botY - 0.3;
      // In center sit gently on pool water; near perimeter conform seamlessly onto ground so ZERO razor edges jut out!
      const drapedY = lerp(Math.max(wf.botY + 0.06, gh + 0.08), gh + 0.05, smoothstep(0.52, 0.96, rFrac));
      pPos.setY(i, drapedY);
    }
    poolGeo.computeVertexNormals();
    const poolMesh = new THREE.Mesh(poolGeo, this.poolMat);
    poolMesh.position.set(wf.botX, 0, wf.botZ);
    poolMesh.renderOrder = 3;
    g.add(poolMesh);

    // Grounded, smooth-sculpted river boulders framing the waterfall lip and pool rim (never floating!)
    const rx = -wf.dirZ;
    const rz = wf.dirX;
    for (const side of [-1, 1]) {
      const bx = wf.topX + rx * side * (wf.width * 0.56 + 0.32);
      const bz = wf.topZ + rz * side * (wf.width * 0.56 + 0.32);
      const by = heightFn ? heightFn(bx, bz) : wf.topY;
      const sz = 0.68 + rng() * 0.32;
      const tint = colorFn ? colorFn(bx, bz, by) : new THREE.Color(0x8a9aa0);
      const lipRock = this.makeSculptedBoulder(sz, tint, rng);
      lipRock.position.set(bx, by - sz * 0.28, bz);
      g.add(lipRock);
    }
    for (let k = 0; k < 5; k++) {
      const ang = (k / 5) * Math.PI * 2 + rng() * 0.45;
      // Keep the front viewing/exit channel open so rocks frame the pool sides naturally
      const dotOut = Math.cos(ang) * wf.dirX + Math.sin(ang) * wf.dirZ;
      if (dotOut > 0.65) continue;
      const rad = wf.poolRadius * (0.94 + rng() * 0.22);
      const bx = wf.botX + Math.cos(ang) * rad;
      const bz = wf.botZ + Math.sin(ang) * rad;
      const by = heightFn ? heightFn(bx, bz) : wf.botY;
      const sz = 0.58 + rng() * 0.38;
      const tint = colorFn ? colorFn(bx, bz, by) : new THREE.Color(0x88969c);
      const bRock = this.makeSculptedBoulder(sz, tint, rng);
      bRock.position.set(bx, by - sz * 0.30, bz);
      g.add(bRock);
    }

    return g;
  }

  /**
   * Sculpted, smooth-shaded stylized river boulder with subtle biome tint + damp bottom AO.
   * Uses indexed/position-keyed smooth deformation so zero face cracks can ever appear.
   */
  private makeSculptedBoulder(radius: number, biomeTint: THREE.Color, rng: () => number): THREE.Mesh {
    const geo = new THREE.IcosahedronGeometry(radius, 1);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const flatY = 0.66 + rng() * 0.18;
    const seedOff = rng() * 29.1;
    const cols = new Float32Array(pos.count * 3);

    const baseRock = new THREE.Color(0x8f9aa0).lerp(biomeTint, 0.38);
    const wetBase = baseRock.clone().multiplyScalar(0.62);
    const sunlitTop = baseRock.clone().lerp(new THREE.Color(0xdce6ea), 0.28);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const wave =
        Math.sin(vx * 3.8 + vy * 2.9 + seedOff) * 0.10 +
        Math.cos(vz * 4.2 - vy * 3.1 + seedOff * 0.7) * 0.08;
      const s = 0.92 + wave;
      const ny = vy * s * flatY;
      pos.setXYZ(i, vx * s, ny, vz * s);

      const hFrac = clamp((ny / (radius * flatY)) * 0.5 + 0.5, 0, 1);
      c.copy(wetBase).lerp(sunlitTop, smoothstep(0.15, 0.9, hFrac));
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, this.rockMat);
    m.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  update(
    elapsed: number,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    nightFactor: number,
    rainBoost: number,
    fog: THREE.Fog,
  ): void {
    const mats = [this.riverMat, this.fallMainMat, this.fallVeilMat];
    for (const m of mats) {
      m.uniforms.uTime.value = elapsed;
      m.uniforms.uFlowBoost.value = rainBoost;
      m.uniforms.uSunDir.value.copy(sunDir);
      m.uniforms.uSunColor.value.copy(sunColor);
      m.uniforms.uNight.value = nightFactor;
      m.uniforms.uFogColor.value.copy(fog.color);
      m.uniforms.uFogNear.value = fog.near;
      m.uniforms.uFogFar.value = fog.far;
    }
    this.poolMat.uniforms.uTime.value = elapsed;
    this.poolMat.uniforms.uNight.value = nightFactor;
    this.poolMat.uniforms.uFogColor.value.copy(fog.color);
    this.poolMat.uniforms.uFogNear.value = fog.near;
    this.poolMat.uniforms.uFogFar.value = fog.far;

    const boost = 1 + rainBoost * 0.45;
    for (let i = 0; i < this.mistPuffs.length; i++) {
      const p = this.mistPuffs[i];
      const life = (elapsed * p.speed + p.phase) % 1;
      const ang = p.phase * Math.PI * 2 + life * 1.1;
      const r = life * p.spread * boost;
      p.sprite.position.set(
        p.originX + Math.cos(ang) * r + p.dirX * life * 0.9,
        p.originY + life * (1.75 * boost),
        p.originZ + Math.sin(ang) * r + p.dirZ * life * 0.9,
      );
      const env = Math.sin(life * Math.PI);
      const s = p.baseScale * (0.65 + life * 0.85) * boost;
      p.sprite.scale.set(s, s, 1);
      (p.sprite.material as THREE.SpriteMaterial).opacity = env * (0.36 - nightFactor * 0.14);
    }
  }

  private clearMeshes(): void {
    while (this.group.children.length > 0) {
      const child = this.group.children.pop()!;
      child.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          (o as THREE.Mesh).geometry.dispose();
        } else if ((o as THREE.Sprite).isSprite) {
          ((o as THREE.Sprite).material as THREE.SpriteMaterial).dispose();
        }
      });
    }
    this.mistPuffs = [];
  }

  dispose(): void {
    this.clearMeshes();
    this.mistTex.dispose();
    this.riverMat.dispose();
    this.fallMainMat.dispose();
    this.fallVeilMat.dispose();
    this.poolMat.dispose();
    this.rockMat.dispose();
  }
}
