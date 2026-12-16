import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { aiApi, type BlenderInstallInfo, type StatusInfo } from '../game/aiClient';
import { IconClose, IconChevron } from './icons';

export interface EngineSettings {
  renderPrecision: number; // device pixel ratio cap
  resolution: number; // internal render scale 0.4–1
  fpsCap: number; // 0 = uncapped
  showFps: boolean;
  shadows: boolean;
  vegetationDensity: 'full' | 'sparse';
  fogDistance: number; // full-occlusion distance
  musicOn: boolean;
  musicVolume: number; // 0–100
  lookSensitivity: number; // 0.4–2.2
  invertY: boolean;
  cameraDistance: number; // resting follow distance
  movementAssist: boolean;
  /** half-angle cone in front of the camera inside which a frontier tile can be opened */
  coneDeg: number; // 30–120
  /** enable optional 2-view VLM visual critique after AI region generation */
  vlmCritique: boolean;
}

export const DEFAULT_SETTINGS: EngineSettings = {
  renderPrecision: 1.5,
  resolution: 1,
  fpsCap: 0,
  showFps: false,
  shadows: true,
  vegetationDensity: 'full',
  fogDistance: 60,
  musicOn: true,
  musicVolume: 45,
  lookSensitivity: 1,
  invertY: false,
  cameraDistance: 7.4,
  movementAssist: false,
  coneDeg: 60,
  vlmCritique: true,
};

function Page({
  title,
  sub,
  headExtra,
  onClose,
  children,
  className = '',
}: {
  title: string;
  sub?: string;
  headExtra?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`page ${className}`} role="dialog" aria-label={title}>
      <div className="page-head">
        <h1 className="page-title">{title}</h1>
        {sub && <span className="page-sub">{sub}</span>}
        {headExtra}
      </div>
      <div className="page-body">{children}</div>
      <button className="close-btn ctl" onClick={onClose} aria-label="关闭">
        <IconClose size={26} />
      </button>
    </div>
  );
}

/* ---------------------------------- settings --------------------------------- */

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="set-row">
      <div className="set-row-label">
        <span className="set-row-name">{label}</span>
        {hint && <small className="set-row-hint">{hint}</small>}
      </div>
      <div className="set-row-ctl">{children}</div>
    </div>
  );
}

function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  display,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  display: string;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="slider">
      <span className="slider-val">{display}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ ['--pct' as string]: `${pct}%` }}
      />
    </div>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      className={`switch ctl ${on ? 'on' : ''}`}
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
    >
      <i />
    </button>
  );
}

function Seg({ value, options, onChange }: { value: string | number; options: { v: string | number; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={String(o.v)} className={value === o.v ? 'on' : ''} onClick={() => onChange(String(o.v))}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Dropdown({ value, options, onChange }: { value: string | number; options: { v: string | number; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="dropdown">
      <select value={String(value)} onChange={(e) => onChange(e.target.value)} aria-label="选项">
        {options.map((o) => (
          <option key={String(o.v)} value={String(o.v)}>
            {o.label}
          </option>
        ))}
      </select>
      <IconChevron size={16} className="dropdown-chev" />
    </div>
  );
}

function SettingsDayIcon({ dayTime }: { dayTime: number }) {
  const isNight = dayTime < 0.23 || dayTime > 0.79;
  if (isNight) {
    return (
      <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden>
        <path
          d="M13.5 3.6a6.4 6.4 0 1 0 3 11.4 5.2 5.2 0 0 1-6.5-6.5 6.4 6.4 0 0 1 3.5-4.9Z"
          fill="#6f97c8"
          stroke="#2d577c"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden>
      <circle cx="10" cy="10" r="4.2" fill="#f7c852" stroke="#cc8a1b" strokeWidth="1.2" />
      <g stroke="#d49526" strokeWidth="1.4" strokeLinecap="round">
        <path d="M10 2.2v1.8M10 16v1.8M2.2 10H4M16 10h1.8M4.5 4.5l1.3 1.3M14.2 14.2l1.3 1.3M15.5 4.5l-1.3 1.3M5.8 14.2l-1.3 1.3" />
      </g>
    </svg>
  );
}

/**
 * Settings (C): clean white sheet with day-night time readout beside the title,
 * AI Config Modal trigger, and smooth asynchronous world reset confirmation.
 */
export function SettingsPanel({
  settings,
  onChange,
  onClose,
  onResetWorld,
  onOpenModels,
  aiStatus = null,
  onStatusUpdated,
  resetting = false,
  dayTime = 0.42,
  dayClock = '10:05',
  dayPhase = '晴昼',
  dayPaused = false,
  onCycleDayTime,
  onToggleDayPause,
}: {
  settings: EngineSettings;
  onChange: (s: EngineSettings) => void;
  onClose: () => void;
  onResetWorld: () => void;
  onOpenModels: () => void;
  aiStatus?: StatusInfo | null;
  onStatusUpdated?: (s: StatusInfo) => void;
  resetting?: boolean;
  dayTime?: number;
  dayClock?: string;
  dayPhase?: string;
  dayPaused?: boolean;
  onCycleDayTime?: () => void;
  onToggleDayPause?: () => void;
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const [installState, setInstallState] = useState<BlenderInstallInfo | null>(aiStatus?.blender_install ?? null);
  const onStatusUpdatedRef = useRef(onStatusUpdated);
  onStatusUpdatedRef.current = onStatusUpdated;
  const set = <K extends keyof EngineSettings>(k: K, v: EngineSettings[K]) => onChange({ ...settings, [k]: v });

  // Refresh live engine status once whenever Settings opens
  useEffect(() => {
    let alive = true;
    aiApi
      .status()
      .then((s) => {
        if (!alive) return;
        onStatusUpdatedRef.current?.(s);
        if (s.blender_install) {
          setInstallState(s.blender_install);
          if (s.blender_install.status === 'running') setInstallModalOpen(true);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Live-poll Blender download & extraction progress while active
  useEffect(() => {
    if (installState?.status !== 'running') return;
    let alive = true;
    const id = window.setInterval(async () => {
      try {
        const st = await aiApi.blenderInstallStatus();
        if (!alive) return;
        setInstallState(st);
        if (st.status === 'done') {
          const fresh = await aiApi.status();
          if (!alive) return;
          onStatusUpdatedRef.current?.(fresh);
          window.setTimeout(() => {
            if (alive) setInstallModalOpen(false);
          }, 900);
        } else if (st.status !== 'running') {
          const fresh = await aiApi.status();
          if (alive) onStatusUpdatedRef.current?.(fresh);
        }
      } catch {
        /* ignore transient poll hiccup */
      }
    }, 450);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [installState?.status]);

  const startDownloadWithModal = async () => {
    setInstallModalOpen(true);
    setInstallState({
      status: 'running',
      progress: 0.02,
      detail: '正在连接下载服务并准备 Blender 4.3.2…',
      error: '',
    });
    try {
      const st = await aiApi.startBlenderInstall();
      setInstallState(st);
      if (st.status === 'done') {
        const fresh = await aiApi.status();
        onStatusUpdated?.(fresh);
        window.setTimeout(() => setInstallModalOpen(false), 800);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setInstallState({
        status: 'failed',
        progress: 0,
        detail: msg,
        error: msg,
      });
    }
  };

  const handleEngineChange = async (choice: 'blender' | 'builtin') => {
    if (choice === 'builtin') {
      try {
        const fresh = await aiApi.saveBlenderConfig({ preferReal: false, autoInstall: false });
        onStatusUpdated?.(fresh);
      } catch {
        /* ignore if local server offline */
      }
      return;
    }

    // Selected 'blender': enable real Blender CLI and auto-download with progress dialog if absent
    try {
      const fresh = await aiApi.saveBlenderConfig({ preferReal: true });
      onStatusUpdated?.(fresh);
      if (!fresh.blender.realBlender) {
        await startDownloadWithModal();
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setInstallModalOpen(true);
      setInstallState({
        status: 'failed',
        progress: 0,
        detail: msg,
        error: msg,
      });
    }
  };

  const handleCancelDownload = async () => {
    try {
      await aiApi.cancelBlenderInstall();
      const fresh = await aiApi.saveBlenderConfig({ preferReal: false, autoInstall: false });
      onStatusUpdated?.(fresh);
    } catch {
      /* ignore */
    }
    setInstallState(null);
    setInstallModalOpen(false);
  };

  const handleFallbackBuiltin = async () => {
    try {
      const fresh = await aiApi.saveBlenderConfig({ preferReal: false, autoInstall: false });
      onStatusUpdated?.(fresh);
    } catch {
      /* ignore */
    }
    setInstallState(null);
    setInstallModalOpen(false);
  };

  const bInfo = aiStatus?.blender;
  const installing = installState?.status === 'running';
  const engineValue: 'blender' | 'builtin' =
    installing || (bInfo?.preferReal !== false && !!bInfo?.realBlender) ? 'blender' : 'builtin';

  const timeBadge = (
    <div className="settings-time ctl" role="group" aria-label="昼夜时间">
      <button
        className="settings-time-main"
        onClick={onCycleDayTime}
        title="点击切换晨曦 / 晴昼 / 落日 / 星夜"
        aria-label={`当前时间 ${dayClock} ${dayPhase}，点击切换时段`}
      >
        <SettingsDayIcon dayTime={dayTime} />
        <span className="settings-time-phase">{dayPhase}</span>
        <span className="settings-time-clock">{dayClock}</span>
      </button>
      <button
        className={`settings-time-pause ${dayPaused ? 'paused' : ''}`}
        onClick={onToggleDayPause}
        title={dayPaused ? '继续昼夜流转' : '暂停昼夜流转'}
        aria-label={dayPaused ? '继续昼夜流转' : '暂停昼夜流转'}
      >
        {dayPaused ? '▶' : '❚❚'}
      </button>
    </div>
  );

  return (
    <Page title="设置" sub="SETTINGS" headExtra={timeBadge} className="page-settings" onClose={onClose}>
      <div className="set-list single">
        <Row label="模型配置" hint="弹窗配置 OpenAI / Anthropic / Gemini 接口、思考模式与上下文长度">
          <button className="btn-reset ctl" onClick={onOpenModels}>
            打开配置
          </button>
        </Row>
        <Row label="3D 建模引擎" hint="选择 Blender 将自动下载内置便携版并启用真实建模">
          <Dropdown
            value={engineValue}
            options={[
              { v: 'blender', label: 'Blender' },
              { v: 'builtin', label: '内置' },
            ]}
            onChange={(v) => void handleEngineChange(v as 'blender' | 'builtin')}
          />
        </Row>
        <Row label="视觉自检验收 (VLM)" hint="AI 造物后自动截取双视角画面进行构图自检与至多 1 次微调（纯文本模型自动跳过）">
          <Toggle on={settings.vlmCritique} onChange={(v) => set('vlmCritique', v)} />
        </Row>
        <Row label="渲染精度" hint="像素倍率 · 越高越清晰">
          <Slider
            value={settings.renderPrecision}
            min={0.5}
            max={2}
            step={0.1}
            onChange={(v) => set('renderPrecision', v)}
            display={`${settings.renderPrecision.toFixed(1)}×`}
          />
        </Row>
        <Row label="分辨率" hint="内部渲染分辨率占窗口比例">
          <Dropdown
            value={settings.resolution}
            options={[
              { v: '0.5', label: '50%' },
              { v: '0.75', label: '75%' },
              { v: '1', label: '100%' },
            ]}
            onChange={(v) => set('resolution', Number(v))}
          />
        </Row>
        <Row label="视野距离" hint="远景雾化距离 · 50–150">
          <Slider
            value={settings.fogDistance}
            min={50}
            max={150}
            step={1}
            onChange={(v) => set('fogDistance', v)}
            display={`${settings.fogDistance} BU`}
          />
        </Row>
        <Row label="开拓扇形" hint="镜头前方多少度以内的海域格子可以按 E 开拓">
          <Slider
            value={settings.coneDeg}
            min={30}
            max={120}
            step={5}
            onChange={(v) => set('coneDeg', v)}
            display={`${settings.coneDeg}°`}
          />
        </Row>
        <Row label="植被密度" hint="稀疏模式隐藏远景植被，更流畅">
          <Seg
            value={settings.vegetationDensity}
            options={[
              { v: 'full', label: '完整' },
              { v: 'sparse', label: '稀疏' },
            ]}
            onChange={(v) => set('vegetationDensity', v as 'full' | 'sparse')}
          />
        </Row>
        <Row label="阴影" hint="角色与地形植被的实时日照阴影">
          <Toggle on={settings.shadows} onChange={(v) => set('shadows', v)} />
        </Row>
        <Row label="帧率上限" hint="限制上限可以降低发热">
          <Seg
            value={settings.fpsCap}
            options={[
              { v: 30, label: '30' },
              { v: 60, label: '60' },
              { v: 120, label: '120' },
              { v: 0, label: '不限' },
            ]}
            onChange={(v) => set('fpsCap', Number(v))}
          />
        </Row>
        <Row label="显示帧率" hint="在画面左下角显示">
          <Toggle on={settings.showFps} onChange={(v) => set('showFps', v)} />
        </Row>
        <Row label="环境音乐" hint="轻快的合成小调，随音量淡入">
          <Toggle on={settings.musicOn} onChange={(v) => set('musicOn', v)} />
        </Row>
        <Row label="音量" hint="0–100">
          <Slider
            value={settings.musicVolume}
            min={0}
            max={100}
            onChange={(v) => set('musicVolume', v)}
            display={`${settings.musicVolume}`}
          />
        </Row>
        <Row label="重置世界" hint="换一个随机种子重新生成完整多生态大陆，地图与迷雾一起清空">
          <button className="btn-reset ctl" disabled={resetting} onClick={() => setConfirmReset(true)}>
            {resetting ? '重置中…' : '重置'}
          </button>
        </Row>
      </div>

      {installModalOpen &&
        installState &&
        createPortal(
          <div className="confirm-overlay" role="dialog" aria-modal="true" aria-label="下载 Blender">
            <div className="confirm-card blender-dl-card">
              <h3>
                {installState.status === 'done'
                  ? 'Blender 已就绪'
                  : installState.status === 'failed'
                    ? 'Blender 下载失败'
                    : '正在下载 Blender'}
              </h3>
              <p className="blender-dl-detail">
                {installState.status === 'failed'
                  ? installState.error || installState.detail || '网络连接异常，请重试'
                  : installState.detail || '正在准备下载 Blender 4.3.2 便携版…'}
              </p>
              <div className="blender-dl-progress">
                <div className="blender-dl-bar">
                  <i
                    className={installState.status === 'failed' ? 'err' : ''}
                    style={{ transform: `scaleX(${Math.max(0.03, Math.min(1, installState.progress || 0))})` }}
                  />
                </div>
                <span className="blender-dl-pct">
                  {installState.status === 'failed' ? '失败' : `${Math.round((installState.progress || 0) * 100)}%`}
                </span>
              </div>
              <div className="confirm-actions">
                {installState.status === 'running' && (
                  <button className="confirm-cancel ctl" onClick={() => void handleCancelDownload()}>
                    取消下载
                  </button>
                )}
                {installState.status === 'failed' && (
                  <>
                    <button className="confirm-cancel ctl" onClick={() => void handleFallbackBuiltin()}>
                      改用内置
                    </button>
                    <button className="confirm-ok ctl" onClick={() => void startDownloadWithModal()}>
                      重试下载
                    </button>
                  </>
                )}
                {installState.status === 'done' && (
                  <button className="confirm-ok ctl" onClick={() => setInstallModalOpen(false)}>
                    完成
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}

      {confirmReset &&
        createPortal(
          <div className="confirm-overlay" role="alertdialog" aria-label="确认重置世界">
            <div className="confirm-card">
              <h3>重置世界？</h3>
              <p>将使用全新种子重塑山海大陆、清空已开拓区域与地图记录。</p>
              <div className="confirm-actions">
                <button className="confirm-cancel ctl" onClick={() => setConfirmReset(false)}>
                  取消
                </button>
                <button
                  className="confirm-ok ctl"
                  onClick={() => {
                    setConfirmReset(false);
                    onResetWorld();
                  }}
                >
                  确认重置
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </Page>
  );
}

/* --------------------------------- generate --------------------------------- */

const STAGE_LABEL: Record<string, string> = {
  request: '提交愿望',
  queue: '排队中',
  terrain_plan: '空间地形规划',
  model_plan: '场景图布景规划',
  ai: 'AI 场景图规划',
  blender: '3D 模型铸造',
  assemble: '校验空间场景图',
  export: '导出新模型',
  models: '载入新模型',
  terrain: '地形与分区塑形',
  referee: '空间裁判验收',
  vlm: 'VLM 视觉自检',
  reveal: '浓雾散开',
};

export function stageLabel(stage: string): string {
  return STAGE_LABEL[stage] ?? stage;
}

/**
 * Region generation wish dialog (from E over any water OR clicking water on the World Map).
 */
export function GeneratePanel({
  onGenerate,
  onClose,
  aiReady,
  aiChecked,
  targetTile,
}: {
  onGenerate: (wish: string) => void;
  onClose: () => void;
  aiReady: boolean;
  aiChecked: boolean;
  targetTile?: { x: number; z: number } | null;
}) {
  const [wish, setWish] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = () => {
    onGenerate(wish.trim());
    onClose();
  };

  return (
    <div className="wish-overlay" role="dialog" aria-label="海域造物">
      <div className="wish-dialog">
        <h2 className="wish-title">许下你的愿望</h2>
        <p className="wish-sub">
          {targetTile
            ? `将在选定海域（${targetTile.x}, ${targetTile.z}）开拓全新地貌与建筑`
            : aiChecked && !aiReady
              ? '留空将由迷雾自由生成新岛屿'
              : '写下想要的风景、建筑或生态，留空由迷雾自由生成'}
        </p>

        <input
          ref={inputRef}
          className="wish-input ctl"
          placeholder="例如：有灯塔、樱花村庄、石灯笼小路、瀑布和水晶洞窟的海湾"
          value={wish}
          onChange={(e) => setWish(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            e.stopPropagation();
          }}
          maxLength={80}
        />

        <div className="wish-actions">
          <button className="wish-dismiss ctl" onClick={onClose} aria-label="取消">
            取消
          </button>
          <button className="wish-submit ctl" onClick={submit}>
            确认开拓
          </button>
        </div>
      </div>
    </div>
  );
}
