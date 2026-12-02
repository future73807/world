import { useEffect, useMemo, useState } from 'react';

interface LoadingScreenProps {
  progress: number; // 0..1
  statusText: string;
  reveal?: boolean;
  title?: string;
  subtitle?: string;
}

interface MistLobe {
  id: number;
  x: number; // %
  y: number; // %
  w: number; // vw
  h: number; // vw
  variant: 0 | 1 | 2;
  flip: boolean;
  dx: number; // vw exit travel
  dy: number; // vh exit travel
  delay: number; // ms exit delay
  swirlDur: number; // s
  swirlPhase: number; // s
  swirlX: number; // px
  swirlY: number; // px
  shade: number; // subtle blue-mist belly opacity
}

const POETIC_TIPS = [
  '按住左 Ctrl 潜入蔚蓝海底，探索珊瑚礁与沉没石拱',
  '按 M 打开海图，点击任意蓝色海域即可许愿开拓新岛',
  '晨曦、晴昼、金黄日落与星月之夜在岛屿上空缓缓流转',
  '在海边按 E 许下愿望，迷雾将逐层雕塑地形与专属建筑',
  '按住 Shift 或右键轻盈奔跑，点击体力条可向前冲刺',
  '按 I 翻开旅人手册，查看群岛生态与深海探索秘籍',
];

function seeded(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Soft multi-puff mist-cloud silhouette with organic scalloped contours and
 * zero circular clip edges or hard crescent rims.
 */
function MistCloudPuff({ id, variant, shade }: { id: number; variant: 0 | 1 | 2; shade: number }) {
  const coreId = `mist-core-${id}`;
  const bellyId = `mist-belly-${id}`;
  return (
    <svg viewBox="0 0 360 200" className="mist-lobe-svg" aria-hidden>
      <defs>
        <radialGradient id={coreId} cx="50%" cy="46%" r="50%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
          <stop offset="36%" stopColor="#ffffff" stopOpacity="0.86" />
          <stop offset="68%" stopColor="#f4fbff" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#edf8ff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={bellyId} cx="50%" cy="56%" r="50%">
          <stop offset="0%" stopColor="#cde6f7" stopOpacity={shade * 0.72} />
          <stop offset="58%" stopColor="#dff1fc" stopOpacity={shade * 0.28} />
          <stop offset="100%" stopColor="#eaf6fd" stopOpacity="0" />
        </radialGradient>
      </defs>

      {variant === 0 && (
        <g>
          <ellipse cx="182" cy="128" rx="156" ry="52" fill={`url(#${bellyId})`} />
          <ellipse cx="116" cy="108" rx="94" ry="58" fill={`url(#${coreId})`} />
          <ellipse cx="186" cy="84" rx="108" ry="66" fill={`url(#${coreId})`} />
          <ellipse cx="252" cy="108" rx="92" ry="56" fill={`url(#${coreId})`} />
          <ellipse cx="176" cy="122" rx="126" ry="54" fill={`url(#${coreId})`} />
        </g>
      )}

      {variant === 1 && (
        <g>
          <ellipse cx="176" cy="132" rx="160" ry="48" fill={`url(#${bellyId})`} />
          <ellipse cx="102" cy="112" rx="86" ry="54" fill={`url(#${coreId})`} />
          <ellipse cx="164" cy="90" rx="104" ry="62" fill={`url(#${coreId})`} />
          <ellipse cx="236" cy="92" rx="98" ry="60" fill={`url(#${coreId})`} />
          <ellipse cx="192" cy="120" rx="130" ry="52" fill={`url(#${coreId})`} />
        </g>
      )}

      {variant === 2 && (
        <g>
          <ellipse cx="180" cy="126" rx="152" ry="54" fill={`url(#${bellyId})`} />
          <ellipse cx="124" cy="96" rx="98" ry="60" fill={`url(#${coreId})`} />
          <ellipse cx="204" cy="82" rx="102" ry="62" fill={`url(#${coreId})`} />
          <ellipse cx="256" cy="112" rx="88" ry="54" fill={`url(#${coreId})`} />
          <ellipse cx="168" cy="124" rx="124" ry="54" fill={`url(#${coreId})`} />
        </g>
      )}
    </svg>
  );
}

/**
 * Swirling cloud-mist loading veil (no opaque background card):
 * Overlapping soft multi-puff mist clouds blanket the live 3D world and drift
 * gently while loading, then swell and part outward a cloud at a time when `reveal`
 * turns true, leaving typography and slim progress floating cleanly over the mist.
 */
export function LoadingScreen({
  progress,
  statusText,
  reveal = false,
  title = '浮雾群岛',
  subtitle = 'MIST ISLES',
}: LoadingScreenProps) {
  const [tipIndex, setTipIndex] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setTipIndex((i) => (i + 1) % POETIC_TIPS.length);
    }, 3400);
    return () => window.clearInterval(id);
  }, []);

  const lobes = useMemo<MistLobe[]>(() => {
    const cols = 7;
    const rows = 6;
    const out: MistLobe[] = [];
    let idx = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        idx++;
        const jx = (seeded(idx * 3 + 1) - 0.5) * 16;
        const jy = (seeded(idx * 3 + 2) - 0.5) * 16;
        const x = -6 + (c / (cols - 1)) * 112 + jx;
        const y = -6 + (r / (rows - 1)) * 112 + jy;
        const w = 34 + seeded(idx * 5 + 3) * 18;
        const h = w * (0.58 + seeded(idx * 5 + 4) * 0.12);
        const cx = x - 50;
        const cy = y - 50;
        const dist = Math.hypot(cx, cy);
        const ang = dist > 1 ? Math.atan2(cy, cx) : seeded(idx * 7) * Math.PI * 2;
        const travel = 56 + seeded(idx * 7 + 5) * 30;
        // Center clouds part first, perimeter lingers slightly longer like natural mist lifting
        const delay = Math.round(dist * 7.5 + seeded(idx * 11) * 160);
        out.push({
          id: idx,
          x,
          y,
          w,
          h,
          variant: (idx % 3) as 0 | 1 | 2,
          flip: seeded(idx * 13) > 0.5,
          dx: Math.cos(ang) * travel,
          dy: Math.sin(ang) * travel * 0.85,
          delay,
          swirlDur: 7.5 + seeded(idx * 17) * 5.5,
          swirlPhase: -(seeded(idx * 19) * 9),
          swirlX: (seeded(idx * 23) > 0.5 ? 1 : -1) * (12 + seeded(idx * 29) * 16),
          swirlY: (seeded(idx * 31) - 0.5) * 14,
          shade: 0.24 + seeded(idx * 37) * 0.26,
        });
      }
    }
    return out;
  }, []);

  const pct = Math.max(0.04, Math.min(1, progress));
  const pctText = `${Math.round(pct * 100)}%`;

  return (
    <div className={`boot ${reveal ? 'reveal' : ''}`} role="status" aria-live="polite">
      <div className="boot-mist-base" aria-hidden />
      <div className="boot-mist" aria-hidden>
        {lobes.map((l) => (
          <div
            key={l.id}
            className="mist-lobe"
            style={{
              left: `${l.x}%`,
              top: `${l.y}%`,
              width: `${l.w}vw`,
              height: `${l.h}vw`,
              ['--dx' as string]: `${l.dx}vw`,
              ['--dy' as string]: `${l.dy}vh`,
              ['--delay' as string]: `${l.delay}ms`,
              ['--swirl-dur' as string]: `${l.swirlDur}s`,
              ['--swirl-phase' as string]: `${l.swirlPhase}s`,
              ['--swirl-x' as string]: `${l.swirlX}px`,
              ['--swirl-y' as string]: `${l.swirlY}px`,
              ['--flip' as string]: l.flip ? '-1' : '1',
            }}
          >
            <div className="mist-lobe-swirl">
              <MistCloudPuff id={l.id} variant={l.variant} shade={l.shade} />
            </div>
          </div>
        ))}
      </div>

      <div className="boot-inner">
        <h1 className="boot-title">{title}</h1>
        <div className="boot-sub">{subtitle}</div>

        <div className="boot-progress-wrap">
          <div className="boot-bar" aria-hidden>
            <span className="boot-bar-fill" style={{ width: `${pct * 100}%` }}>
              <span className="boot-bar-shimmer" />
            </span>
          </div>
          <div className="boot-meta">
            <span className="boot-status">{statusText}</span>
            <span className="boot-pct">{pctText}</span>
          </div>
        </div>

        <p className="boot-hint" key={tipIndex}>
          {POETIC_TIPS[tipIndex]}
        </p>
      </div>
    </div>
  );
}
