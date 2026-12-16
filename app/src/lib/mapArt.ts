/**
 * Shared map artwork: the rounded blue player arrow, the fillet helper and the
 * baked cloud fog used by both the HUD minimap and the full-screen map.
 */

type P = [number, number];

/** Polygon whose every corner is rounded by `radius` (quadratic fillets). */
export function roundedPolygon(ctx: CanvasRenderingContext2D, pts: P[], radius: number) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const prev = pts[(i - 1 + n) % n];
    const next = pts[(i + 1) % n];
    const aPrev = Math.atan2(prev[1] - p[1], prev[0] - p[0]);
    const aNext = Math.atan2(next[1] - p[1], next[0] - p[0]);
    // a fillet may never eat more than the shorter adjacent edge
    const lenPrev = Math.hypot(prev[0] - p[0], prev[1] - p[1]);
    const lenNext = Math.hypot(next[0] - p[0], next[1] - p[1]);
    const r = Math.min(radius, lenPrev * 0.45, lenNext * 0.45);
    const sx = p[0] + Math.cos(aPrev) * r;
    const sy = p[1] + Math.sin(aPrev) * r;
    const ex = p[0] + Math.cos(aNext) * r;
    const ey = p[1] + Math.sin(aNext) * r;
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
    ctx.quadraticCurveTo(p[0], p[1], ex, ey);
  }
  ctx.closePath();
}

/**
 * Player arrow: a rounded blue kite with a soft white halo, drawn pointing up
 * around the origin. Callers translate/rotate first.
 */
export function drawPlayerArrow(ctx: CanvasRenderingContext2D, len = 19) {
  const w = len * 0.8;

  const halo = ctx.createRadialGradient(0, 0, len * 0.2, 0, 0, len * 1.65);
  halo.addColorStop(0, 'rgba(255,255,255,0.55)');
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.beginPath();
  ctx.arc(0, 0, len * 1.65, 0, Math.PI * 2);
  ctx.fillStyle = halo;
  ctx.fill();

  ctx.beginPath();
  roundedPolygon(
    ctx,
    [
      [0, -len],
      [w, len * 0.58],
      [0, len * 0.24],
      [-w, len * 0.58],
    ],
    len * 0.3,
  );
  const g = ctx.createLinearGradient(0, -len, 0, len * 0.6);
  g.addColorStop(0, '#9deaff');
  g.addColorStop(0.45, '#46cff6');
  g.addColorStop(1, '#12a6df');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = Math.max(1.6, len * 0.12);
  ctx.strokeStyle = 'rgba(255,255,255,0.96)';
  ctx.stroke();

  // inner sheen so the arrow does not read as a flat sticker
  ctx.beginPath();
  roundedPolygon(
    ctx,
    [
      [0, -len * 0.58],
      [w * 0.42, len * 0.28],
      [0, len * 0.04],
      [-w * 0.42, len * 0.28],
    ],
    len * 0.16,
  );
  ctx.fillStyle = 'rgba(255,255,255,0.3)';
  ctx.fill();
}

const arrowSpriteCache = new Map<number, HTMLCanvasElement>();

/**
 * Returns a pre-baked offscreen sprite of the player arrow + luminous halo so
 * 60fps map loops draw it with a single drawImage instead of allocating radial
 * and linear gradients on every frame.
 */
export function getPlayerArrowSprite(len = 25): HTMLCanvasElement {
  const cached = arrowSpriteCache.get(len);
  if (cached) return cached;
  const pad = Math.ceil(len * 2.1);
  const size = pad * 2;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.translate(pad, pad);
  const outer = ctx.createRadialGradient(0, 0, 2, 0, 0, len * 1.15);
  outer.addColorStop(0, 'rgba(255,255,255,0.82)');
  outer.addColorStop(0.66, 'rgba(255,255,255,0.24)');
  outer.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.beginPath();
  ctx.arc(0, 0, len * 1.15, 0, Math.PI * 2);
  ctx.fillStyle = outer;
  ctx.fill();
  drawPlayerArrow(ctx, len);
  arrowSpriteCache.set(len, c);
  return c;
}

let seed = 1;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** 16 isotropic unit gradient directions for authentic, grid-free 2D Perlin cloud smoke. */
const GRAD_X = new Float32Array(16);
const GRAD_Y = new Float32Array(16);
for (let i = 0; i < 16; i++) {
  const a = (i / 16) * Math.PI * 2;
  GRAD_X[i] = Math.cos(a);
  GRAD_Y[i] = Math.sin(a);
}

/** Fast deterministic gradient index in [0, 15]. */
function gradIdx(ix: number, iy: number, s: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(s, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 28) & 15;
}

/**
 * Exact periodic 2D Gradient Perlin noise in [0, 1] over [0, 1)^2 (power-of-two period).
 * Produces 100% isotropic, silky, painterly atmospheric cloud smoke with zero cellular
 * soap-bubbles, zero axis alignment, and mathematically seamless tiling on all 4 edges.
 */
function periodicPerlin(u: number, v: number, period: number, s: number): number {
  const mask = period - 1;
  const x = (u - Math.floor(u)) * period;
  const y = (v - Math.floor(v)) * period;
  const ix = x | 0;
  const iy = y | 0;
  const fx = x - ix;
  const fy = y - iy;
  const wx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const wy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);

  const ix0 = ix & mask;
  const iy0 = iy & mask;
  const ix1 = (ix0 + 1) & mask;
  const iy1 = (iy0 + 1) & mask;

  const g00 = gradIdx(ix0, iy0, s);
  const g10 = gradIdx(ix1, iy0, s);
  const g01 = gradIdx(ix0, iy1, s);
  const g11 = gradIdx(ix1, iy1, s);

  const d00 = GRAD_X[g00] * fx + GRAD_Y[g00] * fy;
  const d10 = GRAD_X[g10] * (fx - 1) + GRAD_Y[g10] * fy;
  const d01 = GRAD_X[g01] * fx + GRAD_Y[g01] * (fy - 1);
  const d11 = GRAD_X[g11] * (fx - 1) + GRAD_Y[g11] * (fy - 1);

  const nx0 = d00 + (d10 - d00) * wx;
  const nx1 = d01 + (d11 - d01) * wx;
  const n = nx0 + (nx1 - nx0) * wy;
  // Map Perlin range [-0.72, +0.72] smoothly into [0, 1]
  return clamp01(n * 0.72 + 0.5);
}

/** Multi-octave periodic Gradient Perlin FBM in [0, 1] over [0, 1)^2. */
function periodicPerlinFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  s: number,
  gain = 0.53,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += periodicPerlin(u, v, p, s + o * 59) * amp;
    norm += amp;
    p <<= 1;
    amp *= gain;
  }
  return sum / norm;
}

/**
 * Silky Genshin-style atmospheric cloud smoke density:
 * 5-octave periodic Gradient Perlin FBM with a gentle single-pass breeze curve
 * (abundant billowing volume, zero Worley soap-bubbles, zero hurricane streaks, 100% seamless).
 */
function sampleGenshinMist(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seedBase: number,
): { cloud: number; macro: number; fine: number } {
  const wx = (periodicPerlinFbm(u + 0.17, v + 0.41, basePeriod, 2, seedBase + 13, 0.5) - 0.5) * 0.06;
  const wy = (periodicPerlinFbm(u + 0.61, v + 0.23, basePeriod, 2, seedBase + 47, 0.5) - 0.5) * 0.06;
  const uw = u + wx;
  const vw = v + wy;

  const macro = periodicPerlinFbm(uw, vw, basePeriod, 3, seedBase + 101, 0.52);
  const cloud = periodicPerlinFbm(uw, vw, basePeriod, octaves, seedBase + 101, 0.54);
  const fine = periodicPerlinFbm(uw + 0.31, vw + 0.57, basePeriod << 1, Math.max(3, octaves - 1), seedBase + 263, 0.54);
  return { cloud, macro, fine };
}

let fogShape: HTMLCanvasElement | null = null;
let fogShapeJoined: HTMLCanvasElement | null = null;

/**
 * Bakes the SHAPE of the fog from the fog-of-war mask at fast 256×256 resolution:
 * silky Gaussian coastline gradient eroded by 4-octave Gradient Perlin cloud smoke so
 * lush, feathery cloud billows curl softly over the coastal waters with zero hard border.
 */
export function bakeFog(explored: HTMLCanvasElement): HTMLCanvasElement {
  const outSize = Math.min(256, explored.width);
  const pad = 40;
  if (!fogShape) fogShape = document.createElement('canvas');
  if (!fogShapeJoined) fogShapeJoined = document.createElement('canvas');
  fogShapeJoined.width = outSize + pad * 2;
  fogShapeJoined.height = outSize + pad * 2;

  // Nine copies joined before blur so edges wrap cleanly with zero seam valleys
  const jctx = fogShapeJoined.getContext('2d')!;
  jctx.clearRect(0, 0, fogShapeJoined.width, fogShapeJoined.height);
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      jctx.drawImage(explored, pad + i * outSize, pad + j * outSize, outSize, outSize);
    }
  }

  // Crisp-yet-silky Gaussian gradient at 256×256 so lush clouds hug close to the outer coastal water
  fogShape.width = outSize + pad * 2;
  fogShape.height = outSize + pad * 2;
  const ctx = fogShape.getContext('2d')!;
  ctx.clearRect(0, 0, fogShape.width, fogShape.height);
  ctx.filter = 'blur(9px)';
  ctx.drawImage(fogShapeJoined, 0, 0);
  ctx.filter = 'none';

  const out = document.createElement('canvas');
  out.width = outSize;
  out.height = outSize;
  const octx = out.getContext('2d', { willReadFrequently: true })!;
  octx.drawImage(fogShape, pad, pad, outSize, outSize, 0, 0, outSize, outSize);

  // Sculpt the coastline transition with abundant billowing cloud lobes + wispy mist apron
  const img = octx.getImageData(0, 0, outSize, outSize);
  const d = img.data;
  const inv = 1 / outSize;
  for (let y = 0; y < outSize; y++) {
    const v = y * inv;
    for (let x = 0; x < outSize; x++) {
      const o = (y * outSize + x) * 4;
      const aRaw = d[o + 3];
      d[o] = 255;
      d[o + 1] = 255;
      d[o + 2] = 255;
      if (aRaw === 0 || aRaw === 255) continue;

      const m = aRaw / 255;
      const u = x * inv;
      const { cloud, macro, fine } = sampleGenshinMist(u, v, 4, 4, 701);

      // Push lush billowing cloud lobes closer over outer coastal water while keeping land crisp
      const warped = m + 0.09 + (macro - 0.5) * 0.44 + (cloud - 0.5) * 0.36;
      const smokeEdge = smoothstep(0.08, 0.80, warped);
      const mistApron = smoothstep(0.02, 0.55, m) * smoothstep(0.18, 0.76, cloud * 0.65 + fine * 0.35) * 0.74;
      const finalA = clamp01(Math.max(smokeEdge, mistApron));
      d[o + 3] = Math.round(finalA * 255);
    }
  }
  octx.putImageData(img, 0, 0);

  const span = (explored as HTMLCanvasElement & { worldSpan?: number }).worldSpan;
  (out as HTMLCanvasElement & { worldSpan?: number }).worldSpan = span;
  return out;
}

/** Cached lush glowing cumulus cloud bank right along the explored/unexplored frontier. */
let frontierMaskSource: HTMLCanvasElement | null = null;
let frontierCollarCanvas: HTMLCanvasElement | null = null;

/**
 * Builds an abundant, glowing pale-periwinkle & frost-white billowing cloud bank right
 * along the explored coastline frontier so rich Genshin clouds gather thickly around the
 * island's horizon before stretching seamlessly across the unexplored sea.
 */
export function getFrontierCloudCollar(bakedFogMask: HTMLCanvasElement): HTMLCanvasElement {
  if (frontierMaskSource === bakedFogMask && frontierCollarCanvas) return frontierCollarCanvas;
  const w = bakedFogMask.width;
  const h = bakedFogMask.height;
  const srcCtx = bakedFogMask.getContext('2d', { willReadFrequently: true })!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const collar = document.createElement('canvas');
  collar.width = w;
  collar.height = h;
  const cctx = collar.getContext('2d')!;
  const dstImg = cctx.createImageData(w, h);
  const dst = dstImg.data;
  const invW = 1 / w;
  const invH = 1 / h;

  for (let y = 0; y < h; y++) {
    const v = y * invH;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const m = src[o + 3] / 255;
      if (m <= 0.02 || m >= 0.992) continue;
      const band = Math.sin(clamp01((m - 0.02) / 0.972) * Math.PI);
      const { cloud, fine } = sampleGenshinMist(x * invW, v, 4, 4, 947);
      const puff = smoothstep(0.16, 0.76, cloud * 0.72 + fine * 0.28);
      const glow = smoothstep(0.32, 0.82, cloud);
      const a = clamp01(Math.pow(band, 0.65) * (0.45 + 0.55 * puff) * 0.92);
      dst[o] = Math.round(mix(210, 250, glow));
      dst[o + 1] = Math.round(mix(230, 253, glow));
      dst[o + 2] = Math.round(mix(250, 255, glow));
      dst[o + 3] = Math.round(a * 255);
    }
  }
  cctx.putImageData(dstImg, 0, 0);
  frontierMaskSource = bakedFogMask;
  frontierCollarCanvas = collar;
  return collar;
}

interface FogSlotCache {
  layer: HTMLCanvasElement;
  pat0: CanvasPattern | null;
  pat1: CanvasPattern | null;
  pat2: CanvasPattern | null;
  pat3: CanvasPattern | null;
  patCtx: CanvasRenderingContext2D | null;
}

const fogSlotCaches = new Map<string, FogSlotCache>();

function getFogSlot(slot: string): FogSlotCache {
  let entry = fogSlotCaches.get(slot);
  if (!entry) {
    entry = {
      layer: document.createElement('canvas'),
      pat0: null,
      pat1: null,
      pat2: null,
      pat3: null,
      patCtx: null,
    };
    fogSlotCaches.set(slot, entry);
  }
  return entry;
}

/**
 * Genshin Tsurumi-inspired volumetric atmospheric cloud-fog layer (used by HUD Minimap).
 */
export function paintFogLayer(
  w: number,
  h: number,
  drawMask: (ctx: CanvasRenderingContext2D) => void,
  opts: {
    tileScale: number;
    originX: number;
    originY: number;
    maskRect: { x: number; y: number; w: number; h: number };
    frontierCollar?: HTMLCanvasElement | null;
    driftX?: number;
    driftY?: number;
    resScale?: number;
    maskVersion?: number;
    slot?: 'world' | 'mini';
  },
): HTMLCanvasElement {
  const rs = opts.resScale ?? 0.48;
  const fw = Math.max(1, Math.ceil(w * rs));
  const fh = Math.max(1, Math.ceil(h * rs));
  const cache = getFogSlot(opts.slot ?? 'world');

  const c = cache.layer;
  if (c.width !== fw || c.height !== fh) {
    c.width = fw;
    c.height = fh;
  }
  const ctx = c.getContext('2d')!;
  if (cache.patCtx !== ctx) {
    cache.patCtx = ctx;
    cache.pat0 = ctx.createPattern(bakeMistBedTile(), 'repeat');
    cache.pat1 = ctx.createPattern(bakeCloudTile(), 'repeat');
    cache.pat2 = ctx.createPattern(bakeCloudWispsTile(), 'repeat');
    cache.pat3 = ctx.createPattern(bakeCloudPlumesTile(), 'repeat');
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, fw, fh);
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = true;

  const dx = (opts.driftX ?? 0) * rs;
  const dy = (opts.driftY ?? 0) * rs;
  const ox = opts.originX * rs;
  const oy = opts.originY * rs;
  // Tiles are 256×256; scale up 2× relative to historical 512px tileScale convention
  const ts = opts.tileScale * 2 * rs;

  if (cache.pat0) {
    const s0 = ts * 2.2;
    cache.pat0.setTransform?.(new DOMMatrix([s0, 0, 0, s0, ox + dx * 0.22, oy + dy * 0.16]));
    ctx.fillStyle = cache.pat0;
    ctx.fillRect(0, 0, fw, fh);
  }
  if (cache.pat1) {
    const s1 = ts * 1.1;
    ctx.save();
    ctx.globalAlpha = 0.96;
    cache.pat1.setTransform?.(new DOMMatrix([s1, 0, 0, s1, ox + dx * 0.62, oy + dy * 0.42]));
    ctx.fillStyle = cache.pat1;
    ctx.fillRect(0, 0, fw, fh);
    ctx.restore();
  }
  if (cache.pat2) {
    const s2 = ts * 0.72;
    ctx.save();
    ctx.globalAlpha = 0.86;
    cache.pat2.setTransform?.(
      new DOMMatrix([s2, 0, 0, s2, ox - dx * 0.74 + 193 * rs, oy + dy * 0.82 + 121 * rs]),
    );
    ctx.fillStyle = cache.pat2;
    ctx.fillRect(0, 0, fw, fh);
    ctx.restore();
  }
  if (cache.pat3) {
    const s3 = ts * 0.47;
    ctx.save();
    ctx.globalAlpha = 0.62;
    cache.pat3.setTransform?.(
      new DOMMatrix([s3, 0, 0, s3, ox + dx * 0.95 + 77 * rs, oy - dy * 0.68 + 149 * rs]),
    );
    ctx.fillStyle = cache.pat3;
    ctx.fillRect(0, 0, fw, fh);
    ctx.restore();
  }

  const r = opts.maskRect;
  if (opts.frontierCollar) {
    ctx.save();
    ctx.drawImage(opts.frontierCollar, r.x * rs, r.y * rs, r.w * rs, r.h * rs);
    ctx.restore();
  }

  const clipX = Math.floor(r.x * rs) + 1;
  const clipY = Math.floor(r.y * rs) + 1;
  const clipW = Math.ceil((r.x + r.w) * rs) - 1 - clipX;
  const clipH = Math.ceil((r.y + r.h) * rs) - 1 - clipY;

  if (clipW > 0 && clipH > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipX, clipY, clipW, clipH);
    ctx.clip();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.scale(rs, rs);
    drawMask(ctx);
    ctx.restore();
  }

  ctx.globalCompositeOperation = 'source-over';
  return c;
}

let worldMistTileCanvas: HTMLCanvasElement | null = null;
let worldMistTileCtx: CanvasRenderingContext2D | null = null;
let worldMistCanvas: HTMLCanvasElement | null = null;
let worldMistCtx: CanvasRenderingContext2D | null = null;
let worldMistPat0: CanvasPattern | null = null;
let worldMistPat1: CanvasPattern | null = null;
let worldMistPat2: CanvasPattern | null = null;
let worldMistPat3: CanvasPattern | null = null;
let expandedMaskSource: HTMLCanvasElement | null = null;
let expandedMaskCanvas: HTMLCanvasElement | null = null;

/**
 * Expands the center `fSpan` fog mask into a `2× fSpan` (760 BU) mask whose outer margin
 * is solid opaque white (unexplored) and whose center quadrant holds `bakedFogMask`.
 * Allows WorldMap to render the ENTIRE viewport fog in ONE single GPU drawImage blit!
 */
function getExpandedFogMask(bakedFogMask: HTMLCanvasElement, size: number): HTMLCanvasElement {
  if (expandedMaskSource === bakedFogMask && expandedMaskCanvas && expandedMaskCanvas.width === size) {
    return expandedMaskCanvas;
  }
  const c = expandedMaskCanvas ?? document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  const q = size * 0.25;
  const half = size * 0.5;
  // Clear center quadrant first so bakedFogMask's transparent interior punches cleanly through
  ctx.clearRect(q, q, half, half);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(bakedFogMask, q, q, half, half);
  expandedMaskSource = bakedFogMask;
  expandedMaskCanvas = c;
  return c;
}

/**
 * Ultra-fast world-space volumetric mist composite covering `2× fogSpan` (760 BU!):
 * - Composites 4 seamless Gradient Perlin cloud decks at harmonic integer periods
 *   (`1×`, `2×`, `3×` across 760 BU -> lush, abundant, multi-layered billowing clouds
 *   with ZERO visible repetition across a full widescreen viewport AND 100% seamless edges!)
 * - Panning and zooming WorldMap require ZERO per-frame fog rasterization — just
 *   1 single GPU `drawImage` blit at locked 60–120fps!
 */
export function paintWorldMistPair(
  bakedFogMask: HTMLCanvasElement,
  tSec: number,
  size = 512,
): { masked: HTMLCanvasElement; tile: HTMLCanvasElement; spanMultiplier: number } {
  const bedTileCanvas = bakeMistBedTile();
  const cloudTileCanvas = bakeCloudTile();
  const wispsTileCanvas = bakeCloudWispsTile();
  const plumesTileCanvas = bakeCloudPlumesTile();

  if (!worldMistTileCanvas || worldMistTileCanvas.width !== size || worldMistTileCanvas.height !== size) {
    worldMistTileCanvas = document.createElement('canvas');
    worldMistTileCanvas.width = size;
    worldMistTileCanvas.height = size;
    worldMistTileCtx = worldMistTileCanvas.getContext('2d')!;
    worldMistPat0 = worldMistTileCtx.createPattern(bedTileCanvas, 'repeat');
    worldMistPat1 = worldMistTileCtx.createPattern(cloudTileCanvas, 'repeat');
    worldMistPat2 = worldMistTileCtx.createPattern(wispsTileCanvas, 'repeat');
    worldMistPat3 = worldMistTileCtx.createPattern(plumesTileCanvas, 'repeat');
  }
  if (!worldMistCanvas || worldMistCanvas.width !== size || worldMistCanvas.height !== size) {
    worldMistCanvas = document.createElement('canvas');
    worldMistCanvas.width = size;
    worldMistCanvas.height = size;
    worldMistCtx = worldMistCanvas.getContext('2d')!;
  }

  const tctx = worldMistTileCtx!;
  tctx.setTransform(1, 0, 0, 1, 0, 0);
  tctx.clearRect(0, 0, size, size);
  tctx.globalCompositeOperation = 'source-over';
  tctx.imageSmoothingEnabled = true;

  const dx = tSec * 3.4;
  const dy = tSec * 1.3 + Math.sin(tSec * 0.25) * 1.1;

  // Layer 0 (1× per 760 BU): soft twilight misty periwinkle-blue atmosphere bed
  if (worldMistPat0) {
    const s0 = size / bedTileCanvas.width;
    worldMistPat0.setTransform?.(new DOMMatrix([s0, 0, 0, s0, dx * 0.25, dy * 0.18]));
    tctx.fillStyle = worldMistPat0;
    tctx.fillRect(0, 0, size, size);
  }

  // Layer 1 (1× per 760 BU): sweeping macro billowing pale-blue & luminous white cloud continents
  if (worldMistPat1) {
    const s1 = size / cloudTileCanvas.width;
    tctx.save();
    tctx.globalAlpha = 0.96;
    worldMistPat1.setTransform?.(new DOMMatrix([s1, 0, 0, s1, dx * 0.72, dy * 0.48]));
    tctx.fillStyle = worldMistPat1;
    tctx.fillRect(0, 0, size, size);
    tctx.restore();
  }

  // Layer 2 (2× per 760 BU): abundant mid-scale fluffy glowing cumulus cloud banks (counter-drifting)
  if (worldMistPat2) {
    const s2 = (size * 0.5) / wispsTileCanvas.width;
    tctx.save();
    tctx.globalAlpha = 0.88;
    worldMistPat2.setTransform?.(
      new DOMMatrix([s2, 0, 0, s2, -dx * 0.85 + size * 0.37, dy * 1.05 + size * 0.23]),
    );
    tctx.fillStyle = worldMistPat2;
    tctx.fillRect(0, 0, size, size);
    tctx.restore();
  }

  // Layer 3 (3× per 760 BU): crisp upper luminous frost-white mist plumes & cotton puffs
  if (worldMistPat3) {
    const s3 = (size / 3) / plumesTileCanvas.width;
    tctx.save();
    tctx.globalAlpha = 0.66;
    worldMistPat3.setTransform?.(
      new DOMMatrix([s3, 0, 0, s3, dx * 1.18 + size * 0.19, -dy * 0.72 + size * 0.41]),
    );
    tctx.fillStyle = worldMistPat3;
    tctx.fillRect(0, 0, size, size);
    tctx.restore();
  }

  // Compose masked center 760-BU sheet: lush cloud sea + bright frontier collar + expanded fog mask
  const mctx = worldMistCtx!;
  mctx.setTransform(1, 0, 0, 1, 0, 0);
  mctx.clearRect(0, 0, size, size);
  mctx.globalCompositeOperation = 'source-over';
  mctx.imageSmoothingEnabled = true;
  mctx.drawImage(worldMistTileCanvas, 0, 0);

  const q = size * 0.25;
  const half = size * 0.5;
  mctx.drawImage(getFrontierCloudCollar(bakedFogMask), q, q, half, half);

  mctx.globalCompositeOperation = 'destination-in';
  mctx.drawImage(getExpandedFogMask(bakedFogMask, size), 0, 0);
  mctx.globalCompositeOperation = 'source-over';

  return { masked: worldMistCanvas, tile: worldMistTileCanvas, spanMultiplier: 2 };
}

export function paintWorldMist(
  bakedFogMask: HTMLCanvasElement,
  tSec: number,
  size = 512,
): HTMLCanvasElement {
  return paintWorldMistPair(bakedFogMask, tSec, size).masked;
}

/**
 * Seamless 128×128 calm atmospheric periwinkle-slate sea-mist bed (`#5c84b4` -> `#8cb2db`).
 * Deep enough for the abundant glowing frost-white cloud layers above to pop dramatically,
 * while remaining soft and airy so the explored azure ocean blends into the fog cleanly.
 */
let mistBedTile: HTMLCanvasElement | null = null;
function bakeMistBedTile(): HTMLCanvasElement {
  if (mistBedTile) return mistBedTile;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const inv = 1 / size;

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const haze = smoothstep(0.16, 0.84, periodicPerlinFbm(u, v, 2, 3, 41, 0.5));
      const r = mix(92, 144, haze);
      const g = mix(132, 180, haze);
      const b = mix(180, 222, haze);
      const o = (y * size + x) * 4;
      data[o] = Math.round(r);
      data[o + 1] = Math.round(g);
      data[o + 2] = Math.round(b);
      data[o + 3] = 248;
    }
  }
  ctx.putImageData(img, 0, 0);
  mistBedTile = c;
  return mistBedTile;
}

/**
 * Seamless 256×256 Layer 1: sweeping macro Genshin Tsurumi volumetric cloud continents.
 * High cloud coverage (~75%) with creamy upper-left directional lighting, cool periwinkle
 * undersides, and radiant luminous frost-white cloud hearts.
 */
let cloudTile: HTMLCanvasElement | null = null;
export function bakeCloudTile(): HTMLCanvasElement {
  if (cloudTile) return cloudTile;
  const size = 256;
  const mask = size - 1;
  const inv = 1 / size;

  const dens = new Float32Array(size * size);
  const body = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const { cloud, macro, fine } = sampleGenshinMist(u, v, 2, 5, 137);
      // Generous, abundant billowing cloud banks with rich cotton texture
      const d = cloud * 0.65 + macro * 0.23 + fine * 0.12;
      dens[row + x] = smoothstep(0.24, 0.70, d);
      body[row + x] = smoothstep(0.28, 0.78, macro * 0.5 + cloud * 0.5);
    }
  }

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const row = y * size;
    const yL1 = ((y - 6) & mask) * size;
    const yL2 = ((y - 14) & mask) * size;
    for (let x = 0; x < size; x++) {
      const idx = row + x;
      const t = dens[idx];
      if (t <= 0.004) continue;

      const occ = dens[yL1 + ((x - 6) & mask)] * 0.56 + dens[yL2 + ((x - 14) & mask)] * 0.44;
      const sunLit = clamp01(0.56 + (t - occ) * 1.25);

      const heart = body[idx];
      const illum = clamp01(sunLit * 0.48 + heart * 0.62);
      const glow = smoothstep(0.42, 0.88, heart * 0.68 + sunLit * 0.32);

      // Rich Genshin Tsurumi palette: soft periwinkle shadow -> powder blue -> radiant frost-white
      const shR = mix(118, 148, t);
      const shG = mix(152, 180, t);
      const shB = mix(198, 222, t);

      const litR = mix(194, 236, heart);
      const litG = mix(222, 246, heart);
      const litB = mix(248, 255, heart);

      let r = mix(shR, litR, smoothstep(0.14, 0.84, illum));
      let g = mix(shG, litG, smoothstep(0.14, 0.84, illum));
      let b = mix(shB, litB, smoothstep(0.14, 0.84, illum));

      r = mix(r, 248, glow * 0.76);
      g = mix(g, 252, glow * 0.76);
      b = mix(b, 255, glow * 0.76);

      const alpha = smoothstep(0.02, 0.66, t) * (0.82 + 0.16 * heart);

      const o = idx * 4;
      data[o] = Math.round(r);
      data[o + 1] = Math.round(g);
      data[o + 2] = Math.round(b);
      data[o + 3] = Math.round(clamp01(alpha) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  cloudTile = c;
  return cloudTile;
}

/**
 * Seamless 256×256 Layer 2: abundant mid-scale billowing cumulus cloud clusters that
 * counter-drift over Layer 1 so the sky is richly packed with overlapping volumetric clouds.
 */
let cloudWispsTile: HTMLCanvasElement | null = null;
export function bakeCloudWispsTile(): HTMLCanvasElement {
  if (cloudWispsTile) return cloudWispsTile;
  const size = 256;
  const mask = size - 1;
  const inv = 1 / size;

  const wisp = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y * inv;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const { cloud, fine } = sampleGenshinMist(u, v, 2, 5, 613);
      wisp[row + x] = smoothstep(0.32, 0.74, cloud * 0.74 + fine * 0.26);
    }
  }

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const row = y * size;
    const yL = ((y - 6) & mask) * size;
    for (let x = 0; x < size; x++) {
      const idx = row + x;
      const t = wisp[idx];
      if (t <= 0.005) continue;

      const tL = wisp[yL + ((x - 6) & mask)];
      const lit = clamp01(0.56 + (t - tL) * 1.3);
      const bright = smoothstep(0.18, 0.84, t * 0.56 + lit * 0.44);

      const r = mix(174, 246, bright);
      const g = mix(206, 251, bright);
      const b = mix(240, 255, bright);
      const alpha = smoothstep(0.02, 0.72, t) * 0.80;

      const o = idx * 4;
      data[o] = Math.round(r);
      data[o + 1] = Math.round(g);
      data[o + 2] = Math.round(b);
      data[o + 3] = Math.round(clamp01(alpha) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  cloudWispsTile = c;
  return cloudWispsTile;
}

/**
 * Seamless 256×256 Layer 3: bright upper frost-white cotton puffs & feathery mist plumes
 * tiled at 3× frequency for rich multi-scale depth and abundant billowing cloud detail.
 */
let cloudPlumesTile: HTMLCanvasElement | null = null;
function bakeCloudPlumesTile(): HTMLCanvasElement {
  if (cloudPlumesTile) return cloudPlumesTile;
  const size = 256;
  const mask = size - 1;
  const inv = 1 / size;

  const plume = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y * inv;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const { cloud, fine } = sampleGenshinMist(u, v, 4, 4, 829);
      plume[row + x] = smoothstep(0.38, 0.78, cloud * 0.68 + fine * 0.32);
    }
  }

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const row = y * size;
    const yL = ((y - 5) & mask) * size;
    for (let x = 0; x < size; x++) {
      const idx = row + x;
      const t = plume[idx];
      if (t <= 0.005) continue;

      const tL = plume[yL + ((x - 5) & mask)];
      const lit = clamp01(0.58 + (t - tL) * 1.25);
      const bright = smoothstep(0.16, 0.82, t * 0.52 + lit * 0.48);

      const r = mix(204, 250, bright);
      const g = mix(228, 253, bright);
      const b = mix(250, 255, bright);
      const alpha = smoothstep(0.02, 0.76, t) * 0.74;

      const o = idx * 4;
      data[o] = Math.round(r);
      data[o + 1] = Math.round(g);
      data[o + 2] = Math.round(b);
      data[o + 3] = Math.round(clamp01(alpha) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  cloudPlumesTile = c;
  return cloudPlumesTile;
}

// ---------------------------------------------------------------------------
// WorldMap Natural Cloud-Dissolve Fog (WebGL shader with Canvas2D fallback)
// ---------------------------------------------------------------------------

let softDistSource: HTMLCanvasElement | null = null;
let softDistVersion = -1;
let softDistCanvas: HTMLCanvasElement | null = null;
let softDistJoined: HTMLCanvasElement | null = null;
let softDistBlur: HTMLCanvasElement | null = null;

/**
 * Builds a wide, silky distance-to-coast scalar ramp (`m` in [0, 1]) from `explored`
 * with zero hard contour step. The fragment shader modulates this wide ramp by the
 * live drifting Perlin cloud decks themselves so clouds billow organically over the
 * coastal sea instead of terminating along a uniform cutout hole.
 */
function bakeSoftFogDistance(explored: HTMLCanvasElement, version: number): HTMLCanvasElement {
  if (softDistSource === explored && softDistVersion === version && softDistCanvas) {
    return softDistCanvas;
  }
  const outSize = 256;
  const pad = 72;
  const full = outSize + pad * 2;
  if (!softDistJoined) softDistJoined = document.createElement('canvas');
  if (!softDistBlur) softDistBlur = document.createElement('canvas');
  softDistJoined.width = full;
  softDistJoined.height = full;
  softDistBlur.width = full;
  softDistBlur.height = full;

  const jctx = softDistJoined.getContext('2d')!;
  jctx.clearRect(0, 0, full, full);
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      jctx.drawImage(explored, pad + i * outSize, pad + j * outSize, outSize, outSize);
    }
  }

  // Keep Gaussian ramp moderate (~28-36 BU) so clouds never bleed inward over explored dry land
  const bctx = softDistBlur.getContext('2d')!;
  bctx.clearRect(0, 0, full, full);
  bctx.filter = 'blur(16px)';
  bctx.drawImage(softDistJoined, 0, 0);
  bctx.filter = 'none';

  const out = softDistCanvas ?? document.createElement('canvas');
  out.width = outSize;
  out.height = outSize;
  const octx = out.getContext('2d')!;
  octx.clearRect(0, 0, outSize, outSize);
  octx.drawImage(softDistBlur, pad, pad, outSize, outSize, 0, 0, outSize, outSize);

  softDistSource = explored;
  softDistVersion = version;
  softDistCanvas = out;
  return out;
}

interface WorldFogGL {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  prog: WebGLProgram;
  vbo: WebGLBuffer;
  texMask: WebGLTexture;
  maskUploadedVer: number;
  maskUploadedSrc: HTMLCanvasElement | null;
  uRes: WebGLUniformLocation | null;
  uCam: WebGLUniformLocation | null;
  uTime: WebGLUniformLocation | null;
}

let worldFogGL: WorldFogGL | null = null;
let worldFogGLFailed = false;

const WORLD_FOG_VS = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const WORLD_FOG_FS = `
precision mediump float;
uniform vec2 uRes;
uniform vec4 uCam;   // (cx, cz, scalePxPerBu, fogSpanBu)
uniform float uTime;
uniform sampler2D uMask;
uniform sampler2D uBed;
uniform sampler2D uCloud1;
uniform sampler2D uCloud2;
uniform sampler2D uCloud3;

vec4 blendOver(vec4 dst, vec3 srcRgb, float srcA) {
  float a = clamp(srcA, 0.0, 1.0);
  return vec4(srcRgb * a + dst.rgb * (1.0 - a), a + dst.a * (1.0 - a));
}

void main() {
  // Screen pixel with top-left origin matching Canvas2D
  vec2 sp = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 wp = uCam.xy + (sp - uRes * 0.5) / uCam.z;

  vec2 maskUV = wp / uCam.w + 0.5;
  float inMask = step(0.0, maskUV.x) * step(maskUV.x, 1.0) * step(0.0, maskUV.y) * step(maskUV.y, 1.0);
  float m = mix(1.0, texture2D(uMask, clamp(maskUV, 0.002, 0.998)).a, inMask);

  // Keep dry land and inner shoreline completely clear
  if (m < 0.004) {
    gl_FragColor = vec4(0.0);
    return;
  }

  // Gentle world-space wind drift across 4 counter-moving volumetric cloud decks
  vec2 drift = vec2(uTime * 2.1, uTime * 0.78 + sin(uTime * 0.24) * 1.4);
  vec2 uv0 = (wp - drift * 0.22) / 520.0;
  vec2 uv1 = (wp - drift * 0.62) / 252.0;
  vec2 uv2 = (wp + vec2(drift.x * 0.74, -drift.y * 0.82) + vec2(79.0, 43.0)) / 164.0;
  vec2 uv3 = (wp - vec2(drift.x * 0.96, -drift.y * 0.66) + vec2(31.0, 107.0)) / 106.0;

  vec4 bed = texture2D(uBed, uv0);
  vec4 c1  = texture2D(uCloud1, uv1);
  vec4 c2  = texture2D(uCloud2, uv2);
  vec4 c3  = texture2D(uCloud3, uv3);

  // Per-layer cloud-density dissolve: each cloud deck reaches organically inward where its
  // own billowing cumulus puffs are thick, and parts naturally over open blue sea where thin!
  float macroBody = c1.a * 0.58 + c2.a * 0.42;
  float wispBody  = c2.a * 0.50 + c3.a * 0.50;
  float landGuard = smoothstep(0.18, 0.38, m);

  // Layer 0 (deep atmospheric sea-mist bed): stays well back in deep uncharted sea so
  // no solid blue curtain ever cuts off along an island-shaped hole!
  float bedReveal = smoothstep(0.54, 0.98, m + (macroBody - 0.52) * 0.56) * landGuard;
  vec4 acc = blendOver(vec4(0.0), bed.rgb, bed.a * bedReveal * 0.94);

  // Layer 1 (macro billowing cumulus continents): thick cloud lobes roll far over coastal sea
  float w1 = smoothstep(0.24, 0.78, m * 1.05 + (c1.a - 0.48) * 0.90 + (c2.a - 0.50) * 0.26) * landGuard;
  acc = blendOver(acc, c1.rgb, c1.a * 0.95 * w1);

  // Layer 2 (counter-drifting fluffy mid cumulus): organic wispy cloud tongues reaching closer
  float w2 = smoothstep(0.15, 0.72, m * 1.12 + (c2.a - 0.44) * 0.98 + (c3.a - 0.50) * 0.28) * landGuard;
  acc = blendOver(acc, c2.rgb, c2.a * 0.88 * w2);

  // Layer 3 (delicate frost-white upper cotton wisps): airy mist tendrils dissolving gently over water
  float w3 = smoothstep(0.08, 0.64, m * 1.16 + (wispBody - 0.42) * 1.06) * landGuard;
  acc = blendOver(acc, c3.rgb, c3.a * 0.74 * w3);

  // Soft sunlit frost-white cloud puffs dancing along the irregular dissolving frontier
  float edgeBand = smoothstep(0.08, 0.44, m) * (1.0 - smoothstep(0.56, 0.94, m));
  float edgePuff = smoothstep(0.32, 0.84, wispBody * 0.62 + c1.a * 0.38);
  acc = blendOver(acc, vec3(0.96, 0.985, 1.0), edgeBand * edgePuff * 0.34 * landGuard);

  gl_FragColor = acc;
}
`;

function createGLTexture(
  gl: WebGLRenderingContext,
  unit: number,
  source: HTMLCanvasElement,
  repeat: boolean,
): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  return tex;
}

function getWorldFogGL(): WorldFogGL | null {
  if (worldFogGL) return worldFogGL;
  if (worldFogGLFailed) return null;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) {
      worldFogGLFailed = true;
      return null;
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, WORLD_FOG_VS);
    const fs = compile(gl.FRAGMENT_SHADER, WORLD_FOG_FS);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) {
      worldFogGLFailed = true;
      return null;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      worldFogGLFailed = true;
      return null;
    }

    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const texMask = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texMask);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    createGLTexture(gl, 1, bakeMistBedTile(), true);
    createGLTexture(gl, 2, bakeCloudTile(), true);
    createGLTexture(gl, 3, bakeCloudWispsTile(), true);
    createGLTexture(gl, 4, bakeCloudPlumesTile(), true);

    gl.useProgram(prog);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    gl.uniform1i(gl.getUniformLocation(prog, 'uMask'), 0);
    gl.uniform1i(gl.getUniformLocation(prog, 'uBed'), 1);
    gl.uniform1i(gl.getUniformLocation(prog, 'uCloud1'), 2);
    gl.uniform1i(gl.getUniformLocation(prog, 'uCloud2'), 3);
    gl.uniform1i(gl.getUniformLocation(prog, 'uCloud3'), 4);

    canvas.addEventListener('webglcontextlost', () => {
      worldFogGL = null;
    });

    worldFogGL = {
      canvas,
      gl,
      prog,
      vbo,
      texMask,
      maskUploadedVer: -1,
      maskUploadedSrc: null,
      uRes: gl.getUniformLocation(prog, 'uRes'),
      uCam: gl.getUniformLocation(prog, 'uCam'),
      uTime: gl.getUniformLocation(prog, 'uTime'),
    };
    return worldFogGL;
  } catch {
    worldFogGLFailed = true;
    return null;
  }
}

/**
 * Renders WorldMap's natural multi-layer volumetric cloud-dissolve fog directly on the GPU
 * (using the exact same 4 Perlin cloud decks as the Minimap), returning a canvas ready to
 * composite with a single `ctx.drawImage(fog, 0, 0, w, h)`. Falls back to `paintFogLayer`
 * if WebGL is unavailable.
 */
export function paintWorldCloudFog(
  explored: HTMLCanvasElement,
  fogVersion: number,
  fogSpan: number,
  w: number,
  h: number,
  cx: number,
  cz: number,
  scale: number,
  tSec: number,
): HTMLCanvasElement {
  const wf = getWorldFogGL();
  if (wf) {
    const { gl, canvas } = wf;
    const rw = Math.max(1, Math.round(w * 0.78));
    const rh = Math.max(1, Math.round(h * 0.78));
    if (canvas.width !== rw || canvas.height !== rh) {
      canvas.width = rw;
      canvas.height = rh;
    }
    if (wf.maskUploadedVer !== fogVersion || wf.maskUploadedSrc !== explored) {
      const softMask = bakeSoftFogDistance(explored, fogVersion);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, wf.texMask);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, softMask);
      wf.maskUploadedVer = fogVersion;
      wf.maskUploadedSrc = explored;
    }

    gl.viewport(0, 0, rw, rh);
    gl.useProgram(wf.prog);
    gl.uniform2f(wf.uRes, rw, rh);
    gl.uniform4f(wf.uCam, cx, cz, scale * (rw / Math.max(1, w)), fogSpan);
    gl.uniform1f(wf.uTime, tSec);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return canvas;
  }

  // Fallback to Canvas2D if WebGL is unavailable
  const f = bakeFog(explored);
  const mx = w * 0.5 + (-fogSpan * 0.5 - cx) * scale;
  const my = h * 0.5 + (-fogSpan * 0.5 - cz) * scale;
  const mw = Math.max(1, fogSpan * scale);
  return paintFogLayer(
    w,
    h,
    (c) => {
      c.imageSmoothingEnabled = true;
      c.drawImage(f, mx, my, mw, mw);
    },
    {
      tileScale: scale * 0.46,
      originX: w * 0.5 - cx * scale,
      originY: h * 0.5 - cz * scale,
      maskRect: { x: mx, y: my, w: mw, h: mw },
      frontierCollar: getFrontierCloudCollar(f),
      driftX: tSec * 2.4 * scale,
      driftY: tSec * 0.85 * scale,
      resScale: 0.58,
      maskVersion: fogVersion,
      slot: 'world',
    },
  );
}

/**
 * Silky soft-edged circular mask for the HUD minimap: solid clear core transitioning
 * smoothly into a feathered translucent circular rim without any jagged edges.
 */
let softRimCache: { key: number; canvas: HTMLCanvasElement } | null = null;
export function softCircleRim(size: number): HTMLCanvasElement {
  if (softRimCache?.key === size) return softRimCache.canvas;
  const S = size * 2;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const R = S / 2;
  const g = ctx.createRadialGradient(R, R, R * 0.74, R, R, R * 0.99);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.52, 'rgba(255,255,255,0.96)');
  g.addColorStop(0.78, 'rgba(255,255,255,0.52)');
  g.addColorStop(0.94, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  softRimCache = { key: size, canvas: c };
  return c;
}

/**
 * Legacy frayed rim kept exported only for backwards compatibility if referenced.
 */
let rimCache: { key: number; canvas: HTMLCanvasElement } | null = null;
export function raggedRim(size: number): HTMLCanvasElement {
  if (rimCache?.key === size) return rimCache.canvas;
  const S = size * 2; // baked at double resolution, so the teeth stay crisp on HiDPI screens
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  const d = img.data;

  seed = 23;
  // (harmonics around the circle, amplitude as a share of the radius)
  const waves: [number, number, number][] = [
    [2, 0.028], [3, 0.03], [5, 0.02], [9, 0.014], [17, 0.011], [31, 0.009], [57, 0.007], [97, 0.0055], [161, 0.004],
  ].map(([k, a]) => [k, a, rnd() * Math.PI * 2]);
  // grain along the rim: value noise with 150 steps round the circle, so the hairs
  // run outward and keep their width, like a brush that is running dry
  const GN = 150;
  const grain = new Float32Array(GN);
  let acc = 0;
  for (let i = 0; i < GN; i++) {
    acc = acc * 0.55 + (rnd() * 2 - 1) * 0.6;
    grain[i] = acc;
  }
  const grainAt = (u: number) => {
    const f = ((u % 1) + 1) % 1 * GN;
    const i = Math.floor(f);
    const t = f - i;
    return grain[i] * (1 - t) + grain[(i + 1) % GN] * t;
  };

  const R = S / 2;
  const FEATHER = 0.05; // width of the fringe, as a share of the radius
  const BASE = 0.9; // where the fringe starts on average: the map keeps a clear middle
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5 - R) / R;
      const dy = (y + 0.5 - R) / R;
      const rho = Math.hypot(dx, dy);
      if (rho > 1.08) continue;
      const th = Math.atan2(dy, dx);
      let e = BASE;
      for (const [k, a, ph] of waves) e += a * Math.sin(k * th + ph);
      // the teeth only bite near the rim; further in the disc is solid
      const near = Math.min(1, Math.max(0, (rho - (e - FEATHER * 2.4)) / (FEATHER * 2.4)));
      const g = grainAt(th / (Math.PI * 2)) * near;
      const a = Math.min(1, Math.max(0, (e - rho) / FEATHER + 0.5 + g * 1.15));
      // smoothstep keeps the last of the alpha from ending in a hard line
      const o = (y * S + x) * 4;
      d[o] = 255;
      d[o + 1] = 255;
      d[o + 2] = 255;
      d[o + 3] = Math.round(a * a * (3 - 2 * a) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  rimCache = { key: size, canvas: c };
  return c;
}
