/**
 * Fog of war on the maps: what opening a tile lets the player see of it.
 *
 * The mist on the map ends where the opened land ends — never on the straight
 * line of a tile border. Opening a tile reveals its dry ground and the water a
 * few paces around it, and the edge of that area wanders a few BU either way with
 * the noise of the land, so the map reads as a coastline under cloud and not as a
 * grid of squares.
 */
import { IslandField, TILE } from './world';

/** how far from the shore the map still shows clear water (BU) */
const SHORE_HALO = 15;
/** wide organic feather band where water melts smoothly into drifting clouds (BU) */
const SHORE_FEATHER = 18;
/** how far the ragged organic edge of the shore halo wanders either way (BU) */
const RAG = 9.0;
/** strip around the tile examined for coastline + soft sea halo (BU) */
const MARGIN = 44;
/** one cell of the reveal grid (BU) — bilinearly upsampled & blurred onto fog mask */
const CELL = 2;
const INF = 1e9;
const DIAG = Math.SQRT2 * CELL;

function smooth01(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

let sheet: HTMLCanvasElement | null = null;

/**
 * Clears the mist over a tile and its curving coastal waters on the fog mask `ctx`
 * (a `size` px square covering `span` BU, centred on the world origin).
 * Because visibility follows distance from actual dry ground with a wide feathered
 * noise edge (never clipped to square tile borders), the coastline melts naturally
 * into the drifting clouds.
 */
export function revealTile(field: IslandField, tile: { x: number; z: number }, ctx: CanvasRenderingContext2D, span: number, size: number): void {
  const x0 = tile.x * TILE - TILE / 2 - MARGIN;
  const z0 = tile.z * TILE - TILE / 2 - MARGIN;
  const n = Math.round((TILE + MARGIN * 2) / CELL);
  const total = n * n;
  const land = new Uint8Array(total);
  const shore = new Float32Array(total);

  for (let j = 0; j < n; j++) {
    const z = z0 + (j + 0.5) * CELL;
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = x0 + (i + 0.5) * CELL;
      if (field.height(x, z) >= 0.05) {
        land[k] = 1;
        shore[k] = 0;
      } else {
        shore[k] = INF;
      }
    }
  }

  // distance (BU) to nearest dry ground: two sweeps of a chamfer transform
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      if (!shore[k]) continue;
      let d = shore[k];
      if (i > 0) d = Math.min(d, shore[k - 1] + CELL);
      if (j > 0) {
        d = Math.min(d, shore[k - n] + CELL);
        if (i > 0) d = Math.min(d, shore[k - n - 1] + DIAG);
        if (i < n - 1) d = Math.min(d, shore[k - n + 1] + DIAG);
      }
      shore[k] = d;
    }
  }
  for (let j = n - 1; j >= 0; j--) {
    for (let i = n - 1; i >= 0; i--) {
      const k = j * n + i;
      let d = shore[k];
      if (i < n - 1) d = Math.min(d, shore[k + 1] + CELL);
      if (j < n - 1) {
        d = Math.min(d, shore[k + n] + CELL);
        if (i < n - 1) d = Math.min(d, shore[k + n + 1] + DIAG);
        if (i > 0) d = Math.min(d, shore[k + n - 1] + DIAG);
      }
      shore[k] = d;
    }
  }

  if (!sheet) sheet = document.createElement('canvas');
  sheet.width = n;
  sheet.height = n;
  const sctx = sheet.getContext('2d')!;
  const img = sctx.createImageData(n, n);
  for (let j = 0; j < n; j++) {
    const z = z0 + (j + 0.5) * CELL;
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      if (!land[k] && shore[k] > SHORE_HALO + RAG + SHORE_FEATHER) continue;
      const x = x0 + (i + 0.5) * CELL;
      const e = field.edgeNoise(x, z);
      const haloLimit = SHORE_HALO + e * RAG;
      const tShore = land[k] ? 1 : 1 - smooth01(haloLimit - 4, haloLimit + SHORE_FEATHER, shore[k]);
      const a = Math.round(tShore * 255);
      if (a > 0) img.data[k * 4 + 3] = a;
    }
  }
  sctx.putImageData(img, 0, 0);

  const toPx = (v: number) => (v / span + 0.5) * size;
  const w = ((n * CELL) / span) * size;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(sheet, toPx(x0), toPx(z0), w, w);
  ctx.restore();
}
