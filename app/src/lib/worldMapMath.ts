/**
 * Pure camera framing & symmetric pan-clamping math for the full-screen WorldMap.
 *
 * Ensures that horizontal (E/W) and vertical (N/S) dragging stop cleanly at the
 * exact same coastal sea rim around the explored continent across all aspect
 * ratios and zoom levels, and that both axes lock symmetrically at minimum zoom.
 */

export interface MapBounds {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface MapEnvelope {
  /** Center X of the explored continent (BU). */
  cx: number;
  /** Center Z of the explored continent (BU). */
  cz: number;
  /** Real half-width of explored content (BU). */
  contentHW: number;
  /** Real half-height of explored content (BU). */
  contentHH: number;
  /** Coastal sea rim outside the explored edge on every side (BU). */
  rim: number;
  /** Maximum pannable world half-width from cx (BU). */
  limitHW: number;
  /** Maximum pannable world half-height from cz (BU). */
  limitHH: number;
}

export const MAP_BASE_ZOOM = 142; // BU across the shorter viewport axis at zoom 1
export const MAP_ZOOM_MAX = 4.2;
const MIN_CONTENT_HALF = 72; // BU minimum half-extent for a single starter island
const MIN_RIM = 48; // BU coastal ocean rim (> half a 80-BU tile)
const MAX_RIM = 72; // BU cap so big continents don't accumulate huge blank fog margins
const ZOOM_MIN_SPAN = 28;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Screen pixels per world BU at the given viewport size and zoom level. */
export function pxPerBu(w: number, h: number, zoom: number): number {
  const shortSide = Math.max(1, Math.min(w, h));
  return shortSide / (MAP_BASE_ZOOM / zoom);
}

/** Computes the explored continent's tight symmetric navigation envelope. */
export function computeMapEnvelope(bounds: MapBounds | null): MapEnvelope {
  const b = bounds ?? {
    x0: -MIN_CONTENT_HALF,
    z0: -MIN_CONTENT_HALF,
    x1: MIN_CONTENT_HALF,
    z1: MIN_CONTENT_HALF,
  };
  const cx = (b.x0 + b.x1) * 0.5;
  const cz = (b.z0 + b.z1) * 0.5;
  const contentHW = Math.max((b.x1 - b.x0) * 0.5, MIN_CONTENT_HALF);
  const contentHH = Math.max((b.z1 - b.z0) * 0.5, MIN_CONTENT_HALF);
  const rim = clamp(Math.max(contentHW, contentHH) * 0.34, MIN_RIM, MAX_RIM);

  return {
    cx,
    cz,
    contentHW,
    contentHH,
    rim,
    limitHW: contentHW + rim,
    limitHH: contentHH + rim,
  };
}

/**
 * Minimum zoom that fits the entire explored envelope (both width and height)
 * comfortably inside the viewport so both axes lock symmetrically when fully zoomed out.
 */
export function computeZoomMin(w: number, h: number, env: MapEnvelope): number {
  const safeW = Math.max(1, w);
  const safeH = Math.max(1, h);
  const shortSide = Math.min(safeW, safeH);
  const reqW = Math.max(ZOOM_MIN_SPAN, env.limitHW * 2);
  const reqH = Math.max(ZOOM_MIN_SPAN, env.limitHH * 2);
  const fitW = (MAP_BASE_ZOOM * (safeW / shortSide)) / reqW;
  const fitH = (MAP_BASE_ZOOM * (safeH / shortSide)) / reqH;
  return Math.min(fitW, fitH);
}

/** Initial framing zoom: shows the explored continent generously with balanced room to pan. */
export function computeInitialZoom(w: number, h: number, env: MapEnvelope): number {
  const zMin = computeZoomMin(w, h, env);
  const safeW = Math.max(1, w);
  const safeH = Math.max(1, h);
  const shortSide = Math.min(safeW, safeH);
  // Frame ~1.18x the real continent span on the constraining axis for a crisp hero view
  const heroW = Math.max(ZOOM_MIN_SPAN, env.contentHW * 2 * 1.18);
  const heroH = Math.max(ZOOM_MIN_SPAN, env.contentHH * 2 * 1.18);
  const zHero = Math.min(
    (MAP_BASE_ZOOM * (safeW / shortSide)) / heroW,
    (MAP_BASE_ZOOM * (safeH / shortSide)) / heroH,
  );
  return clamp(zHero, zMin, 1.45);
}

/**
 * Maximum camera center travel (mx, mz) from (env.cx, env.cz) at a given viewport & zoom.
 *
 * Guarantees symmetric viewport-edge clamping: the visible screen stops at the exact
 * same coastal sea rim (`env.limitHW` / `env.limitHH`) on North, South, East, and West,
 * and both axes lock to 0 at minimum zoom.
 */
export function computePanLimits(
  zoom: number,
  w: number,
  h: number,
  env: MapEnvelope,
): { mx: number; mz: number } {
  const scale = pxPerBu(w, h, zoom);
  const vw = w / scale;
  const vh = h / scale;

  return {
    mx: Math.max(0, env.limitHW - vw * 0.5),
    mz: Math.max(0, env.limitHH - vh * 0.5),
  };
}

/** Clamps a desired world camera center (cx, cz) into valid symmetric map bounds. */
export function clampMapCenter(
  cx: number,
  cz: number,
  zoom: number,
  w: number,
  h: number,
  env: MapEnvelope,
): { cx: number; cz: number } {
  const { mx, mz } = computePanLimits(zoom, w, h, env);
  return {
    cx: clamp(cx, env.cx - mx, env.cx + mx),
    cz: clamp(cz, env.cz - mz, env.cz + mz),
  };
}
