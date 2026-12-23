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
  acc?: number;
  /** Approximate Manning flow speed factor driven by local slope S and hydraulic radius R. */
  speed?: number;
  /** Signed bend curvature in [-1, 1]; positive curves right so outer cut bank is left, inner point bar is right. */
  bend?: number;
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

export interface TarnSpec {
  id: number;
  x: number;
  z: number;
  waterY: number;
  radiusX: number;
  radiusZ: number;
  rot: number;
}

export interface RiverSpec {
  id: number;
  nodes: RiverNode[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  waterfalls: WaterfallSpec[];
  isTributary?: boolean;
  hasEstuary?: boolean;
  tarn?: TarnSpec;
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
  readonly tarns: TarnSpec[] = [];
  private minX = Infinity;
  private maxX = -Infinity;
  private minZ = Infinity;
  private maxZ = -Infinity;

  clear(): void {
    this.rivers.length = 0;
    this.waterfalls.length = 0;
    this.tarns.length = 0;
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

    // 1. Dense Barnes (2014) Priority-Flood + Flow Accumulation grid (step = 2.0 BU)
    //    so a genuine dendritic river tree emerges straight from the terrain's real valleys.
    let domMinX = Infinity, domMaxX = -Infinity, domMinZ = Infinity, domMaxZ = -Infinity;
    for (const t of tiles) {
      domMinX = Math.min(domMinX, t.x * TILE - TILE * 0.85);
      domMaxX = Math.max(domMaxX, t.x * TILE + TILE * 0.85);
      domMinZ = Math.min(domMinZ, t.z * TILE - TILE * 0.85);
      domMaxZ = Math.max(domMaxZ, t.z * TILE + TILE * 0.85);
    }
    const step = 2.0;
    const W = Math.max(12, Math.ceil((domMaxX - domMinX) / step) + 1);
    const H = Math.max(12, Math.ceil((domMaxZ - domMinZ) / step) + 1);
    const N = W * H;
    const elev = new Float32Array(N);
    for (let j = 0; j < H; j++) {
      const z = domMinZ + j * step;
      for (let i = 0; i < W; i++) {
        elev[j * W + i] = rawHeight(domMinX + i * step, z);
      }
    }

    const filled = new Float32Array(N).fill(1e9);
    const parent = new Int32Array(N).fill(-1);
    const seen = new Uint8Array(N);
    const order = new Int32Array(N);
    let orderLen = 0;
    const hE: number[] = [];
    const hI: number[] = [];
    const push = (e: number, idx: number) => {
      hE.push(e);
      hI.push(idx);
      let k = hE.length - 1;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (hE[p] <= hE[k]) break;
        const te = hE[p]; hE[p] = hE[k]; hE[k] = te;
        const ti = hI[p]; hI[p] = hI[k]; hI[k] = ti;
        k = p;
      }
    };
    const pop = (): [number, number] => {
      const e = hE[0];
      const idx = hI[0];
      const le = hE.pop()!;
      const li = hI.pop()!;
      if (hE.length > 0) {
        hE[0] = le;
        hI[0] = li;
        let k = 0;
        for (;;) {
          const l = k * 2 + 1;
          const r = l + 1;
          let m = k;
          if (l < hE.length && hE[l] < hE[m]) m = l;
          if (r < hE.length && hE[r] < hE[m]) m = r;
          if (m === k) break;
          const te = hE[k]; hE[k] = hE[m]; hE[m] = te;
          const ti = hI[k]; hI[k] = hI[m]; hI[m] = ti;
          k = m;
        }
      }
      return [e, idx];
    };

    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const u = j * W + i;
        if (elev[u] <= SEA + 0.02 || i === 0 || j === 0 || i === W - 1 || j === H - 1) {
          filled[u] = elev[u];
          seen[u] = 1;
          parent[u] = -1;
          push(elev[u], u);
        }
      }
    }
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
    while (hE.length > 0) {
      const [fe, u] = pop();
      order[orderLen++] = u;
      const ui = u % W;
      const uj = (u / W) | 0;
      for (let d = 0; d < 8; d++) {
        const ni = ui + dirs[d][0];
        const nj = uj + dirs[d][1];
        if (ni < 0 || ni >= W || nj < 0 || nj >= H) continue;
        const v = nj * W + ni;
        if (seen[v]) continue;
        seen[v] = 1;
        const dist = dirs[d][0] && dirs[d][1] ? 1.4142 : 1.0;
        const ne = Math.max(elev[v], fe + 0.0005 * dist);
        filled[v] = ne;
        parent[v] = u;
        push(ne, v);
      }
    }

    // 2. Compute orographic Flow Accumulation (high alpine peaks supply stronger snowmelt runoff)
    const acc = new Float32Array(N);
    for (let k = orderLen - 1; k >= 0; k--) {
      const u = order[k];
      if (elev[u] > SEA + 0.02) {
        const wx = domMinX + (u % W) * step;
        const wz = domMinZ + ((u / W) | 0) * step;
        // Gently lower runoff over arid/volcanic zones on the eastern flank
        const dryFactor = wx > 48 && wz > -20 ? 0.35 : 1.0;
        const rain = dryFactor * (1.0 + Math.max(0, elev[u] - 3.0) * 0.14);
        acc[u] += rain;
      }
      const p = parent[u];
      if (p >= 0) acc[p] += acc[u];
    }

    // Build reverse children adjacency for upstream dendritic tree extraction
    const children: number[][] = Array.from({ length: N }, () => []);
    for (let u = 0; u < N; u++) {
      const p = parent[u];
      if (p >= 0 && acc[u] >= 120) children[p].push(u);
    }

    // Find top coastal watershed outlets
    const outlets: { u: number; acc: number; x: number; z: number }[] = [];
    for (let u = 0; u < N; u++) {
      if (elev[u] <= SEA + 0.02 && parent[u] === -1 && acc[u] >= 550) {
        outlets.push({
          u,
          acc: acc[u],
          x: domMinX + (u % W) * step,
          z: domMinZ + ((u / W) | 0) * step,
        });
      }
    }
    outlets.sort((a, b) => b.acc - a.acc);
    if (outlets.length === 0) return;

    // Select primary watershed outlet (+ optional well-separated secondary basin)
    const chosenOutlets = [outlets[0]];
    for (let i = 1; i < outlets.length && chosenOutlets.length < 2; i++) {
      const o = outlets[i];
      if (o.acc >= 750 && chosenOutlets.every((p) => Math.hypot(o.x - p.x, o.z - p.z) >= 52)) {
        chosenOutlets.push(o);
      }
    }

    const cellXY = (u: number): [number, number] => [domMinX + (u % W) * step, domMinZ + ((u / W) | 0) * step];

    // Smooth helper preserving endpoints so junctions and coastlines never drift apart;
    // gentle non-periodic organic drift on flat plains breaks 8-direction grid cardinal/diagonal runs.
    const smoothRaw = (pts: { x: number; z: number; rawY: number; acc: number }[], passes: number) => {
      let cur = pts;
      const hash2 = (x: number, z: number) => {
        const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
        return (s - Math.floor(s)) * 2 - 1;
      };
      const vNoise = (x: number, z: number) => {
        const ix = Math.floor(x), iz = Math.floor(z);
        const fx = x - ix, fz = z - iz;
        const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
        const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
        return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
      };
      // Break straight cardinal/diagonal grid segments across low-slope plains with organic non-periodic drift
      if (cur.length > 6) {
        const warped: { x: number; z: number; rawY: number; acc: number }[] = [cur[0]];
        for (let i = 1; i < cur.length - 1; i++) {
          const prev = cur[i - 1], c = cur[i], next = cur[i + 1];
          const tx = next.x - prev.x, tz = next.z - prev.z;
          const tl = Math.hypot(tx, tz) || 1;
          const slope = Math.abs(prev.rawY - next.rawY) / tl;
          const flat = smoothstep(0.18, 0.03, slope);
          const f = i / (cur.length - 1);
          const endFade = smoothstep(0.0, 0.16, f) * smoothstep(1.0, 0.84, f);
          const n = vNoise(c.x * 0.055 + 3.1, c.z * 0.055 - 1.7) * 2.2 + vNoise(c.x * 0.11 - 5.4, c.z * 0.11 + 2.9) * 0.9;
          const off = n * flat * endFade;
          const nx = c.x + (-tz / tl) * off;
          const nz = c.z + (tx / tl) * off;
          const ny = rawHeight(nx, nz);
          if (ny <= c.rawY + 0.65 && Math.hypot(nx, nz - 12) >= 5.0) {
            warped.push({ x: nx, z: nz, rawY: ny, acc: c.acc });
          } else {
            warped.push(c);
          }
        }
        warped.push(cur[cur.length - 1]);
        cur = warped;
      }
      for (let p = 0; p < passes; p++) {
        if (cur.length <= 3) break;
        const next: { x: number; z: number; rawY: number; acc: number }[] = [cur[0]];
        for (let i = 1; i < cur.length - 1; i++) {
          const ax = cur[i - 1].x * 0.25 + cur[i].x * 0.5 + cur[i + 1].x * 0.25;
          const az = cur[i - 1].z * 0.25 + cur[i].z * 0.5 + cur[i + 1].z * 0.25;
          next.push({ x: ax, z: az, rawY: rawHeight(ax, az), acc: cur[i].acc });
        }
        next.push(cur[cur.length - 1]);
        cur = next;
      }
      return cur;
    };

    interface RawBranch {
      pts: { x: number; z: number; rawY: number; acc: number }[];
      isTributary: boolean;
      hasEstuary: boolean;
      parentJoinPt: { x: number; z: number; waterY: number } | null;
      parentDir?: [number, number];
    }

    const rawBranches: RawBranch[] = [];
    const maxBranches = Math.min(7, Math.max(4, Math.floor(tiles.length / 4)));
    const srcMinAcc = Math.max(125, outlets[0].acc * 0.032);
    const tribMinAcc = Math.max(210, outlets[0].acc * 0.052);

    // Extract recursive upstream tree starting from each outlet
    const extractBranch = (
      startCell: number,
      isTributary: boolean,
      downPt: { x: number; z: number; rawY: number; acc: number } | null,
      depth: number,
    ) => {
      if (rawBranches.length >= maxBranches || depth > 3) return;
      const revCells: number[] = [];
      const pendingTribs: { cell: number; parentCell: number }[] = [];
      let cur = startCell;

      for (let guard = 0; guard < 240; guard++) {
        revCells.push(cur);
        const kids = children[cur].filter((c) => acc[c] >= srcMinAcc);
        if (kids.length === 0) break;
        kids.sort((a, b) => acc[b] - acc[a]);
        const mainKid = kids[0];
        for (let k = 1; k < kids.length; k++) {
          if (acc[kids[k]] >= tribMinAcc) {
            pendingTribs.push({ cell: kids[k], parentCell: cur });
          }
        }
        cur = mainKid;
      }

      if (revCells.length < 7) return;
      // Build upstream -> downstream order
      const pts: { x: number; z: number; rawY: number; acc: number }[] = [];
      for (let i = revCells.length - 1; i >= 0; i--) {
        const u = revCells[i];
        const [x, z] = cellXY(u);
        pts.push({ x, z, rawY: rawHeight(x, z), acc: acc[u] });
      }
      if (!isTributary && pts.length >= 2) {
        // Extend gently one short step past shoreline for seamless estuary bay blending
        const a = pts[pts.length - 2];
        const b = pts[pts.length - 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dl = Math.hypot(dx, dz) || 1;
        const ex = b.x + (dx / dl) * 3.0;
        const ez = b.z + (dz / dl) * 3.0;
        pts.push({ x: ex, z: ez, rawY: Math.min(SEA - 0.35, rawHeight(ex, ez)), acc: b.acc });
      } else if (downPt) {
        // Keep the tributary's OWN discharge right into the confluence (avoid sudden width bloat from trunk's Q)
        pts.push({ x: downPt.x, z: downPt.z, rawY: downPt.rawY, acc: pts[pts.length - 1].acc });
      }

      const smoothed = smoothRaw(pts, 3);
      rawBranches.push({
        pts: smoothed,
        isTributary,
        hasEstuary: !isTributary,
        parentJoinPt: null,
      });

      // Now extract side tributaries descending into this trunk
      pendingTribs.sort((a, b) => acc[b.cell] - acc[a.cell]);
      for (const tr of pendingTribs) {
        if (rawBranches.length >= maxBranches) break;
        const [px, pz] = cellXY(tr.parentCell);
        // Find matching point on smoothed parent trunk (zero-gap confluence!)
        let bestIdx = 0;
        let bestD = Infinity;
        for (let i = 0; i < smoothed.length; i++) {
          const d = Math.hypot(smoothed[i].x - px, smoothed[i].z - pz);
          if (d < bestD) { bestD = d; bestIdx = i; }
        }
        const jp = smoothed[bestIdx];
        extractBranch(tr.cell, true, jp, depth + 1);
      }
    };

    for (const out of chosenOutlets) {
      extractBranch(out.u, false, null, 0);
    }

    // 3. Enforce natural acute-angle Y-shaped confluence (22°–55° downstream alignment) on every tributary
    const enforceAcuteJoin = (trib: { x: number; z: number; rawY: number; acc: number }[], trunk: { x: number; z: number; rawY: number; acc: number }[]) => {
      if (trib.length < 5 || trunk.length < 4) return;
      const end = trib[trib.length - 1];
      let jIdx = 0;
      let bestD = Infinity;
      for (let i = 0; i < trunk.length; i++) {
        const d = Math.hypot(trunk[i].x - end.x, trunk[i].z - end.z);
        if (d < bestD) { bestD = d; jIdx = i; }
      }
      if (bestD > 3.5) return;
      // Downstream unit tangent of parent trunk at junction
      const pPrev = trunk[Math.max(0, jIdx - 1)];
      const pNext = trunk[Math.min(trunk.length - 1, jIdx + 1)];
      let tx = pNext.x - pPrev.x;
      let tz = pNext.z - pPrev.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;

      // Measure tributary entry vector
      const back = trib[Math.max(0, trib.length - 4)];
      let ux = end.x - back.x;
      let uz = end.z - back.z;
      const ul = Math.hypot(ux, uz) || 1;
      ux /= ul;
      uz /= ul;

      const dot = clamp(ux * tx + uz * tz, -1, 1);
      // If entry angle is >= 55° (cos <= 0.573), smoothly curve last 5 nodes into an acute ~36° downstream join
      if (dot < 0.62) {
        const sideSign = Math.sign(tx * (-uz) + tz * ux) || 1;
        const targetAng = Math.atan2(tz, tx) + sideSign * (36 * Math.PI / 180);
        const ax = Math.cos(targetAng);
        const az = Math.sin(targetAng);
        const kMax = Math.min(5, trib.length - 2);
        for (let k = 1; k <= kMax; k++) {
          const idx = trib.length - 1 - k;
          const distBack = k * 2.2;
          const w = smoothstep(kMax + 0.5, 0.5, k);
          const bx = end.x - ax * distBack;
          const bz = end.z - az * distBack;
          const nx = lerp(trib[idx].x, bx, w * 0.85);
          const nz = lerp(trib[idx].z, bz, w * 0.85);
          trib[idx].x = nx;
          trib[idx].z = nz;
          trib[idx].rawY = rawHeight(nx, nz);
        }
      }
      // Pin exact junction node
      trib[trib.length - 1] = { x: trunk[jIdx].x, z: trunk[jIdx].z, rawY: trunk[jIdx].rawY, acc: trib[trib.length - 1].acc };
    };

    // Align tributaries to whichever earlier branch contains their endpoint
    for (let b = 1; b < rawBranches.length; b++) {
      if (!rawBranches[b].isTributary) continue;
      for (let p = 0; p < b; p++) {
        enforceAcuteJoin(rawBranches[b].pts, rawBranches[p].pts);
      }
    }

    // 4. Leopold & Maddock Hydraulic Width Law (w ∝ Q^0.5) & monotonic elevation profile
    let fallId = 0;
    const finalizedNodesMap = new Map<string, number>();
    const keyPt = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`;

    for (const br of rawBranches) {
      const pts = br.pts;
      if (pts.length < 7) continue;
      const nodes: RiverNode[] = [];
      let distAcc = 0;
      const startTarget = Math.max(SEA + 0.08, pts[0].rawY - 0.14);
      let prevWaterY = startTarget;
      const endKey = keyPt(pts[pts.length - 1].x, pts[pts.length - 1].z);
      const forcedEndY = br.isTributary && finalizedNodesMap.has(endKey) ? finalizedNodesMap.get(endKey)! : null;

      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (i > 0) distAcc += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
        const tFrac = i / Math.max(1, pts.length - 1);
        const q = Math.max(1, p.acc);
        // Hydraulic geometry: hairline ~0.35 BU headwaters widening proportionally to sqrt(discharge)
        const baseW = clamp(0.056 * Math.sqrt(q), 0.36, 3.85);
        // Soft natural headwater taper only on unjoined 1st-order sources
        const srcTaper = lerp(0.55, 1.0, smoothstep(0.0, 0.14, tFrac));
        // Gentle bell-shaped estuary funnel only on the last 12% meeting the ocean
        const estuaryFlare = br.hasEstuary ? smoothstep(0.84, 1.0, tFrac) * 2.45 : 0;
        const width = baseW * srcTaper + estuaryFlare;

        const rawTarget = Math.max(SEA + 0.03, p.rawY - 0.14);
        let waterY = i === 0 ? rawTarget : Math.min(prevWaterY - 0.015, rawTarget);
        if (forcedEndY !== null && i === pts.length - 1) {
          waterY = Math.min(prevWaterY - 0.005, forcedEndY);
        } else if (forcedEndY !== null) {
          const remain = pts.length - 1 - i;
          waterY = Math.max(forcedEndY + remain * 0.01, waterY);
          waterY = Math.min(prevWaterY - 0.01, waterY);
        }
        const finalWaterY = Math.max(SEA + 0.02, waterY);
        const dropPrev = i > 0 ? Math.max(0, prevWaterY - finalWaterY) : 0;
        const stepLen = i > 0 ? Math.max(0.5, Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z)) : 2.0;
        const steep = clamp(dropPrev / (stepLen * 0.55), 0, 1);
        prevWaterY = finalWaterY;

        const wNorm = clamp((width - 0.35) / 3.5, 0, 1);
        const depth = lerp(0.32, 0.80, wNorm);
        const slopeS = Math.max(0.002, dropPrev / stepLen);
        const hydR = (width * depth) / Math.max(0.2, width + 2 * depth);
        // Manning's velocity approximation: v = (1/n) * R^(2/3) * S^(1/2), normalized for real-time advection
        const speed = clamp((1 / 0.045) * Math.pow(hydR, 2 / 3) * Math.sqrt(slopeS) * 0.14, 0.45, 1.55);
        nodes.push({
          x: p.x,
          z: p.z,
          rawY: p.rawY,
          waterY: finalWaterY,
          bedY: finalWaterY - depth,
          width,
          distAlong: distAcc,
          steep,
          acc: q,
          speed,
          bend: 0,
        });
        if (!finalizedNodesMap.has(keyPt(p.x, p.z))) {
          finalizedNodesMap.set(keyPt(p.x, p.z), finalWaterY);
        }
      }

      // Guarantee monotonic tail merge at tributary junction
      if (forcedEndY !== null && nodes.length >= 2) {
        nodes[nodes.length - 1].waterY = Math.min(nodes[nodes.length - 2].waterY, forcedEndY);
        nodes[nodes.length - 1].bedY = nodes[nodes.length - 1].waterY - 0.45;
      }

      // Compute smooth signed bend curvature for asymmetric cut-bank / point-bar cross-sections
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[Math.max(0, i - 2)];
        const b = nodes[i];
        const c = nodes[Math.min(nodes.length - 1, i + 2)];
        const v0x = b.x - a.x;
        const v0z = b.z - a.z;
        const v1x = c.x - b.x;
        const v1z = c.z - b.z;
        const l0 = Math.hypot(v0x, v0z);
        const l1 = Math.hypot(v1x, v1z);
        if (l0 < 0.2 || l1 < 0.2) {
          b.bend = 0;
        } else {
          // cross > 0 turns left (outer bank = right? Wait: right normal is (-tz, tx), so cross < 0 puts outer bank on +right)
          const cross = (v0x * v1z - v0z * v1x) / (l0 * l1);
          b.bend = clamp(cross * 2.2, -1, 1);
        }
      }

      // Identify crisp mountain waterfalls (prefer significant steep ledges on streams wide enough to read in 3D)
      const riverFalls: WaterfallSpec[] = [];
      let lastFallNode = -8;
      for (let i = 2; i < nodes.length - 4; i++) {
        if (i - lastFallNode < 8) continue;
        const j = Math.min(nodes.length - 1, i + 2);
        const top = nodes[i];
        const bot = nodes[j];
        if (top.width < 1.05) continue;
        const drop = top.waterY - bot.waterY;
        const horiz = Math.hypot(bot.x - top.x, bot.z - top.z);
        if (drop >= 1.65 && horiz <= 5.4 && bot.waterY > SEA + 0.5) {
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
            width: clamp(top.width * 1.12, 1.4, 3.0),
            drop,
            poolRadius: clamp(1.65 + drop * 0.16, 1.8, 2.5),
          };
          riverFalls.push(wf);
          this.waterfalls.push(wf);
          lastFallNode = j;
        }
      }

      let rMinX = Infinity, rMaxX = -Infinity, rMinZ = Infinity, rMaxZ = -Infinity;
      for (const n of nodes) {
        // Expand bbox for broad Rule-of-Vs valley carving corridor
        const pad = n.width * 2.4 + 12.0;
        rMinX = Math.min(rMinX, n.x - pad);
        rMaxX = Math.max(rMaxX, n.x + pad);
        rMinZ = Math.min(rMinZ, n.z - pad);
        rMaxZ = Math.max(rMaxZ, n.z + pad);
      }

      const spec: RiverSpec = {
        id: this.rivers.length,
        nodes,
        minX: rMinX,
        maxX: rMaxX,
        minZ: rMinZ,
        maxZ: rMaxZ,
        waterfalls: riverFalls,
        isTributary: br.isTributary,
        hasEstuary: br.hasEstuary,
      };
      this.rivers.push(spec);
      this.minX = Math.min(this.minX, rMinX);
      this.maxX = Math.max(this.maxX, rMaxX);
      this.minZ = Math.min(this.minZ, rMinZ);
      this.maxZ = Math.max(this.maxZ, rMaxZ);
    }

    // Guarantee at least one scenic waterfall if terrain is very gentle
    if (this.waterfalls.length === 0 && this.rivers.length > 0) {
      let bestDrop = 0;
      let bestRiver: RiverSpec | null = null;
      let bestI = 1;
      for (const r of this.rivers) {
        for (let i = 1; i < r.nodes.length - 3; i++) {
          const drop = r.nodes[i].waterY - r.nodes[i + 2].waterY;
          if (drop > bestDrop && r.nodes[i + 2].waterY > SEA + 0.35) {
            bestDrop = drop;
            bestRiver = r;
            bestI = i;
          }
        }
      }
      if (bestRiver && bestDrop > 0.7) {
        const top = bestRiver.nodes[bestI];
        const bot = bestRiver.nodes[bestI + 2];
        const horiz = Math.max(0.5, Math.hypot(bot.x - top.x, bot.z - top.z));
        const stepDrop = Math.max(1.85, bestDrop);
        const wf: WaterfallSpec = {
          id: fallId++,
          topX: top.x,
          topY: top.waterY + (stepDrop - bestDrop) * 0.45,
          topZ: top.z,
          botX: bot.x,
          botY: Math.max(SEA + 0.25, bot.waterY - (stepDrop - bestDrop) * 0.35),
          botZ: bot.z,
          dirX: (bot.x - top.x) / horiz,
          dirZ: (bot.z - top.z) / horiz,
          width: clamp(top.width * 1.15, 1.5, 2.8),
          drop: stepDrop,
          poolRadius: 2.2,
        };
        bestRiver.waterfalls.push(wf);
        this.waterfalls.push(wf);
      }
    }
    void rng;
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
      let bestWaterY = h;
      let bestHalfW = 1.2;
      let bestAcc = 150;
      let bestTFrac = 0;
      let bestBend = 0;
      let bestSideSigned = 0;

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
          bestWaterY = a.waterY + (b.waterY - a.waterY) * t;
          bestHalfW = (a.width + (b.width - a.width) * t) * 0.5;
          bestAcc = lerp(a.acc ?? 150, b.acc ?? 150, t);
          bestTFrac = (i + t) / Math.max(1, nodes.length - 1);
          bestBend = lerp(a.bend ?? 0, b.bend ?? 0, t);
          const segLen = Math.sqrt(Math.max(1e-6, segLen2));
          // Signed offset along right normal (-vz/segLen, vx/segLen)
          bestSideSigned = ((x - px) * -vz + (z - pz) * vx) / segLen;
        }
      }

      const d = Math.sqrt(bestD2);
      // 1. Broad geomorphological V/U-valley draw so topographic contours bend UPSTREAM (Rule of Vs!)
      const valleySpan = bestHalfW * 3.4 + 5.8 + Math.min(8.5, Math.sqrt(bestAcc) * 0.10);
      if (d < valleySpan && h > bestBedY) {
        const vNorm = 1 - smoothstep(bestHalfW * 0.85, valleySpan, d);
        const valleyDepth = Math.pow(vNorm, 1.45) * 0.42;
        h = lerp(h, bestBedY, valleyDepth);
      }

      // 2. Asymmetric meander cross-section: outer cut bank is deeper & steeper; inner point bar is shallower & gentler
      const outerAlign = -bestBend * clamp(bestSideSigned / Math.max(0.4, bestHalfW), -1, 1);
      const cutDepthShift = outerAlign * Math.min(0.18, (bestWaterY - bestBedY) * 0.30);
      const localBedY = Math.min(bestWaterY - 0.16, bestBedY - cutDepthShift);
      const baseExtra = rv.hasEstuary && bestTFrac > 0.84 ? 4.8 : 2.8;
      // Outer cut bank steeper (shorter span), inner point bar gentler (wider sandy shelf)
      const asymExtra = baseExtra * lerp(1.38, 0.72, outerAlign * 0.5 + 0.5);
      const bankSpan = bestHalfW + asymExtra;
      if (d < bankSpan) {
        const k = 1 - smoothstep(bestHalfW * 0.90, bankSpan, d);
        const carved = lerp(h, Math.min(h, localBedY), k);
        if (carved < h) h = carved;
      }

      // Carve organic shallow alpine headwater tarn basin cradling the river source
      if (rv.tarn) {
        const tn = rv.tarn;
        const dx = x - tn.x;
        const dz = z - tn.z;
        const cs = Math.cos(tn.rot);
        const sn = Math.sin(tn.rot);
        const lx = (dx * cs - dz * sn) / tn.radiusX;
        const lz = (dx * sn + dz * cs) / tn.radiusZ;
        const dt = Math.hypot(lx, lz);
        if (dt < 1.65) {
          const bowl = 1 - smoothstep(0.28, 1.0, dt);
          const targetY = lerp(tn.waterY + 0.16, tn.waterY - 0.72, bowl);
          h = lerp(h, Math.min(h, targetY), 1 - smoothstep(0.85, 1.65, dt));
        }
      }

      // Carve a true level terraced plunge-pool bowl + open downstream sightline so snow hills never bury waterfalls
      for (let w = 0; w < rv.waterfalls.length; w++) {
        const wf = rv.waterfalls[w];
        const dx = x - wf.botX;
        const dz = z - wf.botZ;
        const d = Math.hypot(dx, dz);
        const outerRim = wf.poolRadius + 3.8;
        if (d < outerRim) {
          const invD = 1 / Math.max(0.001, d);
          const dotOut = (dx * wf.dirX + dz * wf.dirZ) * invD;
          if (d < wf.poolRadius * 0.96) {
            const bowl = 1 - smoothstep(wf.poolRadius * 0.35, wf.poolRadius * 0.96, d);
            const targetY = lerp(wf.botY - 0.04, wf.botY - 0.90, bowl);
            h = lerp(h, Math.min(h, targetY), smoothstep(outerRim, wf.poolRadius * 0.50, d));
          } else if (dotOut > 0.15) {
            // Gently open the downstream basin & viewing apron so canyons never hide the cascade
            const openK = smoothstep(outerRim, wf.poolRadius * 0.85, d) * smoothstep(0.15, 0.72, dotOut);
            h = lerp(h, Math.min(h, wf.botY + 0.18), openK * 0.82);
          }
        }
      }
    }
    return h;
  }

  isNearWaterfall(x: number, z: number, pad = 4.6): boolean {
    for (let i = 0; i < this.waterfalls.length; i++) {
      const wf = this.waterfalls[i];
      if (Math.hypot(x - wf.botX, z - wf.botZ) < wf.poolRadius + pad) return true;
      if (Math.hypot(x - wf.topX, z - wf.topZ) < pad * 0.85) return true;
    }
    return false;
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
      if (rv.tarn) {
        const tn = rv.tarn;
        const dx = x - tn.x;
        const dz = z - tn.z;
        const cs = Math.cos(tn.rot);
        const sn = Math.sin(tn.rot);
        const dt = Math.hypot((dx * cs - dz * sn) / tn.radiusX, (dx * sn + dz * cs) / tn.radiusZ);
        if (dt < 1.55) {
          const iw = 1 - smoothstep(0.68, 1.06, dt);
          const bw = 1 - smoothstep(0.88, 1.55, dt);
          if (iw > inWater) {
            inWater = iw;
            waterY = tn.waterY;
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
  varying float vSpeed;
  varying float vFade;
  varying vec3 vWorld;
  attribute float aSteep;
  attribute float aSpeed;
  attribute float aFade;
  void main() {
    vUv = uv;
    vSteep = aSteep;
    vSpeed = aSpeed;
    vFade = aFade;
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
  varying float vSpeed;
  varying float vFade;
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
    float tMod = mod(uTime, 120.0);
    float speed = clamp(vSpeed, 0.42, 1.55) * (1.0 + uFlowBoost * 0.45);
    float edge = min(vUv.x, 1.0 - vUv.x);

    vec2 flow1 = vec2(vUv.x * 2.6, vUv.y * 0.38 - tMod * speed);
    vec2 flow2 = vec2(vUv.x * 5.0 + 1.7, vUv.y * 0.74 - tMod * speed * 1.42);
    float warp = (n2(flow1 * 1.4) - 0.5) * 0.36;
    float s1 = n2(flow1 + vec2(warp, 0.0));
    float s2 = n2(flow2 - vec2(warp * 0.65, 0.0));
    float caust = smoothstep(0.58, 0.88, 1.0 - abs(s1 - s2) * 2.6);
    float streak = smoothstep(0.56, 0.78, s1 * 0.58 + s2 * 0.42);

    vec3 shallowCol = mix(vec3(0.46, 0.86, 0.86), vec3(0.14, 0.34, 0.44), uNight);
    vec3 centerCol  = mix(vec3(0.16, 0.62, 0.76), vec3(0.06, 0.22, 0.34), uNight);
    vec3 col = mix(shallowCol, centerCol, smoothstep(0.06, 0.38, edge));
    col += mix(vec3(0.18, 0.30, 0.32), vec3(0.04, 0.08, 0.12), uNight) * caust * smoothstep(0.05, 0.22, edge);

    float speedFoam = smoothstep(0.82, 1.42, vSpeed) * 0.48;
    float bankFoam = (1.0 - smoothstep(0.03, 0.18, edge)) * smoothstep(0.36, 0.72, s2);
    float rapidFoam = streak * (0.14 + vSteep * 0.72 + speedFoam);
    float foam = clamp(bankFoam * 0.78 + rapidFoam * 0.68, 0.0, 1.0);
    vec3 foamCol = mix(vec3(0.95, 0.99, 1.0), vec3(0.52, 0.68, 0.80), uNight);
    col = mix(col, foamCol, foam * 0.76);

    vec3 V = normalize(cameraPosition - vWorld);
    vec3 N = normalize(vec3((s1 - 0.5) * 0.26, 1.0, (s2 - 0.5) * 0.26));
    vec3 H = normalize(normalize(uSunDir) + V);
    float spec = pow(max(dot(N, H), 0.0), 48.0) * (1.0 - uNight * 0.65);
    col += uSunColor * spec * 0.62;

    float alpha = smoothstep(0.0, 0.15, edge) * (0.64 + smoothstep(0.08, 0.38, edge) * 0.22 + foam * 0.14) * vFade;
    if (alpha < 0.01) discard;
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

    float lipFoam = (1.0 - smoothstep(0.06, 0.24, vUv.y)) * smoothstep(0.0, 0.12, vUv.y);
    float baseFoam = smoothstep(0.70, 0.88, vUv.y) * smoothstep(1.0, 0.80, vUv.y);
    float streaks = smoothstep(0.54, 0.72, s1 * 0.58 + s2 * 0.42);
    float foam = clamp(lipFoam * 0.78 + baseFoam * 0.82 + streaks * 0.72, 0.0, 1.0);

    vec3 bodyCol = mix(vec3(0.24, 0.78, 0.88), vec3(0.10, 0.30, 0.44), uNight);
    vec3 foamCol = mix(vec3(0.96, 0.99, 1.0), vec3(0.58, 0.74, 0.86), uNight);
    vec3 col = mix(bodyCol, foamCol, foam) + uSunColor * streaks * (1.0 - uNight * 0.7) * 0.14;

    // Feather both top crest and plunging base cleanly so ZERO razor-straight horizontal bars appear
    float topFade = smoothstep(0.0, 0.12, vUv.y);
    float botFade = smoothstep(1.0, 0.76, vUv.y);
    float alpha = edgeMask * topFade * botFade * (0.72 + foam * 0.22) * uLayerAlpha;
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
    // Soft feathered outer alpha so plunge pool melts organically into rock basin with zero hard disc/wing edge
    float alpha = (1.0 - smoothstep(0.18, 0.80, r)) * (0.64 + foam * 0.20);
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
      uniforms: { ...common, uLayerAlpha: { value: 0.96 } },
      vertexShader: WATERFALL_VERT,
      fragmentShader: WATERFALL_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.fallVeilMat = new THREE.ShaderMaterial({
      uniforms: { ...common, uLayerAlpha: { value: 0.62 } },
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
      // Grounded smooth river-worn stones cradling the alpine source tarn (or springhead)
      if (rv.tarn) {
        const tn = rv.tarn;
        const tarnGeo = new THREE.PlaneGeometry(tn.radiusX * 2.15, tn.radiusZ * 2.15, 14, 14);
        tarnGeo.rotateX(-Math.PI / 2);
        const tPos = tarnGeo.attributes.position as THREE.BufferAttribute;
        const cs = Math.cos(tn.rot);
        const sn = Math.sin(tn.rot);
        for (let i = 0; i < tPos.count; i++) {
          const lx = tPos.getX(i);
          const lz = tPos.getZ(i);
          const wx = tn.x + lx * cs - lz * sn;
          const wz = tn.z + lx * sn + lz * cs;
          const gh = heightFn ? sampleH(wx, wz) : tn.waterY - 0.3;
          const rFrac = clamp(Math.hypot(lx / tn.radiusX, lz / tn.radiusZ), 0, 1);
          const drapedY = lerp(Math.max(tn.waterY + 0.04, gh + 0.06), gh + 0.04, smoothstep(0.55, 0.98, rFrac));
          tPos.setY(i, drapedY);
        }
        tarnGeo.computeVertexNormals();
        const tarnMesh = new THREE.Mesh(tarnGeo, this.poolMat);
        tarnMesh.name = `Tarn_${tn.id}`;
        tarnMesh.position.set(tn.x, 0, tn.z);
        tarnMesh.rotation.y = -tn.rot;
        tarnMesh.renderOrder = 3;
        this.group.add(tarnMesh);

        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2 + rng() * 0.45;
          const rx = tn.x + Math.cos(ang) * (tn.radiusX * 0.96 + 0.35 + rng() * 0.25);
          const rz = tn.z + Math.sin(ang) * (tn.radiusZ * 0.96 + 0.35 + rng() * 0.25);
          // Leave downstream outlet channel open so the river exits the tarn naturally
          const n1 = rv.nodes[1];
          if (n1) {
            const ox = n1.x - tn.x;
            const oz = n1.z - tn.z;
            const ol = Math.hypot(ox, oz) || 1;
            const dotOut = (Math.cos(ang) * ox + Math.sin(ang) * oz) / ol;
            if (dotOut > 0.72) continue;
          }
          const groundY = heightFn ? sampleH(rx, rz) : tn.waterY;
          const rSize = 0.56 + rng() * 0.52;
          const tint = colorFn ? colorFn(rx, rz, groundY) : new THREE.Color(0x88989c);
          const rock = this.makeSculptedBoulder(rSize, tint, rng);
          rock.position.set(rx, groundY - rSize * 0.34, rz);
          this.group.add(rock);
        }
      } else {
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
            rock.position.set(rx, groundY - rSize * 0.28, rz);
            this.group.add(rock);
          }
        }
      }

      // Grounded smooth river pebbles & bank stones framing both shores (zero floating rocks!)
      for (let i = 1; i < rv.nodes.length - 2; i += 2) {
        const cur = rv.nodes[i];
        // Only place bank stones & stepping rocks on wider mature creeks/rivers (keep alpine hairlines delicate!)
        if (cur.waterY <= SEA + 0.35 || cur.width < 1.35) continue;
        // Skip near waterfall drop zones (handled by gorge cliff assembly)
        let nearFall = false;
        for (const wf of rv.waterfalls) {
          if (Math.hypot(cur.x - wf.topX, cur.z - wf.topZ) < 3.6 || Math.hypot(cur.x - wf.botX, cur.z - wf.botZ) < wf.poolRadius + 1.8) {
            nearFall = true;
            break;
          }
        }
        if (nearFall) continue;
        const prev = rv.nodes[Math.max(0, i - 1)];
        const next = rv.nodes[Math.min(rv.nodes.length - 1, i + 1)];
        let tx = next.x - prev.x;
        let tz = next.z - prev.z;
        const tl = Math.hypot(tx, tz) || 1;
        tx /= tl;
        tz /= tl;
        const rx = -tz;
        const rz = tx;
        // Deposit river pebbles preferentially along inner point bars where flow velocity drops
        const bend = cur.bend ?? 0;
        const side = Math.abs(bend) > 0.18 ? (bend > 0 ? 1 : -1) : (rng() < 0.5 ? -1 : 1);
        const lat = side * (cur.width * 0.52 + 0.18 + rng() * 0.52);
        const bx = cur.x + rx * lat;
        const bz = cur.z + rz * lat;
        const by = heightFn ? sampleH(bx, bz) : cur.waterY;
        const sz = 0.24 + rng() * 0.34;
        const tint = colorFn ? colorFn(bx, bz, by) : new THREE.Color(0x88989c);
        const stone = this.makeSculptedBoulder(sz, tint, rng);
        stone.position.set(bx, by - sz * 0.36, bz);
        this.group.add(stone);

        // Occasional flat smooth river stepping stone peeking out in calm shallow stretches
        if (i % 6 === 2 && cur.width >= 2.2 && cur.steep < 0.22 && rng() < 0.45) {
          const sx = cur.x + rx * (rng() - 0.5) * (cur.width * 0.45);
          const szPos = cur.z + rz * (rng() - 0.5) * (cur.width * 0.45);
          const stepRock = this.makeSculptedBoulder(0.32 + rng() * 0.16, tint, rng);
          stepRock.scale.set(1.25, 0.38, 1.05);
          stepRock.position.set(sx, cur.waterY - 0.04, szPos);
          this.group.add(stepRock);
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
    // Subdivide smoothly with Catmull-Rom so bends are silky curves with zero kinks
    const subs = 3;
    const smooth: { x: number; z: number; waterY: number; width: number; distAlong: number; steep: number; speed: number; fade: number }[] = [];
    for (let i = 0; i < nodes.length - 1; i++) {
      const p0 = nodes[Math.max(0, i - 1)];
      const p1 = nodes[i];
      const p2 = nodes[i + 1];
      const p3 = nodes[Math.min(nodes.length - 1, i + 2)];
      const limit = i === nodes.length - 2 ? subs : subs - 1;
      for (let s = 0; s <= limit; s++) {
        const t = s / subs;
        const t2 = t * t;
        const t3 = t2 * t;
        const cr = (a: number, b: number, c: number, d: number) =>
          0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        const x = cr(p0.x, p1.x, p2.x, p3.x);
        const z = cr(p0.z, p1.z, p2.z, p3.z);
        const waterY = lerp(p1.waterY, p2.waterY, t);
        const width = lerp(p1.width, p2.width, t);
        const distAlong = lerp(p1.distAlong, p2.distAlong, t);
        const steep = lerp(p1.steep, p2.steep, t);
        const speed = lerp(p1.speed ?? 0.78, p2.speed ?? 0.78, t);
        const totalFrac = (i + t) / (nodes.length - 1);
        let fade = rv.hasEstuary ? 1.0 - smoothstep(0.86, 1.0, totalFrac) : 1.0;
        // Softly feather river ribbon into each waterfall crest & out of each plunge pool (eliminates hard quad seams!)
        for (let w = 0; w < rv.waterfalls.length; w++) {
          const wf = rv.waterfalls[w];
          const wx = wf.botX - wf.topX;
          const wz = wf.botZ - wf.topZ;
          const wlen2 = wx * wx + wz * wz || 1;
          const proj = ((x - wf.topX) * wx + (z - wf.topZ) * wz) / wlen2;
          if (proj > -0.05 && proj < 1.05) {
            const px = wf.topX + wx * proj;
            const pz = wf.topZ + wz * proj;
            if (Math.hypot(x - px, z - pz) < wf.width * 1.15) {
              const intoCrest = 1.0 - smoothstep(0.05, 0.28, proj);
              const outOfPool = smoothstep(0.72, 0.98, proj);
              fade *= Math.max(intoCrest, outOfPool);
            }
          }
        }
        smooth.push({ x, z, waterY, width, distAlong, steep, speed, fade });
      }
    }

    const cols = 9;
    const positions: number[] = [];
    const uvs: number[] = [];
    const steeps: number[] = [];
    const speeds: number[] = [];
    const fades: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i < smooth.length; i++) {
      const cur = smooth[i];
      const prev = smooth[Math.max(0, i - 1)];
      const next = smooth[Math.min(smooth.length - 1, i + 1)];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const tlen = Math.hypot(tx, tz) || 1;
      tx /= tlen;
      tz /= tlen;
      const rx = -tz;
      const rz = tx;
      const halfW = cur.width * 0.54;

      for (let c = 0; c < cols; c++) {
        const u = c / (cols - 1);
        const off = (u - 0.5) * 2 * halfW;
        const edgeDist = Math.abs(u - 0.5) * 2;
        // Gently tuck outer water edges slightly down so shoreline embeds seamlessly into wet sandbed (zero floating lip!)
        const y = cur.waterY - edgeDist * edgeDist * 0.08 + 0.03;
        positions.push(cur.x + rx * off, y, cur.z + rz * off);
        uvs.push(u, cur.distAlong);
        steeps.push(cur.steep);
        speeds.push(cur.speed);
        fades.push(cur.fade);
      }

      if (i < smooth.length - 1) {
        // Keep mesh continuous using smooth aFade feathering across waterfall drops (zero hard cut edge!)
        if (cur.fade < 0.005 && next.fade < 0.005) continue;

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
    geo.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speeds, 1));
    geo.setAttribute('aFade', new THREE.Float32BufferAttribute(fades, 1));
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
      const drop = Math.max(1.5, wf.topY - wf.botY + 0.32);

      for (let iy = 0; iy <= segY; iy++) {
        const v = iy / segY;
        const zFwd = forwardOffset - 0.30 + Math.pow(v, 0.76) * (horiz + 0.62);
        const baseY = wf.topY + 0.14 - Math.pow(v, 1.32) * drop;
        const flare = 1.0 + v * 0.24;
        for (let ix = 0; ix <= segX; ix++) {
          const u = ix / segX;
          const xLocal = (u - 0.5) * w * flare;
          const bow = Math.cos((u - 0.5) * Math.PI) * 0.30 * Math.sin(v * Math.PI);
          const lz = zFwd + bow;
          let yPos = baseY;
          // Ensure curtain always glides cleanly ABOVE rock & snow mid-drop so terrain never pokes through the water
          if (heightFn && v > 0.04 && v < 0.96) {
            const wx = wf.topX + xLocal * cosY + lz * sinY;
            const wz = wf.topZ - xLocal * sinY + lz * cosY;
            yPos = Math.max(yPos, heightFn(wx, wz) + 0.26);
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
    mainMesh.renderOrder = 4;
    curtainPivot.add(mainMesh);

    const veilMesh = new THREE.Mesh(buildCurtain(8, 10, 1.12, 0.16), this.fallVeilMat);
    veilMesh.renderOrder = 5;
    curtainPivot.add(veilMesh);
    g.add(curtainPivot);

    // Dark wet rock chute backing tucked right under the water sheet so cascades pour over solid stone (never white snow)
    for (let r = 0; r < 2; r++) {
      const f = 0.25 + r * 0.35;
      const bx = wf.topX + wf.dirX * horiz * f;
      const bz = wf.topZ + wf.dirZ * horiz * f;
      const by = heightFn ? heightFn(bx, bz) : lerp(wf.topY, wf.botY, f);
      const bedSlab = this.makeSculptedBoulder(wf.width * 0.52, new THREE.Color(0x46525a), rng);
      bedSlab.scale.set(1.15, 0.36, 1.05);
      bedSlab.position.set(bx, by - 0.12, bz);
      bedSlab.rotation.set(0.32, yaw, 0);
      g.add(bedSlab);
    }

    // Terrain-draped plunge pool mesh tucked tightly inside the carved basin (zero hard cut edges against rocks!)
    const poolGeo = new THREE.PlaneGeometry(wf.poolRadius * 1.72, wf.poolRadius * 1.72, 12, 12);
    poolGeo.rotateX(-Math.PI / 2);
    const pPos = poolGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pPos.count; i++) {
      const lx = pPos.getX(i);
      const lz = pPos.getZ(i);
      const rFrac = clamp(Math.hypot(lx, lz) / (wf.poolRadius * 0.86), 0, 1);
      const wx = wf.botX + lx;
      const wz = wf.botZ + lz;
      const gh = heightFn ? heightFn(wx, wz) : wf.botY - 0.3;
      const drapedY = lerp(wf.botY - 0.01, Math.min(wf.botY + 0.02, gh + 0.02), smoothstep(0.38, 0.90, rFrac));
      pPos.setY(i, drapedY);
    }
    poolGeo.computeVertexNormals();
    const poolMesh = new THREE.Mesh(poolGeo, this.poolMat);
    poolMesh.position.set(wf.botX, 0, wf.botZ);
    poolMesh.renderOrder = 3;
    g.add(poolMesh);

    // Grounded, layered dark wet cliff rock framing the waterfall lip, chute flanks, and pool rim
    const rx = -wf.dirZ;
    const rz = wf.dirX;
    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 3; tier++) {
        const tf = tier / 2;
        const lat = side * (wf.width * (0.56 + tf * 0.08) + 0.36);
        const fwd = lerp(-0.15, horiz * 0.72, tf);
        const bx = wf.topX + rx * lat + wf.dirX * fwd;
        const bz = wf.topZ + rz * lat + wf.dirZ * fwd;
        const by = heightFn ? heightFn(bx, bz) : lerp(wf.topY, wf.botY, tf);
        const sz = (tier === 0 ? 0.92 : 0.78) + rng() * 0.28;
        const cliffTint = colorFn ? colorFn(bx, bz, by).multiplyScalar(0.68) : new THREE.Color(0x5b6a72);
        const flankRock = this.makeSculptedBoulder(sz, cliffTint, rng);
        flankRock.scale.set(1.05, 1.35, 1.25);
        flankRock.position.set(bx, by - sz * 0.25, bz);
        g.add(flankRock);
      }
    }
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2 + rng() * 0.42;
      // Keep the front viewing/exit channel open so rocks frame the pool sides naturally
      const dotOut = Math.cos(ang) * wf.dirX + Math.sin(ang) * wf.dirZ;
      if (dotOut > 0.60) continue;
      const rad = wf.poolRadius * (0.94 + rng() * 0.22);
      const bx = wf.botX + Math.cos(ang) * rad;
      const bz = wf.botZ + Math.sin(ang) * rad;
      const by = heightFn ? heightFn(bx, bz) : wf.botY;
      const sz = 0.54 + rng() * 0.36;
      const tint = colorFn ? colorFn(bx, bz, by).multiplyScalar(0.76) : new THREE.Color(0x6c7c84);
      const bRock = this.makeSculptedBoulder(sz, tint, rng);
      bRock.position.set(bx, by - sz * 0.34, bz);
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
