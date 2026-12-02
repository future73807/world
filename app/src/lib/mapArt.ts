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

let fogShape: HTMLCanvasElement | null = null;
let fogShapeJoined: HTMLCanvasElement | null = null;

/**
 * Bakes the SHAPE of the fog from the fog-of-war mask: a white sheet whose alpha
 * is the mask's, softened at the edges so coastlines and the frontier feather.
 */
export function bakeFog(explored: HTMLCanvasElement): HTMLCanvasElement {
  const pad = 44;
  const w = explored.width;
  const h = explored.height;
  if (!fogShape) fogShape = document.createElement('canvas');
  if (!fogShapeJoined) fogShapeJoined = document.createElement('canvas');
  fogShapeJoined.width = w + pad * 2;
  fogShapeJoined.height = h + pad * 2;
  // nine copies joined before blur so edges wrap cleanly with zero seam valleys
  const jctx = fogShapeJoined.getContext('2d')!;
  jctx.clearRect(0, 0, fogShapeJoined.width, fogShapeJoined.height);
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) jctx.drawImage(explored, pad + i * w, pad + j * h);
  }
  // Wide silky Gaussian feather so coastlines dissolve gently into sea mist
  fogShape.width = w + pad * 2;
  fogShape.height = h + pad * 2;
  const ctx = fogShape.getContext('2d')!;
  ctx.clearRect(0, 0, fogShape.width, fogShape.height);
  ctx.filter = 'blur(18px)';
  ctx.drawImage(fogShapeJoined, 0, 0);
  ctx.filter = 'none';
  // flat white: only the alpha is read
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, fogShape.width, fogShape.height);
  ctx.globalCompositeOperation = 'source-over';
  // crop back to the mask square
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  out.getContext('2d')!.drawImage(fogShape, pad, pad, w, h, 0, 0, w, h);
  const span = (explored as HTMLCanvasElement & { worldSpan?: number }).worldSpan;
  (out as HTMLCanvasElement & { worldSpan?: number }).worldSpan = span;
  return out;
}

interface FogSlotCache {
  layer: HTMLCanvasElement;
  pat1: CanvasPattern | null;
  pat2: CanvasPattern | null;
  patCtx: CanvasRenderingContext2D | null;
}

const fogSlotCaches = new Map<string, FogSlotCache>();

function getFogSlot(slot: string): FogSlotCache {
  let entry = fogSlotCaches.get(slot);
  if (!entry) {
    entry = {
      layer: document.createElement('canvas'),
      pat1: null,
      pat2: null,
      patCtx: null,
    };
    fogSlotCaches.set(slot, entry);
  }
  return entry;
}

/**
 * Airy Tsurumi-inspired coastal sea mist layer built for a whole view at once.
 * Uses isolated per-slot offscreen buffers (`world` vs `mini`) and a single
 * clipped `destination-in` pass (zero double-inversion scratch canvas) for
 * locked 60fps panning.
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
    /** animated cloud drift offset in screen px */
    driftX?: number;
    driftY?: number;
    /** resolution scale (defaults to 0.28 for silky, light, 60fps mist) */
    resScale?: number;
    /** cache key version for the explored fog mask */
    maskVersion?: number;
    /** isolated buffer slot so multiple maps never thrash shared canvases */
    slot?: 'world' | 'mini';
  },
): HTMLCanvasElement {
  const rs = opts.resScale ?? 0.28;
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
    cache.pat1 = ctx.createPattern(bakeCloudTile(), 'repeat');
    cache.pat2 = ctx.createPattern(bakeCloudWispsTile(), 'repeat');
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, fw, fh);
  ctx.globalCompositeOperation = 'source-over';

  const dx = (opts.driftX ?? 0) * rs;
  const dy = (opts.driftY ?? 0) * rs;
  const ox = opts.originX * rs;
  const oy = opts.originY * rs;

  // Light, translucent coastal mist veil so unexplored seas stay airy & luminous
  ctx.fillStyle = 'rgba(186, 212, 232, 0.34)';
  ctx.fillRect(0, 0, fw, fh);

  // Layer 1: soft moonlit-silver mist banks gliding gently across unexplored waters
  if (cache.pat1) {
    const s = opts.tileScale * 1.18 * rs;
    ctx.save();
    ctx.globalAlpha = 0.42;
    cache.pat1.setTransform?.(new DOMMatrix([s, 0, 0, s, ox + dx * 0.85, oy + dy * 0.65]));
    ctx.fillStyle = cache.pat1;
    ctx.fillRect(0, 0, fw, fh);
    ctx.restore();
  }

  // Layer 2: counter-drifting gossamer vapor ribbons for graceful flowing depth
  if (cache.pat2) {
    const s2 = opts.tileScale * 1.38 * rs;
    ctx.save();
    ctx.globalAlpha = 0.34;
    cache.pat2.setTransform?.(
      new DOMMatrix([s2, 0, 0, s2, ox - dx * 1.25 + 110 * rs, oy + dy * 1.35 + 64 * rs]),
    );
    ctx.fillStyle = cache.pat2;
    ctx.fillRect(0, 0, fw, fh);
    ctx.restore();
  }

  // Single clipped destination-in pass: keeps mist outside maskRect untouched and
  // feathers cleanly across explored coastlines with zero scratch buffer overhead.
  const r = opts.maskRect;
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
let worldMistPat1: CanvasPattern | null = null;
let worldMistPat2: CanvasPattern | null = null;

/**
 * Renders an exact integer-period seamless drifting coastal mist tile in world
 * space (so tiling it outside the explored world bounds has ZERO seams) AND its
 * fog-of-war masked center sheet. Because both live in compact world-space
 * canvases (320×320), panning and zooming WorldMap require ZERO per-frame fog
 * rasterization — just GPU drawImage blits at locked 60-120fps.
 */
export function paintWorldMistPair(
  bakedFogMask: HTMLCanvasElement,
  tSec: number,
  size = 320,
): { masked: HTMLCanvasElement; tile: HTMLCanvasElement } {
  if (!worldMistTileCanvas || worldMistTileCanvas.width !== size || worldMistTileCanvas.height !== size) {
    worldMistTileCanvas = document.createElement('canvas');
    worldMistTileCanvas.width = size;
    worldMistTileCanvas.height = size;
    worldMistTileCtx = worldMistTileCanvas.getContext('2d')!;
    worldMistPat1 = worldMistTileCtx.createPattern(bakeCloudTile(), 'repeat');
    worldMistPat2 = worldMistTileCtx.createPattern(bakeCloudWispsTile(), 'repeat');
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

  // Airy translucent sea mist veil
  tctx.fillStyle = 'rgba(186, 212, 232, 0.34)';
  tctx.fillRect(0, 0, size, size);

  const dx = tSec * 7.2;
  const dy = tSec * 2.5 + Math.sin(tSec * 0.35) * 1.8;

  // Exact integer periods of the 512×512 seamless tiles -> 100% seamless tiling across all 4 edges!
  if (worldMistPat1) {
    const s1 = size / 512; // 1× exact repeat per tile
    tctx.save();
    tctx.globalAlpha = 0.44;
    worldMistPat1.setTransform?.(new DOMMatrix([s1, 0, 0, s1, dx, dy]));
    tctx.fillStyle = worldMistPat1;
    tctx.fillRect(0, 0, size, size);
    tctx.restore();
  }

  if (worldMistPat2) {
    const s2 = size / 1024; // 2× exact repeats per tile
    tctx.save();
    tctx.globalAlpha = 0.34;
    worldMistPat2.setTransform?.(new DOMMatrix([s2, 0, 0, s2, -dx * 1.3 + 48, dy * 1.25 + 28]));
    tctx.fillStyle = worldMistPat2;
    tctx.fillRect(0, 0, size, size);
    tctx.restore();
  }

  // Copy seamless mist tile into center sheet and feather-mask to unexplored waters
  const mctx = worldMistCtx!;
  mctx.setTransform(1, 0, 0, 1, 0, 0);
  mctx.clearRect(0, 0, size, size);
  mctx.globalCompositeOperation = 'source-over';
  mctx.drawImage(worldMistTileCanvas, 0, 0);
  mctx.globalCompositeOperation = 'destination-in';
  mctx.imageSmoothingEnabled = true;
  mctx.drawImage(bakedFogMask, 0, 0, size, size);
  mctx.globalCompositeOperation = 'source-over';

  return { masked: worldMistCanvas, tile: worldMistTileCanvas };
}

export function paintWorldMist(
  bakedFogMask: HTMLCanvasElement,
  tSec: number,
  size = 320,
): HTMLCanvasElement {
  return paintWorldMistPair(bakedFogMask, tSec, size).masked;
}

/** Helper: wraps a 512×512 painted work canvas into a 3×3 padded sheet, applies blur
 *  on the full padded canvas FIRST, and only THEN crops the seamless center 512×512 tile.
 *  This prevents Chromium's blur-on-cropped-drawImage edge darkening that causes grid seams. */
function blurSeamlessTile(work: HTMLCanvasElement, blurPx: number): HTMLCanvasElement {
  const size = work.width;
  const pad = Math.max(48, Math.ceil(blurPx * 3.5));
  const full = size + pad * 2;

  const tiled = document.createElement('canvas');
  tiled.width = full;
  tiled.height = full;
  const tctx = tiled.getContext('2d')!;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      tctx.drawImage(work, pad + i * size, pad + j * size);
    }
  }

  const blurred = document.createElement('canvas');
  blurred.width = full;
  blurred.height = full;
  const bctx = blurred.getContext('2d')!;
  bctx.filter = `blur(${blurPx}px)`;
  bctx.drawImage(tiled, 0, 0);
  bctx.filter = 'none';

  const out = document.createElement('canvas');
  out.width = size;
  out.height = size;
  out.getContext('2d')!.drawImage(blurred, pad, pad, size, size, 0, 0, size, size);
  return out;
}

/**
 * Seamless 512×512 Tsurumi Island billowing mist banks: layered moonlit-silver
 * clouds, cool slate-blue hollows, and subtle lavender-grey vapor swells baked once
 * with organic painterly softness and mathematically seamless edges.
 */
let cloudTile: HTMLCanvasElement | null = null;
export function bakeCloudTile(): HTMLCanvasElement {
  if (cloudTile) return cloudTile;
  const size = 512;
  const work = document.createElement('canvas');
  work.width = size;
  work.height = size;
  const wctx = work.getContext('2d')!;

  seed = 41;

  // 1. Gentle airy slate-blue mist hollows for subtle depth without heavy smog
  for (let i = 0; i < 12; i++) {
    const cx = rnd() * size;
    const cy = rnd() * size;
    const rx = 92 + rnd() * 96;
    const ry = 46 + rnd() * 56;
    const tilt = (rnd() - 0.5) * 0.9;
    const alpha = 0.09 + rnd() * 0.08;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        wctx.save();
        wctx.translate(cx + ox, cy + oy);
        wctx.rotate(tilt);
        wctx.scale(1, ry / rx);
        const g = wctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
        g.addColorStop(0, `rgba(132, 156, 186, ${alpha.toFixed(2)})`);
        g.addColorStop(0.55, `rgba(156, 178, 206, ${(alpha * 0.45).toFixed(2)})`);
        g.addColorStop(1, 'rgba(156, 178, 206, 0)');
        wctx.fillStyle = g;
        wctx.beginPath();
        wctx.arc(0, 0, rx, 0, Math.PI * 2);
        wctx.fill();
        wctx.restore();
      }
    }
  }

  // 2. Painterly airy moonlit-silver sea mist banks
  for (let i = 0; i < 18; i++) {
    const cx = rnd() * size;
    const cy = rnd() * size;
    const len = 100 + rnd() * 140;
    const width = 28 + rnd() * 32;
    const ang = -0.35 + rnd() * 0.7;
    const curl = (rnd() - 0.5) * 82;
    const bright = 0.28 + rnd() * 0.24;
    const tone = i % 3 === 0 ? [232, 240, 250] : [244, 249, 255];

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const sx = cx + ox - Math.cos(ang) * len * 0.5;
        const sy = cy + oy - Math.sin(ang) * len * 0.5;
        const ex = cx + ox + Math.cos(ang) * len * 0.5;
        const ey = cy + oy + Math.sin(ang) * len * 0.5;
        const mx = cx + ox - Math.sin(ang) * curl;
        const my = cy + oy + Math.cos(ang) * curl;

        wctx.save();
        wctx.lineCap = 'round';
        wctx.lineWidth = width;
        wctx.strokeStyle = `rgba(${tone[0]}, ${tone[1]}, ${tone[2]}, ${(bright * 0.44).toFixed(2)})`;
        wctx.beginPath();
        wctx.moveTo(sx, sy);
        wctx.quadraticCurveTo(mx, my, ex, ey);
        wctx.stroke();

        // Luminous moonlit silver crest along the mist swell
        wctx.lineWidth = width * 0.4;
        wctx.strokeStyle = `rgba(250, 253, 255, ${(bright * 0.62).toFixed(2)})`;
        wctx.beginPath();
        wctx.moveTo(sx, sy - 4);
        wctx.quadraticCurveTo(mx, my - 6, ex, ey - 4);
        wctx.stroke();
        wctx.restore();
      }
    }
  }

  cloudTile = blurSeamlessTile(work, 14);
  return cloudTile;
}

/**
 * Seamless 512×512 layer of sweeping Tsurumi Island S-curved vapor currents and
 * curling ghostly mist tendrils that flow smoothly across the fog banks.
 */
let cloudWispsTile: HTMLCanvasElement | null = null;
export function bakeCloudWispsTile(): HTMLCanvasElement {
  if (cloudWispsTile) return cloudWispsTile;
  const size = 512;
  const work = document.createElement('canvas');
  work.width = size;
  work.height = size;
  const wctx = work.getContext('2d')!;

  seed = 127;

  // Flowing S-shaped gossamer mist streams
  for (let i = 0; i < 20; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const span = 125 + rnd() * 145;
    const amp = 22 + rnd() * 34;
    const thick = 9 + rnd() * 14;
    const tilt = -0.3 + rnd() * 0.56;
    const alpha = 0.24 + rnd() * 0.28;
    const isLavender = i % 3 === 1;
    const col = isLavender ? '214, 224, 244' : '244, 249, 255';

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        wctx.save();
        wctx.translate(x + ox, y + oy);
        wctx.rotate(tilt);
        wctx.lineCap = 'round';
        wctx.lineWidth = thick;
        wctx.strokeStyle = `rgba(${col}, ${alpha.toFixed(2)})`;
        wctx.beginPath();
        wctx.moveTo(-span * 0.5, 0);
        wctx.bezierCurveTo(-span * 0.18, -amp, span * 0.18, amp, span * 0.5, 0);
        wctx.stroke();

        // Delicate glowing silk filament inside the stream
        wctx.lineWidth = thick * 0.34;
        wctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.88).toFixed(2)})`;
        wctx.beginPath();
        wctx.moveTo(-span * 0.42, -2);
        wctx.bezierCurveTo(-span * 0.16, -amp * 0.9, span * 0.16, amp * 0.9, span * 0.42, -2);
        wctx.stroke();
        wctx.restore();
      }
    }
  }

  // Subtle curling vortex eddies inspired by Tsurumi's iconic spiraling sea fog
  for (let i = 0; i < 7; i++) {
    const cx = rnd() * size;
    const cy = rnd() * size;
    const r0 = 16 + rnd() * 22;
    const r1 = r0 + 28 + rnd() * 24;
    const startA = rnd() * Math.PI * 2;
    const dir = i % 2 === 0 ? 1 : -1;
    const alpha = 0.26 + rnd() * 0.2;

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        wctx.save();
        wctx.translate(cx + ox, cy + oy);
        wctx.lineCap = 'round';
        wctx.lineWidth = 9 + (i % 3) * 3;
        wctx.strokeStyle = `rgba(234, 242, 254, ${alpha.toFixed(2)})`;
        wctx.beginPath();
        const steps = 20;
        for (let s = 0; s <= steps; s++) {
          const u = s / steps;
          const a = startA + dir * u * Math.PI * 1.55;
          const rr = r0 + (r1 - r0) * u;
          const px = Math.cos(a) * rr * 1.2;
          const py = Math.sin(a) * rr * 0.78;
          if (s === 0) wctx.moveTo(px, py);
          else wctx.lineTo(px, py);
        }
        wctx.stroke();
        wctx.restore();
      }
    }
  }

  cloudWispsTile = blurSeamlessTile(work, 8);
  return cloudWispsTile;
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
