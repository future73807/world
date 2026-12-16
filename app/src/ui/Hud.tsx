import { useEffect, useRef } from 'react';
import { Minimap } from './Minimap';
import { IconGearGlyph, IconHelpGlyph, IconMapGlyph } from './icons';
import type { GenState } from '../game/Game';

/** Tile grid for the maps: which ungenerated tiles touch known land, and which one is being generated. */
export interface TileGrid {
  frontier: { x: number; z: number; open: boolean }[];
  gen: { x: number; z: number } | null;
}

interface HudProps {
  minimapSource: HTMLCanvasElement | null;
  exploredSource: HTMLCanvasElement | null;
  fogVersion: number;
  px: number;
  pz: number;
  cameraYaw: number;
  stamina: number;
  device: 'kbm' | 'touch';
  /** the slime is in water deep enough to swim in */
  inWater?: boolean;
  /** the eye is under the surface */
  underwater?: boolean;
  /** optional ref for rAF-driven smooth fade coordination (e.g. HelpBook open/close) */
  hudRef?: React.RefObject<HTMLDivElement | null>;
  /** true whenever a page owns the screen */
  hidden?: boolean;
  /** tile grid drawn on the minimap */
  grid?: TileGrid;
  /** state of a running region generation, or null */
  gen?: GenState | null;
  onOpenMap: () => void;
  onOpenHelp: () => void;
  onOpenSettings: () => void;
  onOpenGenerate: () => void;
  onGreetWildlife?: () => void;
  /** stamina bar click: a short dash */
  onDash: () => void;
  /** on-screen jump (touch) */
  onJump?: () => void;
  /** on-screen dive button (touch): held down = dive */
  onDive?: (held: boolean) => void;
}

/**
 * World-first HUD:
 * - Soft-edged circular minimap top-left
 * - Clean white ornamental action glyphs top-right (M / I / C)
 * - World-projected stamina ribbon & E open-water creation prompt
 */
export function Hud({
  minimapSource, exploredSource, fogVersion, px, pz, cameraYaw, stamina, device,
  hudRef, hidden, grid, gen, onOpenMap, onOpenHelp, onOpenSettings, onOpenGenerate, onGreetWildlife, onDash,
  inWater, underwater, onJump, onDive,
}: HudProps) {
  return (
    <div ref={hudRef} className={`hud ${hidden ? 'hidden' : ''}`}>
      {/* under the surface the whole picture is seen through water */}
      <div className={`underwater ${underwater ? 'on' : ''}`} aria-hidden />

      <div className="minimap-wrap">
        <div className="orb">
          <Minimap
            size={246}
            source={minimapSource}
            explored={exploredSource}
            fogVersion={fogVersion}
            px={px}
            pz={pz}
            yaw={cameraYaw}
            grid={grid}
            paused={!!hidden}
          />
          <div className="orb-glass" />
          <span className="orb-north">N</span>
        </div>
      </div>

      {/* one slot per mark: identical icon box, identical caption baseline */}
      <div className="top-right">
        <button className="glyph-btn ctl" onClick={onOpenMap} aria-label="地图 (M)" title="地图 (M)">
          <span className="glyph-slot"><IconMapGlyph size={27} /></span>
          <span className="kb">M</span>
        </button>
        <button className="glyph-btn ctl" onClick={onOpenHelp} aria-label="帮助 (I)" title="帮助 (I)">
          <span className="glyph-slot"><IconHelpGlyph size={27} /></span>
          <span className="kb">I</span>
        </button>
        <button className="glyph-btn ctl" onClick={onOpenSettings} aria-label="设置 (C)" title="设置 (C)">
          <span className="glyph-slot"><IconGearGlyph size={27} /></span>
          <span className="kb">C</span>
        </button>
      </div>

      <StaminaRibbon stamina={stamina} onDash={onDash} paused={!!hidden} />

      {/* touch: jump / dive buttons in water */}
      {device === 'touch' && inWater && (
        <div className="swim-btns">
          <button className="swim-btn ctl" onPointerDown={() => onJump?.()} aria-label="跃出水面">
            跃
          </button>
          <button
            className="swim-btn ctl"
            aria-label="按住下潜"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              onDive?.(true);
            }}
            onPointerUp={() => onDive?.(false)}
            onPointerCancel={() => onDive?.(false)}
          >
            潜
          </button>
        </div>
      )}

      {/* while a region is being made the E prompt rests */}
      {(!gen || !gen.active) && <MistMarker onOpen={onOpenGenerate} device={device} paused={!!hidden} />}
      {(!gen || !gen.active) && <WildlifeMarker onGreet={() => onGreetWildlife?.()} device={device} paused={!!hidden} />}
    </div>
  );
}

interface HudPoint {
  x: number;
  y: number;
  visible: boolean;
}

interface MistPromptState extends HudPoint {
  inRange: boolean;
  dist: number;
}

function MistMarker({ onOpen, device, paused }: { onOpen: () => void; device: 'kbm' | 'touch'; paused: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (paused) return;
    let raf = 0;
    const tick = () => {
      const g = (window as unknown as { __mistIsles?: { mistPrompt: MistPromptState } }).__mistIsles;
      const el = ref.current;
      if (g && el) {
        const p = g.mistPrompt;
        if (p.visible) {
          el.style.opacity = '1';
          el.style.pointerEvents = 'auto';
          el.style.transform = `translate(0, -50%) translate(${p.x + 34}px, ${p.y}px)`;
        } else {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused]);

  return (
    <button ref={ref} className="mist-marker ctl" onClick={onOpen} aria-label="开拓海域 (E)" title="开拓海域 (E)">
      <span className="mist-key">{device === 'kbm' ? 'E' : '!'}</span>
      <span className="mist-label">开拓海域</span>
    </button>
  );
}

interface WildlifePromptState extends HudPoint {
  label: string;
}

function WildlifeMarker({ onGreet, device, paused }: { onGreet: () => void; device: 'kbm' | 'touch'; paused: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (paused) return;
    let raf = 0;
    const tick = () => {
      const g = (window as unknown as { __mistIsles?: { wildlifePrompt?: WildlifePromptState } }).__mistIsles;
      const el = ref.current;
      const p = g?.wildlifePrompt;
      if (el && p) {
        if (p.visible) {
          el.style.opacity = '1';
          el.style.pointerEvents = 'auto';
          el.style.transform = `translate(-50%, -100%) translate(${p.x}px, ${p.y - 10}px)`;
          if (labelRef.current && labelRef.current.textContent !== p.label) {
            labelRef.current.textContent = p.label;
          }
        } else {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused]);

  return (
    <button ref={ref} className="mist-marker wildlife-marker ctl" onClick={onGreet} aria-label="轻声问候 (E)" title="轻声问候 (E)">
      <span className="mist-key">{device === 'kbm' ? 'E' : '♥'}</span>
      <span ref={labelRef} className="mist-label">轻声问候</span>
    </button>
  );
}

function StaminaRibbon({ stamina, onDash, paused }: { stamina: number; onDash: () => void; paused: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (paused) return;
    let raf = 0;
    const tick = () => {
      const g = (window as unknown as { __mistIsles?: { staminaHud: HudPoint } }).__mistIsles;
      const el = ref.current;
      if (g && el) {
        const s = g.staminaHud;
        el.style.opacity = s.visible ? '1' : '0';
        el.style.pointerEvents = s.visible ? 'auto' : 'none';
        el.style.transform = `translate(-50%, -100%) translate(${s.x}px, ${s.y}px)`;
        const fill = fillRef.current;
        if (fill) fill.style.transform = `scaleX(${Math.max(0.03, stamina)})`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stamina, paused]);
  return (
    <div
      ref={ref}
      className="stamina-ribbon ctl"
      role="button"
      tabIndex={-1}
      aria-label="冲刺（点击消耗少量体力）"
      title="点击冲刺"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onDash();
      }}
    >
      <i ref={fillRef} />
    </div>
  );
}
