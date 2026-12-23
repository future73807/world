import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { aiApi, type StatusInfo } from '../game/aiClient';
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
  resetting?: boolean;
  dayTime?: number;
  dayClock?: string;
  dayPhase?: string;
  dayPaused?: boolean;
  onCycleDayTime?: () => void;
  onToggleDayPause?: () => void;
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  const set = <K extends keyof EngineSettings>(k: K, v: EngineSettings[K]) => onChange({ ...settings, [k]: v });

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
 * Requires both a configured AI model and a ready Blender CLI before allowing creation.
 */
export function GeneratePanel({
  onGenerate,
  onClose,
  onOpenModels,
  onStatusUpdated,
  aiStatus,
  aiChecked,
  targetTile,
}: {
  onGenerate: (wish: string) => void;
  onClose: () => void;
  onOpenModels: () => void;
  onStatusUpdated?: (s: StatusInfo) => void;
  aiStatus: StatusInfo | null;
  aiChecked: boolean;
  targetTile?: { x: number; z: number } | null;
}) {
  const [wish, setWish] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const onStatusRef = useRef(onStatusUpdated);
  onStatusRef.current = onStatusUpdated;

  const aiReady = !!aiStatus?.configured;
  const blenderReady = !!aiStatus?.blender?.realBlender;
  const blenderInstall = aiStatus?.blender_install;
  const blenderInstalling = blenderInstall?.status === 'running';
  const canCreate = aiChecked && aiReady && blenderReady;

  // Refresh status on open and poll while built-in Blender is installing in background
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      aiApi
        .status()
        .then((s) => {
          if (alive) onStatusRef.current?.(s);
        })
        .catch(() => {});
    };
    refresh();
    if (!blenderReady) {
      const id = window.setInterval(refresh, 1500);
      return () => {
        alive = false;
        window.clearInterval(id);
      };
    }
    return () => {
      alive = false;
    };
  }, [blenderReady]);

  useEffect(() => {
    if (canCreate) inputRef.current?.focus();
  }, [canCreate]);

  const submit = () => {
    if (!canCreate) return;
    onGenerate(wish.trim());
    onClose();
  };

  return (
    <div className="wish-overlay" role="dialog" aria-label="海域造物">
      <div className="wish-dialog">
        <h2 className="wish-title">许下你的愿望</h2>
        <p className="wish-sub">
          {!aiChecked
            ? '正在检查模型与内置 Blender 状态…'
            : !canCreate
              ? '开拓新岛需要先配置好 AI 模型并确保内置 Blender 就绪'
              : targetTile
                ? `将在选定海域（${targetTile.x}, ${targetTile.z}）开拓全新地貌与建筑`
                : '写下想要的风景、建筑或生态，留空由 AI 自由发挥'}
        </p>

        {aiChecked && !canCreate && (
          <div className="wish-prereq">
            <div className={`wish-prereq-item ${aiReady ? 'ok' : 'warn'}`}>
              <span className="wish-prereq-dot" />
              <span>
                AI 模型：{aiReady ? `已配置（${aiStatus?.ai.model || '已就绪'}）` : '未配置（请先填写接口地址、模型名与 API Key）'}
              </span>
            </div>
            <div className={`wish-prereq-item ${blenderReady ? 'ok' : 'warn'}`}>
              <span className="wish-prereq-dot" />
              <span>
                Blender：
                {blenderReady
                  ? `已就绪（${aiStatus?.blender.version || 'Blender'}）`
                  : blenderInstalling
                    ? `后台自动安装中（${Math.round((blenderInstall?.progress || 0) * 100)}%）…`
                    : '未就绪（正在尝试后台自动安装，或运行 npm run blender:install）'}
              </span>
            </div>
          </div>
        )}

        <input
          ref={inputRef}
          className="wish-input ctl"
          placeholder={canCreate ? '例如：梦幻彩虹城堡、樱花村庄与瀑布海湾' : '请先完成上方前置条件'}
          value={wish}
          disabled={!canCreate}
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
          {aiChecked && !aiReady ? (
            <button
              className="wish-submit ctl"
              onClick={() => {
                onClose();
                onOpenModels();
              }}
            >
              去配置模型
            </button>
          ) : (
            <button className="wish-submit ctl" disabled={!canCreate} onClick={submit}>
              {!aiChecked ? '检查中…' : !blenderReady ? (blenderInstalling ? 'Blender 准备中…' : 'Blender 未就绪') : '确认开拓'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
