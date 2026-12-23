import { useCallback, useEffect, useRef, useState } from 'react';
import { Game, GenState } from './game/Game';
import { InputController } from './game/input';
import { AmbientMusic } from './game/music';
import { Hud, TileGrid } from './ui/Hud';
import { WorldMap, ExploredBounds } from './ui/WorldMap';
import { LoadingScreen } from './ui/LoadingScreen';
import { HelpBook } from './ui/HelpBook';
import { AiConfigModal } from './ui/AiConfigModal';
import { SettingsPanel, GeneratePanel, EngineSettings, DEFAULT_SETTINGS, stageLabel } from './ui/panels';
import { aiApi, StatusInfo } from './game/aiClient';

type Mode = 'playing' | 'map' | 'help' | 'settings' | 'generate';

const SETTINGS_KEY = 'mist.settings.v1';
const DAY_PRESETS = [0.27, 0.5, 0.76, 0.95]; // 晨曦 ~06:28, 晴昼 12:00, 落日 ~18:14, 星夜 ~22:48

function loadSettings(): EngineSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return { ...DEFAULT_SETTINGS, ...parsed };
    }
  } catch {
    /* corrupt or unavailable storage: fall back to defaults */
  }
  return { ...DEFAULT_SETTINGS };
}

function GenCard({
  progress,
  stage,
  detail,
  hidden,
  onCancel,
}: {
  progress: number;
  stage: string;
  detail: string;
  hidden: boolean;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const g = (window as unknown as { __mistIsles?: { genHud: { x: number; y: number; visible: boolean } } }).__mistIsles;
      const el = ref.current;
      if (g && el) {
        const p = g.genHud;
        if (p.visible) {
          el.style.opacity = '1';
          el.style.transform = `translate(-50%, -100%) translate(${p.x}px, ${p.y - 12}px)`;
        } else {
          // If the tile was triggered far away (e.g. from WorldMap), pin cleanly at bottom-center
          el.style.opacity = '1';
          el.style.transform = `translate(-50%, -100%) translate(${window.innerWidth / 2}px, ${window.innerHeight - 36}px)`;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div ref={ref} className={`gen-card ${hidden ? 'hidden' : ''}`} role="status" aria-live="polite" style={{ opacity: 0 }}>
      <div className="gen-card-main">
        <span className="gen-spin" aria-hidden />
        <div className="gen-card-text">
          <div className="gen-card-title">{stageLabel(stage) || '正在开拓'}</div>
          {detail && <div className="gen-card-detail">{detail}</div>}
          <div className="gen-card-bar" aria-hidden>
            <i style={{ transform: `scaleX(${Math.max(0.04, Math.min(1, progress))})` }} />
          </div>
        </div>
        <button className="gen-cancel ctl" onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const hudRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(null);
  const inputRef = useRef<InputController | null>(null);
  const musicRef = useRef<AmbientMusic | null>(null);
  const modeRef = useRef<Mode>('playing');
  const aiModalOpenRef = useRef(false);
  const fogTimer = useRef(0);
  const gridTimer = useRef(0);
  const lastGrid = useRef('');

  const [booted, setBooted] = useState(false);
  const [bootGone, setBootGone] = useState(false);
  const [bootProgress, setBootProgress] = useState(0.05);
  const [bootText, setBootText] = useState('正在推开海面上的浮雾…');
  const [settled, setSettled] = useState(false);

  const [resetState, setResetState] = useState<{ active: boolean; progress: number; text: string }>({
    active: false,
    progress: 0,
    text: '',
  });

  const [mode, setMode] = useState<Mode>('playing');
  const [helpActive, setHelpActive] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [pendingTile, setPendingTile] = useState<{ x: number; z: number } | null>(null);

  const [minimap, setMinimap] = useState<HTMLCanvasElement | null>(null);
  const [explored, setExplored] = useState<HTMLCanvasElement | null>(null);
  const [fogSpan, setFogSpan] = useState(380);
  const [fogVersion, setFogVersion] = useState(0);
  const [bounds, setBounds] = useState<ExploredBounds | null>(null);
  const [device, setDevice] = useState<'kbm' | 'touch'>('kbm');
  const [pose, setPose] = useState({
    x: 0,
    z: 12,
    cameraYaw: Math.PI,
    stamina: 1,
    inWater: false,
    underwater: false,
    dayTime: 0.42,
    dayClock: '10:05',
    dayPhase: '晴昼',
    dayPaused: false,
    regionName: '风息草甸',
    weatherMode: 'auto' as 'auto' | 'clear' | 'rain' | 'snow' | 'storm' | 'mist',
    weatherLabel: '晴朗',
    insideCave: false,
  });
  const [fpsText, setFpsText] = useState('');
  const [toast, setToast] = useState<{ text: string; actionLabel?: string; onAction?: () => void } | null>(null);
  const [settings, setSettings] = useState<EngineSettings>(loadSettings);
  const [bootError, setBootError] = useState<string | null>(null);
  const [gen, setGen] = useState<GenState | null>(null);
  const [aiStatus, setAiStatus] = useState<StatusInfo | null>(null);
  const [aiChecked, setAiChecked] = useState(false);
  const [grid, setGrid] = useState<TileGrid>({ frontier: [], gen: null });

  aiModalOpenRef.current = aiModalOpen;

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* storage unavailable */
    }
  }, [settings]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let game: Game | null = null;
    let input: InputController | null = null;
    let cancelLoop: (() => void) | null = null;
    let lastFrame = 0;
    let fpsTimer = 0;
    let resizeHandler: (() => void) | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let onCanvasDown: ((e: PointerEvent) => void) | null = null;
    const lastFogStamp = { current: -1 };
    let cancelled = false;

    (async () => {
      try {
        input = new InputController(host);
        inputRef.current = input;
        input.onDevice((d) => setDevice(d));

        game = new Game(host, input, {
          onMinimapReady: (c) => {
            if (cancelled) return;
            setMinimap(c);
            const g = gameRef.current ?? game;
            if (g) {
              const fog = g.fogMask();
              if (fog.canvas) setExplored(fog.canvas);
              setFogSpan(fog.span);
              lastFogStamp.current = g.fogStamp;
              setBounds(g.exploredBounds());
            }
            setFogVersion((v) => v + 1);
          },
          onTick: (t) => {
            if (cancelled) return;
            setPose({
              x: t.x,
              z: t.z,
              cameraYaw: t.cameraYaw,
              stamina: t.stamina,
              inWater: t.inWater,
              underwater: t.underwater,
              dayTime: t.dayTime,
              dayClock: t.dayClock,
              dayPhase: t.dayPhase,
              dayPaused: t.dayPaused,
              regionName: t.regionName,
              weatherMode: t.weatherMode,
              weatherLabel: t.weatherLabel,
              insideCave: t.insideCave,
            });
          },
          onGenerate: (g) => {
            if (!cancelled) setGen({ ...g });
          },
        });
        await game.init((progress, text) => {
          if (!cancelled) {
            setBootProgress(progress);
            setBootText(text);
          }
        });
        if (cancelled) {
          game.dispose();
          return;
        }
        gameRef.current = game;
        (window as unknown as { __mistIsles?: Game }).__mistIsles = game;

        const loop = (now: number) => {
          if (cancelled) return;
          const cap = game!.fpsCap;
          const minDelta = cap > 0 ? 1000 / cap : 0;
          if (now - lastFrame >= minDelta - 1) {
            const dt = lastFrame > 0 ? now - lastFrame : 16;
            lastFrame = now;
            game!.update(dt / 1000);
          }
          if (now - fpsTimer > 500) {
            fpsTimer = now;
            const fps = Math.round(game!.stats.fps);
            if (fps > 0) setFpsText(`${fps} FPS`);
          }
          if (now - fogTimer.current > 500) {
            fogTimer.current = now;
            if (game!.fogStamp !== lastFogStamp.current) {
              lastFogStamp.current = game!.fogStamp;
              const fog = game!.fogMask();
              if (fog.canvas) {
                setExplored(fog.canvas);
                setFogSpan(fog.span);
              }
              setBounds(game!.exploredBounds());
              setFogVersion((v) => v + 1);
            }
          }
          if (now - gridTimer.current > 400) {
            gridTimer.current = now;
            const next = JSON.stringify({ f: game!.frontierTiles(), g: game!.gen.active ? game!.gen.tile : null });
            if (next !== lastGrid.current) {
              lastGrid.current = next;
              const parsed = JSON.parse(next) as { f: TileGrid['frontier']; g: TileGrid['gen'] };
              setGrid({ frontier: parsed.f, gen: parsed.g });
            }
          }
          cancelLoop = game!.scheduleNextFrame(loop);
        };
        cancelLoop = game!.scheduleNextFrame(loop);

        resizeHandler = () => {
          if (!host || !game) return;
          if (host.clientWidth > 0 && host.clientHeight > 0) game.resize(host.clientWidth, host.clientHeight);
        };
        resizeHandler();
        window.addEventListener('resize', resizeHandler);
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(resizeHandler);
          resizeObserver.observe(host);
        }

        const onCanvas = (e: PointerEvent) => {
          if (modeRef.current !== 'playing' || !game) return;
          if (game.generating) return;
          const p = game.mistPrompt;
          if (!p.visible) return;
          const dx = e.clientX - p.x;
          const dy = e.clientY - p.y;
          if (dx * dx + dy * dy < 80 * 80) {
            setPendingTile(null);
            setMode('generate');
          }
        };
        onCanvasDown = onCanvas;
        host.addEventListener('pointerdown', onCanvas);

        setBootProgress(1);
        setBooted(true);
        window.setTimeout(() => setBootGone(true), 2400);
        window.setTimeout(() => setSettled(true), 1200);
      } catch (err) {
        console.error('Failed to start 3D scene', err);
        setBootError(err instanceof Error ? err.message : String(err));
        setBooted(true);
        setBootGone(true);
        setSettled(true);
      }
    })();

    return () => {
      cancelled = true;
      if (resizeHandler) window.removeEventListener('resize', resizeHandler);
      resizeObserver?.disconnect();
      if (host && onCanvasDown) host.removeEventListener('pointerdown', onCanvasDown);
      cancelLoop?.();
      input?.dispose();
      game?.dispose();
      gameRef.current = null;
      inputRef.current = null;
    };
  }, []);

  useEffect(() => {
    gameRef.current?.applySettings(settings);
  }, [settings, booted]);

  useEffect(() => {
    if (!musicRef.current) musicRef.current = new AmbientMusic();
    musicRef.current.setEnabled(settings.musicOn, settings.musicVolume);
  }, [settings.musicOn, settings.musicVolume]);

  useEffect(() => {
    if (!booted) return;
    const unlock = () => musicRef.current?.setEnabled(settings.musicOn, settings.musicVolume);
    window.addEventListener('pointerdown', unlock, { once: true });
    const t = window.setTimeout(unlock, 600);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.clearTimeout(t);
    };
  }, [booted, settings.musicOn, settings.musicVolume]);

  modeRef.current = mode;
  if (mode === 'help' && !helpActive) {
    setHelpActive(true);
  }

  useEffect(() => {
    modeRef.current = mode;
    const helpOverlay = mode === 'help' || helpActive;
    const frozen = mode !== 'playing' || aiModalOpen || helpActive;
    gameRef.current?.setFrozen(frozen);
    gameRef.current?.setPausedRender(mode === 'map' || helpOverlay);
    if (inputRef.current) inputRef.current.suspendLook = frozen;
    if (frozen) inputRef.current?.releaseLock();
    if (mode === 'generate' || mode === 'settings' || aiModalOpen) {
      aiApi
        .status()
        .then(setAiStatus)
        .catch(() => setAiStatus(null))
        .finally(() => setAiChecked(true));
    }
  }, [mode, aiModalOpen, helpActive]);

  const handleHelpBackdropProgress = useCallback((p: number) => {
    const el = hudRef.current;
    if (!el) return;
    if (modeRef.current === 'playing' || modeRef.current === 'help') {
      el.style.opacity = Math.max(0, Math.min(1, 1 - p)).toFixed(3);
    }
  }, []);

  const handleHelpExited = useCallback(() => {
    setHelpActive(false);
    if (hudRef.current) hudRef.current.style.opacity = '';
  }, []);

  const showToast = useCallback((msg: string, action?: { label: string; onClick: () => void }, durationMs = 5600) => {
    const entry = { text: msg, actionLabel: action?.label, onAction: action?.onClick };
    setToast(entry);
    window.setTimeout(() => setToast((t) => (t === entry ? null : t)), durationMs);
  }, []);

  useEffect(() => {
    if (!booted) return;
    let alive = true;
    aiApi
      .status()
      .then((s) => {
        if (!alive) return;
        setAiStatus(s);
        setAiChecked(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [booted]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (aiModalOpenRef.current) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        setPendingTile(null);
        setMode('playing');
        return;
      }
      const page: Partial<Record<'KeyM' | 'KeyI' | 'KeyC', Mode>> = { KeyM: 'map', KeyI: 'help', KeyC: 'settings' };
      const open = page[e.code as keyof typeof page];
      if (open) {
        e.preventDefault();
        setPendingTile(null);
        setMode(modeRef.current === open ? 'playing' : open);
        return;
      }
      if (modeRef.current !== 'playing') return;
      if (e.code === 'KeyE') {
        e.preventDefault();
        const g = gameRef.current;
        if (!g) return;
        if (g.generating) {
          showToast('新区域正在生成中，请稍候完成');
          return;
        }
        if (g.canWish) {
          setPendingTile(null);
          setMode('generate');
        } else {
          const greeted = g.greetWildlife();
          if (greeted) {
            showToast(greeted);
          } else {
            showToast('请将视角转向任意海域开拓，或走近小动物/萤火虫轻声问候');
          }
        }
      } else if (e.code === 'AltLeft' || e.code === 'AltRight') {
        e.preventDefault();
        inputRef.current?.releaseLock();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showToast]);

  const handleGenerate = useCallback(
    async (wish: string) => {
      const g = gameRef.current;
      if (!g) return;
      const explicitTile = pendingTile;
      setPendingTile(null);
      setMode('playing');

      if (!aiStatus?.configured) {
        showToast('请先配置 AI 模型后再开拓海域', {
          label: '去配置模型',
          onClick: () => {
            setToast(null);
            setAiModalOpen(true);
          },
        });
        return;
      }
      if (!aiStatus?.blender?.realBlender) {
        showToast('内置 Blender 尚未就绪，请等待后台安装完成后再开拓');
        return;
      }

      if (!explicitTile && !g.canWish) {
        showToast('请面向任意开阔海域，或在海图点击海域开拓');
        return;
      }

      const ok = explicitTile ? await g.generateAt(explicitTile.x, explicitTile.z, wish) : await g.generate(wish);
      if (ok) {
        const res = g.gen.lastResult;
        if (res?.name) {
          const bits: string[] = [];
          if (res.extent && res.extent > 1) bits.push(`${res.extent} 格分区`);
          if (res.stamps) bits.push(`${res.stamps} 图章`);
          if (res.refereeFixes) bits.push(`裁判修正 ${res.refereeFixes} 处`);
          if (res.blenderUsed && res.models > 0) {
            bits.push(`${res.realBlender ? 'Blender CLI' : '内置 Node 3D'} 建 ${res.models} 模`);
          }
          if (res.vlmFeedback) bits.push(`VLM：${res.vlmFeedback}`);
          const visit = res.tile
            ? {
                label: '前往参观',
                onClick: () => {
                  g.teleportToTile(res.tile!.x, res.tile!.z);
                  setToast(null);
                },
              }
            : undefined;
          showToast(`「${res.name}」已浮现${bits.length ? `（${bits.join(' · ')}）` : ''}`, visit, 12000);
        } else {
          showToast('新区域已经生成');
        }
      } else if (g.gen.cancelled) {
        showToast('已取消开拓');
      } else {
        showToast(`开拓失败：${g.gen.error ?? '未知原因'}`);
      }
      setFogVersion((v) => v + 1);
    },
    [aiStatus, pendingTile, showToast],
  );

  const handleMapCreateAt = useCallback(
    (tx: number, tz: number) => {
      const g = gameRef.current;
      if (!g) return;
      if (g.generating) {
        showToast('已有区域正在生成，请稍后再点击开拓');
        return;
      }
      setPendingTile({ x: tx, z: tz });
      setMode('generate');
    },
    [showToast],
  );

  const handleResetWorld = useCallback(async () => {
    const g = gameRef.current;
    if (!g || resetState.active) return;
    setMode('playing');
    setResetState({ active: true, progress: 0.08, text: '正在重塑山海大陆与生态地貌…' });
    try {
      const seed = await g.resetWorld(undefined, (p, txt) => {
        setResetState({ active: true, progress: p, text: txt });
      });
      const fog = g.fogMask();
      if (fog.canvas) setExplored(fog.canvas);
      setFogSpan(fog.span);
      setBounds(g.exploredBounds());
      setFogVersion((v) => v + 1);
      showToast(`全新世界已生成（种子 ${seed}）`);
    } catch (e) {
      showToast(`重置失败：${e instanceof Error ? e.message : '未知错误'}`);
    } finally {
      setResetState({ active: false, progress: 1, text: '' });
    }
  }, [resetState.active, showToast]);

  const handleCycleDayTime = useCallback(() => {
    const g = gameRef.current;
    if (!g) return;
    const cur = g.dayTime;
    const next = DAY_PRESETS.find((p) => p > cur + 0.05) ?? DAY_PRESETS[0];
    g.setDayTime(next);
  }, []);

  const handleToggleDayPause = useCallback(() => {
    const g = gameRef.current;
    if (!g) return;
    const paused = g.toggleDayPause();
    setPose((p) => ({ ...p, dayPaused: paused }));
  }, []);

  return (
    <div className={`stage ${settled ? '' : 'settling'}`}>
      <div className="viewport" ref={hostRef} />

      {!bootGone && (
        <LoadingScreen progress={bootProgress} statusText={bootText} reveal={booted} />
      )}

      {resetState.active && (
        <LoadingScreen
          progress={resetState.progress}
          statusText={resetState.text}
          title="重塑世界"
          subtitle="NEW HORIZON"
        />
      )}

      {bootError && (
        <div className="page" style={{ zIndex: 60 }}>
          <div className="page-head">
            <h1 className="page-title">无法启动 3D 场景</h1>
          </div>
          <p style={{ marginTop: 18, fontSize: 13, lineHeight: 1.9, color: 'rgba(24,70,80,0.72)' }}>
            浏览器未能创建 WebGL 上下文：{bootError}
            <br />
            请确认已启用硬件加速，或在支持 WebGL2 的浏览器中打开。
          </p>
        </div>
      )}

      <Hud
        hudRef={hudRef}
        minimapSource={minimap}
        exploredSource={explored}
        fogVersion={fogVersion}
        px={pose.x}
        pz={pose.z}
        cameraYaw={pose.cameraYaw}
        stamina={pose.stamina}
        inWater={pose.inWater}
        underwater={pose.underwater}
        device={device}
        hidden={(mode !== 'playing' && mode !== 'help') || aiModalOpen}
        grid={grid}
        gen={gen}
        onOpenMap={() => setMode('map')}
        onOpenHelp={() => setMode('help')}
        onOpenSettings={() => setMode('settings')}
        onOpenGenerate={() => {
          setPendingTile(null);
          setMode('generate');
        }}
        onGreetWildlife={() => {
          const msg = gameRef.current?.greetWildlife();
          if (msg) showToast(msg);
        }}
        onDash={() => gameRef.current?.requestDash()}
        onJump={() => gameRef.current?.requestJump()}
        onDive={(v) => gameRef.current?.requestDive(v)}
      />

      {settings.showFps && mode === 'playing' && !helpActive && fpsText && <div className="fps-readout">{fpsText}</div>}

      {gen && gen.active && (
        <GenCard
          progress={gen.progress}
          stage={gen.stage}
          detail={gen.detail}
          hidden={mode !== 'playing' || helpActive}
          onCancel={() => gameRef.current?.cancelGenerate()}
        />
      )}

      {mode === 'map' && (
        <WorldMap
          field={gameRef.current?.fieldRef ?? null}
          baseMap={minimap}
          baseSpan={fogSpan}
          fog={explored}
          fogSpan={fogSpan}
          fogVersion={fogVersion}
          px={pose.x}
          pz={pose.z}
          yaw={pose.cameraYaw}
          grid={grid}
          bounds={bounds}
          onCreateAt={handleMapCreateAt}
          onClose={() => setMode('playing')}
        />
      )}

      <HelpBook
        open={mode === 'help'}
        immediateClose={mode !== 'playing' && mode !== 'help'}
        onBackdropProgress={handleHelpBackdropProgress}
        onExited={handleHelpExited}
        onClose={() => setMode('playing')}
      />

      {mode === 'settings' && (
        <SettingsPanel
          settings={settings}
          onChange={setSettings}
          onClose={() => setMode('playing')}
          onResetWorld={() => void handleResetWorld()}
          onOpenModels={() => setAiModalOpen(true)}
          resetting={resetState.active}
          dayTime={pose.dayTime}
          dayClock={pose.dayClock}
          dayPhase={pose.dayPhase}
          dayPaused={pose.dayPaused}
          onCycleDayTime={handleCycleDayTime}
          onToggleDayPause={handleToggleDayPause}
        />
      )}

      {aiModalOpen && (
        <AiConfigModal
          onClose={() => setAiModalOpen(false)}
          onSaved={(s) => {
            setAiStatus(s);
            setAiChecked(true);
          }}
        />
      )}

      {mode === 'generate' && (
        <GeneratePanel
          aiStatus={aiStatus}
          aiChecked={aiChecked}
          targetTile={pendingTile}
          onOpenModels={() => setAiModalOpen(true)}
          onStatusUpdated={(s) => {
            setAiStatus(s);
            setAiChecked(true);
          }}
          onGenerate={(wish) => void handleGenerate(wish)}
          onClose={() => {
            setPendingTile(null);
            setMode('playing');
          }}
        />
      )}

      {toast && (
        <div className="gen-toast">
          <span>{toast.text}</span>
          {toast.actionLabel && toast.onAction && (
            <button className="gen-toast-btn ctl" onClick={toast.onAction}>
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
