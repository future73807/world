import { useEffect, useMemo, useRef, useState } from 'react';
import { bakeFog, getPlayerArrowSprite, paintWorldMistPair } from '../lib/mapArt';
import {
  clampMapCenter,
  computeInitialZoom,
  computeMapEnvelope,
  computeZoomMin,
  MAP_ZOOM_MAX,
  pxPerBu,
} from '../lib/worldMapMath';
import { mapPainter } from '../game/terrain';
import { IslandField, TILE, tileOf } from '../game/world';
import { IconClose, IconCreateMode } from './icons';
import type { TileGrid } from './Hud';

/** The part of the world the player has seen, as a rectangle in BU. */
export interface ExploredBounds {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

interface WorldMapProps {
  /** height field, used to bake high-zoom detail sheets on demand */
  field: IslandField | null;
  /** already-baked world terrain canvas from Game so the map appears instantaneously */
  baseMap?: HTMLCanvasElement | null;
  baseSpan?: number;
  fog: HTMLCanvasElement | null;
  fogSpan: number;
  fogVersion: number;
  /** the seen part of the world */
  bounds: ExploredBounds | null;
  px: number;
  pz: number;
  yaw: number;
  /** the tile being generated right now, if any */
  grid?: TileGrid;
  /** called when the user clicks any open-water spot while Create Mode is active */
  onCreateAt?: (tx: number, tz: number) => void;
  onClose: () => void;
}

interface Sheet {
  cx: number;
  cz: number;
  span: number;
  canvas: HTMLCanvasElement;
  done: boolean;
}

const BAKE_PX = 512;
const BAKE_ROWS = 48;
const MIST_WORLD_PX = 320;
const MIST_DRIFT_MS = 64; // ~15Hz soft world-space cloud drift when idle; ZERO raster work during drag

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Full-screen interactive world map:
 * - Zero-jank 60-120fps panning: world-space cached mist + opaque 2D canvas = 3 GPU blits/frame during drag
 * - Default drag-only navigation; bottom-right toggle enables Create Mode (click open ocean to sculpt new islands)
 * - Symmetrically bounded horizontal & vertical panning anchored to the explored continent
 */
export function WorldMap({
  field, baseMap, baseSpan, fog, fogSpan, fogVersion, bounds, px, pz, yaw, grid, onCreateAt, onClose,
}: WorldMapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const rectRef = useRef<{ left: number; top: number; width: number; height: number }>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  });

  const fogRef = useRef<{ version: number; canvas: HTMLCanvasElement } | null>(null);
  const mistCacheRef = useRef<{
    masked: HTMLCanvasElement | null;
    tile: HTMLCanvasElement | null;
    fVer: number;
    lastTime: number;
  }>({
    masked: null,
    tile: null,
    fVer: -1,
    lastTime: 0,
  });
  const sheetRef = useRef<Sheet | null>(null);
  const baseRef = useRef<Sheet | null>(null);
  const oceanColorRef = useRef<{ src: HTMLCanvasElement | null; color: string }>({
    src: null,
    color: 'rgb(52, 134, 210)',
  });
  const bakeGen = useRef(0);
  const bakeTimer = useRef(0);

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [dragging, setDragging] = useState(false);
  const [createMode, setCreateMode] = useState(false);
  const [hoverWater, setHoverWater] = useState<{ tx: number; tz: number } | null>(null);

  const createModeRef = useRef(false);
  createModeRef.current = createMode;

  // Ref-driven camera state for butter-smooth panning & zooming (zero React re-renders during drag)
  const viewRef = useRef({ cx: 0, cz: 0, zoom: 1, placed: false });
  const lastAttrRef = useRef({ cx: NaN, cz: NaN, zoom: NaN });
  const hoverTileRef = useRef<{ tx: number; tz: number } | null>(null);
  const propsRef = useRef({ field, baseMap, baseSpan, fog, fogSpan, fogVersion, px, pz, yaw, grid });
  propsRef.current = { field, baseMap, baseSpan, fog, fogSpan, fogVersion, px, pz, yaw, grid };

  const gesture = useRef<{ x: number; y: number; cx: number; cz: number; moved: boolean } | null>(null);
  const pinch = useRef<{ dist: number; zoom: number; mx: number; my: number; cx: number; cz: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  const env = useMemo(() => computeMapEnvelope(bounds), [bounds]);

  const sizeRef = useRef(size);
  sizeRef.current = size;
  const envRef = useRef(env);
  envRef.current = env;

  /** Schedules a background terrain sheet bake whenever zoomed in outside the cached sheet. */
  const scheduleBake = (delayMs = 260) => {
    const f = propsRef.current.field;
    const { w, h } = sizeRef.current;
    if (!f || w === 0 || h === 0) return;
    if (gesture.current || pinch.current) return;

    const v = viewRef.current;
    const scale = pxPerBu(w, h, v.zoom);
    // baseMap (512px) already looks crisp at normal zoom; only bake zoomed-in detail sheets
    if (scale <= 2.35 && propsRef.current.baseMap) return;
    const vw = w / scale;
    const vh = h / scale;
    const need = Math.max(vw, vh);
    const cur = sheetRef.current;
    const covers =
      !!cur &&
      cur.span >= vw &&
      cur.span >= vh &&
      Math.abs(cur.cx - v.cx) <= (cur.span - vw) / 2 &&
      Math.abs(cur.cz - v.cz) <= (cur.span - vh) / 2;
    if (covers && cur!.span <= need * 2.15) return;

    window.clearTimeout(bakeTimer.current);
    bakeTimer.current = window.setTimeout(() => {
      if (gesture.current || pinch.current) return;
      const gen = ++bakeGen.current;
      const span = Math.max(50, need * 1.65);
      const painter = mapPainter(f, BAKE_PX, span, v.cx, v.cz, true);
      const next: Sheet = { cx: v.cx, cz: v.cz, span, canvas: painter.canvas, done: false };
      sheetRef.current = next;

      const slice = () => {
        if (gen !== bakeGen.current) return;
        if (gesture.current || pinch.current) {
          window.setTimeout(slice, 48);
          return;
        }
        if (painter.step(BAKE_ROWS)) {
          painter.finish();
          next.done = true;
          baseRef.current = next;
          return;
        }
        window.setTimeout(slice, 10);
      };
      slice();
    }, delayMs);
  };

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measure = () => {
      const r = wrap.getBoundingClientRect();
      rectRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
      setSize({ w: Math.round(r.width), h: Math.round(r.height) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);

    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault();
      const rect = rectRef.current;
      if (rect.width <= 0 || rect.height <= 0) return;
      const curEnv = envRef.current;
      const zMin = computeZoomMin(rect.width, rect.height, curEnv);
      const curZ = viewRef.current.zoom;
      const nextZ = clamp(curZ * Math.exp(-e.deltaY * 0.0015), zMin, MAP_ZOOM_MAX);
      const was = pxPerBu(rect.width, rect.height, curZ);
      const nowScale = pxPerBu(rect.width, rect.height, nextZ);
      const ox = e.clientX - rect.left - rect.width * 0.5;
      const oy = e.clientY - rect.top - rect.height * 0.5;
      const cl = clampMapCenter(
        viewRef.current.cx + ox * (1 / was - 1 / nowScale),
        viewRef.current.cz + oy * (1 / was - 1 / nowScale),
        nextZ,
        rect.width,
        rect.height,
        curEnv,
      );
      viewRef.current.zoom = nextZ;
      viewRef.current.cx = cl.cx;
      viewRef.current.cz = cl.cz;
      scheduleBake(260);
    };
    wrap.addEventListener('wheel', onWheelNative, { passive: false });
    return () => {
      ro.disconnect();
      wrap.removeEventListener('wheel', onWheelNative);
    };
  }, []);

  // Initialize framing once container size is known
  useEffect(() => {
    if (size.w === 0 || size.h === 0) return;
    const zMin = computeZoomMin(size.w, size.h, env);
    if (!viewRef.current.placed) {
      viewRef.current.placed = true;
      viewRef.current.zoom = computeInitialZoom(size.w, size.h, env);
      viewRef.current.cx = env.cx;
      viewRef.current.cz = env.cz;
    } else {
      viewRef.current.zoom = clamp(viewRef.current.zoom, zMin, MAP_ZOOM_MAX);
      const cl = clampMapCenter(viewRef.current.cx, viewRef.current.cz, viewRef.current.zoom, size.w, size.h, env);
      viewRef.current.cx = cl.cx;
      viewRef.current.cz = cl.cz;
    }
    scheduleBake(150);
  }, [size.w, size.h, env, fogVersion]);

  useEffect(() => {
    return () => {
      bakeGen.current++;
      window.clearTimeout(bakeTimer.current);
    };
  }, []);

  // Ultra-lightweight 60-120fps render loop: 3 GPU drawImage blits per drag frame
  useEffect(() => {
    let raf = 0;
    const arrowSprite = getPlayerArrowSprite(25);
    const arrowHalf = arrowSprite.width * 0.5;

    const render = (now: number) => {
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      const { w, h } = sizeRef.current;
      if (canvas && w > 0 && h > 0) {
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
          ctxRef.current = canvas.getContext('2d', { alpha: false });
        }
        const ctx = ctxRef.current ?? (ctxRef.current = canvas.getContext('2d', { alpha: false }));
        if (!ctx) {
          raf = requestAnimationFrame(render);
          return;
        }

        const { baseMap: bMap, baseSpan: bSp, fog: fg, fogSpan: fSp, fogVersion: fVer, px: playerX, pz: playerZ, yaw: playerYaw, grid: grd } = propsRef.current;
        const v = viewRef.current;
        const scale = pxPerBu(w, h, v.zoom);
        const toX = (x: number) => w * 0.5 + (x - v.cx) * scale;
        const toY = (z: number) => h * 0.5 + (z - v.cz) * scale;
        const tSec = now * 0.001;

        // Only update camera dataset attributes when values actually change
        const la = lastAttrRef.current;
        if (wrap && (Math.abs(la.cx - v.cx) > 0.05 || Math.abs(la.cz - v.cz) > 0.05 || Math.abs(la.zoom - v.zoom) > 0.0005)) {
          la.cx = v.cx;
          la.cz = v.cz;
          la.zoom = v.zoom;
          wrap.dataset.cx = v.cx.toFixed(1);
          wrap.dataset.cz = v.cz.toFixed(1);
          wrap.dataset.zoom = v.zoom.toFixed(3);
        }

        // Match ocean backdrop seamlessly to baseMap's deep-ocean edge pixel (zero seam)
        if (bMap && oceanColorRef.current.src !== bMap) {
          try {
            const p = bMap.getContext('2d')?.getImageData(2, 2, 1, 1).data;
            if (p && p[3] > 200) {
              oceanColorRef.current.src = bMap;
              oceanColorRef.current.color = `rgb(${p[0]}, ${p[1]}, ${p[2]})`;
            }
          } catch {
            oceanColorRef.current.src = bMap;
          }
        }
        ctx.fillStyle = oceanColorRef.current.color;
        ctx.fillRect(0, 0, w, h);

        // 1. Pre-baked world terrain blit (+ zoomed detail sheet if baked)
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'low';
        if (bMap) {
          const span = (bMap as HTMLCanvasElement & { worldSpan?: number }).worldSpan ?? bSp ?? fSp;
          const half = span * 0.5;
          ctx.drawImage(bMap, toX(-half), toY(-half), span * scale, span * scale);
        }
        if (scale > 2.2) {
          for (const sh of [baseRef.current, sheetRef.current]) {
            if (!sh || !sh.done) continue;
            const half = sh.span * 0.5;
            ctx.drawImage(sh.canvas, toX(sh.cx - half), toY(sh.cz - half), sh.span * scale, sh.span * scale);
          }
        }

        // 2. Full-viewport seamless world-space coastal mist (GPU drawImage blits — ZERO raster work during drag!)
        if (fg) {
          if (!fogRef.current || fogRef.current.version !== fVer) {
            fogRef.current = { version: fVer, canvas: bakeFog(fg) };
          }
          const f = fogRef.current.canvas;
          const fSpan = (f as HTMLCanvasElement & { worldSpan?: number }).worldSpan ?? fSp;
          const mc = mistCacheRef.current;
          const isInteracting = !!(gesture.current || pinch.current);
          const needsRefresh =
            !mc.masked ||
            !mc.tile ||
            mc.fVer !== fVer ||
            (!isInteracting && now - mc.lastTime >= MIST_DRIFT_MS);

          if (needsRefresh) {
            const pair = paintWorldMistPair(f, tSec, MIST_WORLD_PX);
            mc.masked = pair.masked;
            mc.tile = pair.tile;
            mc.fVer = fVer;
            mc.lastTime = now;
          }

          const mx = toX(-fSpan * 0.5);
          const my = toY(-fSpan * 0.5);
          const mw = Math.max(1, fSpan * scale);
          if (mc.masked && mc.tile) {
            // Tile the mathematically seamless unmasked mist across ALL visible outer cells so mist covers 100% of screen
            const ix0 = Math.floor(-mx / mw);
            const ix1 = Math.floor((w - mx) / mw);
            const iy0 = Math.floor(-my / mw);
            const iy1 = Math.floor((h - my) / mw);
            for (let iy = iy0; iy <= iy1; iy++) {
              const y0 = Math.round(my + iy * mw);
              const y1 = Math.round(my + (iy + 1) * mw);
              const th = y1 - y0;
              if (th <= 0) continue;
              for (let ix = ix0; ix <= ix1; ix++) {
                const x0 = Math.round(mx + ix * mw);
                const x1 = Math.round(mx + (ix + 1) * mw);
                const tw = x1 - x0;
                if (tw <= 0) continue;
                const src = ix === 0 && iy === 0 ? mc.masked : mc.tile;
                ctx.drawImage(src, x0, y0, tw, th);
              }
            }
          }
        }

        // Hovered open-water creation reticle (ONLY shown when Create Mode is active)
        const hTile = createModeRef.current ? hoverTileRef.current : null;
        if (hTile && !grd?.gen) {
          const cell = TILE * scale;
          const sx = toX(hTile.tx * TILE - TILE * 0.5);
          const sy = toY(hTile.tz * TILE - TILE * 0.5);
          const rad = Math.min(14, cell * 0.14);
          ctx.save();
          ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
          ctx.beginPath();
          ctx.roundRect(sx, sy, cell, cell, rad);
          ctx.fill();
          ctx.setLineDash([8, 6]);
          ctx.lineDashOffset = -tSec * 16;
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
          ctx.stroke();
          ctx.restore();
        }

        // Generating tile pulse highlight
        if (grd?.gen) {
          const cell = TILE * scale;
          const sx = toX(grd.gen.x * TILE - TILE * 0.5);
          const sy = toY(grd.gen.z * TILE - TILE * 0.5);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
          ctx.beginPath();
          ctx.roundRect(sx, sy, cell, cell, Math.min(14, cell * 0.12));
          ctx.fill();
          ctx.lineWidth = 2.6;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.98)';
          ctx.stroke();
        }

        // 3. Player position arrow (single cached sprite blit)
        ctx.save();
        ctx.translate(toX(playerX), toY(playerZ));
        ctx.rotate(-playerYaw);
        ctx.drawImage(arrowSprite, -arrowHalf, -arrowHalf);
        ctx.restore();
      }
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, []);

  /** Converts screen client coordinates into world (wx, wz) using cached rect (zero reflow). */
  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = rectRef.current;
    const scale = pxPerBu(rect.width, rect.height, viewRef.current.zoom);
    return {
      wx: viewRef.current.cx + (clientX - rect.left - rect.width * 0.5) / scale,
      wz: viewRef.current.cz + (clientY - rect.top - rect.height * 0.5) / scale,
    };
  };

  /** Checks if a world point sits over open water where a new region may be created. */
  const waterTileAt = (wx: number, wz: number): { tx: number; tz: number } | null => {
    const f = propsRef.current.field;
    if (!f) return null;
    if (f.height(wx, wz) >= -0.2) return null;
    const [tx, tz] = tileOf(wx, wz);
    const existing = f.get(tx, tz);
    if (existing && existing.biome !== 'ocean' && existing.land >= 0.45) return null;
    return { tx, tz };
  };

  const track = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [a, b] = [...pointers.current.values()];
    if (a && b) {
      gesture.current = null;
      pinch.current = {
        dist: Math.hypot(b.x - a.x, b.y - a.y) || 1,
        zoom: viewRef.current.zoom,
        mx: (a.x + b.x) * 0.5,
        my: (a.y + b.y) * 0.5,
        cx: viewRef.current.cx,
        cz: viewRef.current.cz,
      };
      return;
    }
    gesture.current = { x: e.clientX, y: e.clientY, cx: viewRef.current.cx, cz: viewRef.current.cz, moved: false };
    hoverTileRef.current = null;
    setDragging(true);
  };

  const toggleCreateMode = () => {
    setCreateMode((prev) => {
      const next = !prev;
      if (!next) {
        hoverTileRef.current = null;
        setHoverWater(null);
      }
      return next;
    });
  };

  return (
    <div className="map-page">
      <div
        className={`map-sheet ${dragging ? 'dragging' : createMode && hoverWater ? 'can-create' : createMode ? 'create-mode' : ''}`}
        data-testid="world-map-sheet"
        data-create-mode={createMode ? 'on' : 'off'}
        ref={wrapRef}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          track(e);
        }}
        onPointerMove={(e) => {
          const rect = rectRef.current;
          if (rect.width <= 0 || rect.height <= 0) return;
          const curEnv = envRef.current;
          const zMin = computeZoomMin(rect.width, rect.height, curEnv);

          if (pinch.current) {
            pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            const [a, b] = [...pointers.current.values()];
            const p = pinch.current;
            if (!a || !b || !p) return;
            const z = clamp(p.zoom * (Math.hypot(b.x - a.x, b.y - a.y) / p.dist), zMin, MAP_ZOOM_MAX);
            const was = pxPerBu(rect.width, rect.height, p.zoom);
            const nowScale = pxPerBu(rect.width, rect.height, z);
            const wx = p.cx + (p.mx - rect.left - rect.width * 0.5) / was;
            const wz = p.cz + (p.my - rect.top - rect.height * 0.5) / was;
            const cl = clampMapCenter(
              wx - ((a.x + b.x) * 0.5 - rect.left - rect.width * 0.5) / nowScale,
              wz - ((a.y + b.y) * 0.5 - rect.top - rect.height * 0.5) / nowScale,
              z,
              rect.width,
              rect.height,
              curEnv,
            );
            viewRef.current.zoom = z;
            viewRef.current.cx = cl.cx;
            viewRef.current.cz = cl.cz;
            return;
          }

          const d = gesture.current;
          if (d) {
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
            if (d.moved) {
              const scale = pxPerBu(rect.width, rect.height, viewRef.current.zoom);
              const cl = clampMapCenter(
                d.cx - dx / scale,
                d.cz - dy / scale,
                viewRef.current.zoom,
                rect.width,
                rect.height,
                curEnv,
              );
              viewRef.current.cx = cl.cx;
              viewRef.current.cz = cl.cz;
            }
            return;
          }

          // Only run open-water hit-testing when Create Mode is explicitly active
          if (!createModeRef.current) return;
          const { wx, wz } = screenToWorld(e.clientX, e.clientY);
          const wt = waterTileAt(wx, wz);
          const prev = hoverTileRef.current;
          hoverTileRef.current = wt;
          if ((prev?.tx ?? null) !== (wt?.tx ?? null) || (prev?.tz ?? null) !== (wt?.tz ?? null)) {
            setHoverWater(wt);
          }
        }}
        onPointerUp={(e) => {
          const d = gesture.current;
          const wasClick = d && !d.moved && pointers.current.size === 1;
          pointers.current.delete(e.pointerId);
          if (pointers.current.size < 2) pinch.current = null;
          if (pointers.current.size === 0) {
            gesture.current = null;
            setDragging(false);
            scheduleBake(260);
          }
          if (wasClick && createModeRef.current && onCreateAt) {
            const { wx, wz } = screenToWorld(e.clientX, e.clientY);
            const wt = waterTileAt(wx, wz);
            if (wt) onCreateAt(wt.tx, wt.tz);
          }
        }}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId);
          if (pointers.current.size < 2) pinch.current = null;
          if (pointers.current.size === 0) {
            gesture.current = null;
            setDragging(false);
            scheduleBake(260);
          }
        }}
        onPointerLeave={() => {
          if (hoverTileRef.current) {
            hoverTileRef.current = null;
            setHoverWater(null);
          }
        }}
      >
        <canvas ref={canvasRef} className="map-canvas" />
      </div>

      {/* Bottom-right Create Mode toggle button (default mode is pure drag/pan) */}
      {onCreateAt && (
        <button
          type="button"
          className={`map-create-btn ctl ${createMode ? 'active' : ''}`}
          aria-pressed={createMode}
          aria-label={createMode ? '退出创造模式' : '开启创造模式'}
          title={createMode ? '点击蓝色海域开拓新岛，再次点击退出创造模式' : '开启创造模式，点击蓝色海域开拓新岛'}
          onClick={toggleCreateMode}
        >
          <IconCreateMode size={17} />
          <span>创造模式</span>
        </button>
      )}

      <button className="close-btn map-close ctl" onClick={onClose} aria-label="关闭地图">
        <IconClose size={26} />
      </button>
    </div>
  );
}

