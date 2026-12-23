import { useEffect, useRef } from 'react';
import { bakeFog, drawPlayerArrow, paintFogLayer, softCircleRim } from '../lib/mapArt';
import { TILE } from '../game/world';
import type { TileGrid } from './Hud';

interface MinimapProps {
  size: number;
  /** base terrain snapshot */
  source: HTMLCanvasElement | null;
  /** fog-of-war overlay: opaque mist outside explored areas */
  explored: HTMLCanvasElement | null;
  px: number;
  pz: number;
  yaw: number;
  /** regenerates the fog sprite; bump it when the mask changes */
  fogVersion: number;
  /** the tile E would open, and the one being generated */
  grid?: TileGrid;
  /** pause background redraws while full-screen overlays own the viewport */
  paused?: boolean;
}

const DISC_BU = 76; // world units shown from the centre to the rim
const CLOUD_PX = 512; // edge of the seamless cloud tile, before scaling

/**
 * Soft-edged circular minimap: matches the 3D terrain heightfield, features gently
 * drifting cloud fog over unexplored water, shows the rounded blue player arrow,
 * and fades smoothly into a silky circular feathered rim.
 */
export function Minimap({ size, source, explored, px, pz, yaw, fogVersion, grid, paused = false }: MinimapProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const fogRef = useRef<{ version: number; canvas: HTMLCanvasElement } | null>(null);
  const stateRef = useRef({ size, source, explored, px, pz, yaw, fogVersion, grid, paused });
  stateRef.current = { size, source, explored, px, pz, yaw, fogVersion, grid, paused };

  useEffect(() => {
    if (paused) return;
    let timer = 0;

    const draw = () => {
      const canvas = ref.current;
      if (!canvas || stateRef.current.paused) return;
      const { size: sSize, source: src, explored: exp, px: x, pz: z, yaw: yw, fogVersion: fv, grid: grd } = stateRef.current;
      const dpr = Math.min(devicePixelRatio, 2);
      const targetW = Math.round(sSize * dpr);
      if (canvas.width !== targetW || canvas.height !== targetW) {
        canvas.width = targetW;
        canvas.height = targetW;
      }
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, sSize, sSize);

      const discBu = DISC_BU * 2;
      const scalePx = sSize / discBu;
      const tSec = performance.now() / 1000;

      const rectOf = (spanBu: number) => ({
        x: sSize / 2 - x * scalePx + (-spanBu / 2) * scalePx,
        y: sSize / 2 - z * scalePx + (-spanBu / 2) * scalePx,
        w: spanBu * scalePx,
      });

      if (src) {
        const worldSpan = (src as HTMLCanvasElement & { worldSpan?: number }).worldSpan ?? 380;
        const srcSpan = src.width;
        const sw = (discBu / worldSpan) * srcSpan;
        const sx = srcSpan / 2 + (x / worldSpan) * srcSpan - sw / 2;
        const sy = srcSpan / 2 + (z / worldSpan) * srcSpan - sw / 2;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(src, sx, sy, sw, sw, 0, 0, sSize, sSize);

        if (exp) {
          if (!fogRef.current || fogRef.current.version !== fv) {
            fogRef.current = { version: fv, canvas: bakeFog(exp) };
          }
          const fog = fogRef.current.canvas;
          const fogSpan = (fog as HTMLCanvasElement & { worldSpan?: number }).worldSpan ?? 380;
          const r = rectOf(fogSpan);
          const tileScale = sSize / 480;
          const period = CLOUD_PX * tileScale;
          const layer = paintFogLayer(
            Math.round(sSize),
            Math.round(sSize),
            (c) => {
              c.imageSmoothingEnabled = true;
              c.drawImage(fog, r.x, r.y, r.w, r.w);
            },
            {
              tileScale,
              originX: (((sSize / 2 - x * scalePx) % period) + period) % period,
              originY: (((sSize / 2 - z * scalePx) % period) + period) % period,
              maskRect: { x: r.x, y: r.y, w: r.w, h: r.w },
              driftX: tSec * 11.0,
              driftY: tSec * 3.4,
              resScale: 1.0,
              maskVersion: fv,
              slot: 'mini',
            },
          );
          ctx.drawImage(layer, 0, 0, sSize, sSize);
        } else {
          ctx.fillStyle = 'rgba(232, 242, 246, 0.96)';
          ctx.fillRect(0, 0, sSize, sSize);
        }
      } else {
        ctx.fillStyle = 'rgba(218, 238, 246, 0.94)';
        ctx.fillRect(0, 0, sSize, sSize);
      }

      // Highlight the currently targeted or generating tile
      const aimed = grd?.frontier.find((f) => f.open);
      const mark = aimed ?? grd?.gen;
      if (mark) {
        const tx = (v: number) => sSize / 2 + (v - x) * scalePx;
        const tz = (v: number) => sSize / 2 + (v - z) * scalePx;
        const w = TILE * scalePx;
        const sx = tx(mark.x * TILE - TILE / 2);
        const sy = tz(mark.z * TILE - TILE / 2);
        const rad = Math.min(10, w * 0.16);
        ctx.beginPath();
        ctx.roundRect(sx, sy, w, w, rad);
        if (grd?.gen) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.26)';
          ctx.fill();
        }
        ctx.setLineDash([7, 6]);
        ctx.lineDashOffset = -tSec * 12;
        ctx.lineWidth = grd?.gen ? 2.4 : 1.7;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Player arrow centered on the disc
      ctx.save();
      ctx.translate(sSize / 2, sSize / 2);
      ctx.rotate(-yw);
      drawPlayerArrow(ctx, 21);
      ctx.restore();

      // Subtle inner luminous ring just inside the soft feather
      ctx.save();
      ctx.beginPath();
      ctx.arc(sSize / 2, sSize / 2, sSize * 0.445, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();

      // Apply silky soft-edged circular feather mask
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(softCircleRim(sSize), 0, 0, sSize, sSize);
      ctx.globalCompositeOperation = 'source-over';
    };

    draw();
    // Gentle 12Hz refresh keeps minimap clouds smoothly drifting at negligible CPU cost
    timer = window.setInterval(draw, 84);
    return () => window.clearInterval(timer);
  }, [paused]);

  return <canvas ref={ref} style={{ width: size, height: size }} />;
}

export { DISC_BU };
