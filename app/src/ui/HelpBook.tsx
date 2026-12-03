import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconClose } from './icons';
import { CreationWishPlate, DayNightCyclePlate, DivingSeabedPlate, WorldBiomePlate } from './HelpIllustrations';
import { computePageCurl, easePageCurl } from '../lib/pageCurlMath';

interface HelpBookProps {
  open: boolean;
  onClose: () => void;
  /** Skip closing animation when immediately switching to another full-screen overlay (e.g. Map/Settings). */
  immediateClose?: boolean;
  /** Continuous backdrop visibility progress (0 = clear world, 1 = fully blurred modal) for synced HUD dissolve. */
  onBackdropProgress?: (progress: number) => void;
  /** Fired once the closing animation finishes and the book fully unmounts. */
  onExited?: () => void;
}

const KEY_ROWS: [string, string][] = [
  ['W A S D', '相对镜头方向移动'],
  ['鼠标 / 触控', '360° 自由环视'],
  ['鼠标滚轮', '拉近或推远镜头'],
  ['Shift / 右键', '轻盈奔跑（消耗体力）'],
  ['空格', '跳跃；在水下向上浮起'],
  ['按住 左 Ctrl', '潜入深海探索海底世界'],
  ['点击体力条', '向前小段冲刺'],
  ['E', '面向任意海域许愿开拓新岛'],
  ['M', '全屏海图（右下角开启创造模式可点击造岛）'],
  ['I / C / Esc', '旅人手册 · 设置 · 关闭当前页面'],
];

interface SheetDef {
  front: React.ReactNode;
  back: React.ReactNode;
}

type BookPhase = 'unmounted' | 'opening' | 'open' | 'closing';

const OPEN_ENTRY_DURATION = 120; // ms: closed leather book glides cleanly into place before cover lifts
const OPEN_SWING_DURATION = 640; // ms: 2026-11-29 3D cover swing (0deg -> -180deg) + center glide
const OPEN_BG_DURATION = 240; // ms: continuous optical blur pull (0px -> 14px)
const CLOSE_COVER_DURATION = 560; // ms: 2026-11-29 reverse cover fold (-180deg -> 0deg)
const CLOSE_BOOK_DURATION = 580; // ms: 2026-11-29 slide back to center
const CLOSE_FADE_DURATION = 220; // ms: post-close closed volume + optical blur release
const CURL_DURATION = 860; // ms: graceful single-leaf corner peel, diagonal roll, cushioned settle

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/** Exact cubic-bezier(x1, y1, x2, y2) timing curve matching CSS transitions frame-for-frame. */
function cubicBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  const t0 = clamp01(x);
  if (t0 === 0 || t0 === 1) return t0;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (u: number) => ((ax * u + bx) * u + cx) * u;
  const sampleDX = (u: number) => (3 * ax * u + 2 * bx) * u + cx;
  const sampleY = (u: number) => ((ay * u + by) * u + cy) * u;
  let u = t0;
  for (let i = 0; i < 6; i++) {
    const err = sampleX(u) - t0;
    const d = sampleDX(u);
    if (Math.abs(err) < 1e-5 || Math.abs(d) < 1e-6) break;
    u = clamp01(u - err / d);
  }
  return sampleY(u);
}

const easeOpen = (t: number) => cubicBezier(0.28, 0.06, 0.2, 1, t);
const easeClose = (t: number) => cubicBezier(0.32, 0.04, 0.22, 1, t);
const easeStd = (t: number) => cubicBezier(0.22, 1, 0.36, 1, t);

function TitleBoardContent() {
  return (
    <div className="board-inner">
      <span className="board-kicker">旅人手册</span>
      <h2 className="board-title">浮雾群岛</h2>
      <div className="board-rule" />
      <p className="board-sub">山海、深潜与造物 · 典藏版</p>
      <svg className="board-emblem" viewBox="0 0 120 120" aria-hidden>
        <circle cx="60" cy="60" r="44" fill="none" stroke="#c3b394" strokeWidth="1.2" />
        <circle cx="60" cy="60" r="34" fill="none" stroke="#d8cbb0" strokeWidth="0.7" />
        <path d="M60 16 70 50 104 60 70 70 60 104 50 70 16 60 50 50Z" fill="#f4ecd9" stroke="#b9a887" strokeWidth="1.1" />
        <circle cx="60" cy="60" r="4.8" fill="#4cbcd6" />
      </svg>
    </div>
  );
}

/**
 * Help Book (I):
 * - Smooth v3 GPU-composited CSS cover open/close (closed leather volume -> open spread -> reverse fold shut)
 * - True continuous diagonal curled-edge inner page turn ("卷边翻页") driven via pageCurlMath.ts at locked 60fps
 *   with zero PPT strip slicing, zero text mirroring, and realistic curved highlight & cast shadows
 */
export function HelpBook({
  open,
  onClose,
  immediateClose = false,
  onBackdropProgress,
  onExited,
}: HelpBookProps) {
  const [phase, setPhase] = useState<BookPhase>(open ? 'opening' : 'unmounted');
  const [prevOpen, setPrevOpen] = useState(open);
  const [flipped, setFlipped] = useState(0); // 0..sheets.length
  const [activeTurn, setActiveTurn] = useState<{ sheet: number; nextFlipped: number; dir: 1 | -1 } | null>(null);

  // Synchronous render-time phase sync eliminates the 1-frame blank gap when opening or closing
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setActiveTurn(null);
      setFlipped(0);
      setPhase('opening');
    } else if (immediateClose) {
      setActiveTurn(null);
      setPhase('unmounted');
    } else if (phase !== 'unmounted' && phase !== 'closing') {
      if (activeTurn) {
        setFlipped(activeTurn.nextFlipped);
        setActiveTurn(null);
      }
      setPhase('closing');
    }
  } else if (!open && immediateClose && phase !== 'unmounted') {
    setActiveTurn(null);
    setPhase('unmounted');
  }

  const overlayRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const perspectiveRef = useRef<HTMLDivElement>(null);
  const bookRef = useRef<HTMLDivElement>(null);
  const coverRef = useRef<HTMLDivElement>(null);
  const shellLeftRef = useRef<HTMLDivElement>(null);
  const halfLeftRef = useRef<HTMLDivElement>(null);
  const arrowLeftRef = useRef<HTMLButtonElement>(null);
  const arrowRightRef = useRef<HTMLButtonElement>(null);
  const curlFrontRef = useRef<HTMLDivElement>(null);
  const curlBackWrapRef = useRef<HTMLDivElement>(null);
  const curlBackRef = useRef<HTMLDivElement>(null);
  const curlCreaseRef = useRef<HTMLDivElement>(null);
  const curlUnderShadowRef = useRef<HTMLDivElement>(null);
  const curlLandingPeelRef = useRef<HTMLSpanElement>(null);

  const coverRafRef = useRef(0);
  const handoffRafRef = useRef(0);
  const turnRafRef = useRef(0);
  const turnAnimRef = useRef<{ sheet: number; nextFlipped: number; dir: 1 | -1; start: number } | null>(null);
  const animStateRef = useRef({ entry: 0, openK: 0, bg: 0, arrow: 0 });
  const wasMountedRef = useRef(open);
  const flippedRef = useRef(0);
  flippedRef.current = flipped;
  const phaseRef = useRef<BookPhase>(phase);
  phaseRef.current = phase;
  const onBackdropProgressRef = useRef(onBackdropProgress);
  onBackdropProgressRef.current = onBackdropProgress;
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;

  const applyCoverFrame = useCallback(
    (opts: {
      bg: number;
      entry: number;
      bookK: number;
      openK: number;
      arrowOp: number;
      coverVisible: boolean;
      shellLeftVisible: boolean;
      shellLeftShadow: boolean;
      halfLeftVisible: boolean;
    }) => {
      const bg = clamp01(opts.bg);
      const entry = clamp01(opts.entry);
      const bookK = clamp01(opts.bookK);
      const openK = clamp01(opts.openK);
      const arrowOp = clamp01(opts.arrowOp);

      if (backdropRef.current) {
        const blurPx = 14 * bg;
        const aInner = 0.34 * bg;
        const aOuter = 0.56 * bg;
        backdropRef.current.style.background =
          bg > 0.001
            ? `radial-gradient(90% 80% at 50% 45%, rgba(18, 46, 54, ${aInner.toFixed(3)}), rgba(10, 30, 36, ${aOuter.toFixed(3)}))`
            : 'none';
        const bf = blurPx > 0.05 ? `blur(${blurPx.toFixed(2)}px) saturate(${(1 + 0.06 * bg).toFixed(3)})` : 'none';
        backdropRef.current.style.backdropFilter = bf;
        (backdropRef.current.style as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter = bf;
      }
      onBackdropProgressRef.current?.(bg);

      if (perspectiveRef.current) {
        // Keep perspective wrapper completely free of opacity stacking contexts during the entire 3D swing
        perspectiveRef.current.style.opacity = entry < 0.999 ? entry.toFixed(3) : '';
      }
      if (bookRef.current) {
        const txPct = -25 * (1 - bookK);
        const tyPx = 14 * (1 - entry);
        const scale = 0.91 + 0.04 * entry + 0.05 * bookK;
        bookRef.current.style.transform =
          tyPx > 0.02
            ? `translateX(${txPct.toFixed(3)}%) translateY(${tyPx.toFixed(2)}px) scale(${scale.toFixed(4)})`
            : `translateX(${txPct.toFixed(3)}%) scale(${scale.toFixed(4)})`;
      }
      if (coverRef.current) {
        const coverDeg = -180 * openK;
        // Lift gently off Z=0 only mid-swing; exact Z=0 at 0deg and -180deg ensures 0.000px perspective jump on handoff
        const liftZ = Math.sin(openK * Math.PI) * 3;
        coverRef.current.style.transform =
          liftZ > 0.01
            ? `translateZ(${liftZ.toFixed(2)}px) rotateY(${coverDeg.toFixed(2)}deg)`
            : `rotateY(${coverDeg.toFixed(2)}deg)`;
        coverRef.current.style.visibility = opts.coverVisible ? 'visible' : 'hidden';
        coverRef.current.style.zIndex = opts.coverVisible ? '45' : '5';
      }
      if (shellLeftRef.current) {
        shellLeftRef.current.style.opacity = opts.shellLeftVisible ? '1' : '0';
        shellLeftRef.current.style.boxShadow = opts.shellLeftShadow ? '' : 'none';
      }
      if (halfLeftRef.current) {
        halfLeftRef.current.style.opacity = opts.halfLeftVisible ? '1' : '0';
        halfLeftRef.current.style.pointerEvents = opts.halfLeftVisible ? 'auto' : 'none';
      }
      if (arrowLeftRef.current) {
        arrowLeftRef.current.style.opacity = arrowOp.toFixed(3);
      }
      if (arrowRightRef.current) {
        arrowRightRef.current.style.opacity = arrowOp.toFixed(3);
      }
    },
    [],
  );

  // Clean up active curl timer & notify parent whenever HelpBook unmounts
  useLayoutEffect(() => {
    if (phase === 'unmounted') {
      cancelAnimationFrame(coverRafRef.current);
      cancelAnimationFrame(handoffRafRef.current);
      cancelAnimationFrame(turnRafRef.current);
      turnAnimRef.current = null;
      animStateRef.current = { entry: 0, openK: 0, bg: 0, arrow: 0 };
      if (wasMountedRef.current) {
        wasMountedRef.current = false;
        onBackdropProgressRef.current?.(0);
        onExitedRef.current?.();
      }
      return;
    }

    wasMountedRef.current = true;
    cancelAnimationFrame(coverRafRef.current);
    cancelAnimationFrame(handoffRafRef.current);

    if (phase === 'opening') {
      cancelAnimationFrame(turnRafRef.current);
      turnAnimRef.current = null;

      const startBg = animStateRef.current.bg;
      const startEntry = animStateRef.current.entry;
      const startOpenK = animStateRef.current.openK;
      const entryDur = startEntry > 0.98 ? 0 : OPEN_ENTRY_DURATION * (1 - startEntry);
      const swingDur = Math.max(120, OPEN_SWING_DURATION * (1 - startOpenK));
      const totalDur = entryDur + swingDur;

      // Paint initial frame synchronously before browser paint (0 blank frames)
      applyCoverFrame({
        bg: startBg,
        entry: startEntry,
        bookK: startOpenK,
        openK: startOpenK,
        arrowOp: 0,
        coverVisible: true,
        shellLeftVisible: false,
        shellLeftShadow: true,
        halfLeftVisible: false,
      });

      const start = performance.now();
      const tick = (now: number) => {
        const elapsed = Math.max(0, now - start);
        const bg = startBg + (1 - startBg) * easeStd(elapsed / OPEN_BG_DURATION);
        const entry = entryDur <= 0 ? 1 : startEntry + (1 - startEntry) * easeStd(elapsed / entryDur);
        const swingRaw = clamp01((elapsed - entryDur) / swingDur);
        const openK = startOpenK + (1 - startOpenK) * easeOpen(swingRaw);
        const arrowOp = easeStd((elapsed - (totalDur - 160)) / 160);
        animStateRef.current = { entry, openK, bg, arrow: arrowOp };

        if (elapsed >= totalDur) {
          animStateRef.current = { entry: 1, openK: 1, bg: 1, arrow: 1 };
          // Double-buffered handoff Frame N: reveal pixel-identical static left half underneath opaque cover first
          applyCoverFrame({
            bg: 1,
            entry: 1,
            bookK: 1,
            openK: 1,
            arrowOp: 1,
            coverVisible: true,
            shellLeftVisible: true,
            shellLeftShadow: false,
            halfLeftVisible: true,
          });
          // Handoff Frame N+1: lower cover & restore single drop-shadow cleanly once static left layer is composited
          handoffRafRef.current = requestAnimationFrame(() => {
            applyCoverFrame({
              bg: 1,
              entry: 1,
              bookK: 1,
              openK: 1,
              arrowOp: 1,
              coverVisible: false,
              shellLeftVisible: true,
              shellLeftShadow: true,
              halfLeftVisible: true,
            });
            setPhase('open');
          });
          return;
        }

        applyCoverFrame({
          bg,
          entry,
          bookK: openK,
          openK,
          arrowOp,
          coverVisible: true,
          shellLeftVisible: false,
          shellLeftShadow: true,
          halfLeftVisible: false,
        });
        coverRafRef.current = requestAnimationFrame(tick);
      };
      coverRafRef.current = requestAnimationFrame(tick);
      return () => {
        cancelAnimationFrame(coverRafRef.current);
        cancelAnimationFrame(handoffRafRef.current);
      };
    }

    if (phase === 'open') {
      animStateRef.current = { entry: 1, openK: 1, bg: 1, arrow: 1 };
      applyCoverFrame({
        bg: 1,
        entry: 1,
        bookK: 1,
        openK: 1,
        arrowOp: 1,
        coverVisible: false,
        shellLeftVisible: true,
        shellLeftShadow: true,
        halfLeftVisible: true,
      });
      return;
    }

    if (phase === 'closing') {
      cancelAnimationFrame(turnRafRef.current);
      turnAnimRef.current = null;

      const fromEntry = animStateRef.current.entry;
      const fromOpenK = animStateRef.current.openK;
      const fromBg = animStateRef.current.bg;
      const fromArrow = animStateRef.current.arrow;
      const coverDur = fromOpenK > 0.01 ? Math.max(120, CLOSE_COVER_DURATION * fromOpenK) : 0;
      const bookDur = fromOpenK > 0.01 ? Math.max(120, CLOSE_BOOK_DURATION * fromOpenK) : 0;
      const totalDur = coverDur + CLOSE_FADE_DURATION;
      const wasFullyOpen = fromOpenK >= 0.999;

      // Double-buffered handoff Frame 0: raise pixel-identical cover ON TOP of static left half (0 pixels change)
      applyCoverFrame({
        bg: fromBg,
        entry: fromEntry,
        bookK: fromOpenK,
        openK: fromOpenK,
        arrowOp: fromArrow,
        coverVisible: true,
        shellLeftVisible: wasFullyOpen,
        shellLeftShadow: false,
        halfLeftVisible: wasFullyOpen,
      });

      const start = performance.now();
      const tick = (now: number) => {
        const elapsed = Math.max(16, now - start);
        const kCover = coverDur <= 0 ? 1 : easeClose(elapsed / coverDur);
        const kBook = bookDur <= 0 ? 1 : easeClose(elapsed / bookDur);
        const curOpenK = fromOpenK * (1 - kCover);
        const curBookK = fromOpenK * (1 - kBook);
        const arrowOp = fromArrow * (1 - easeStd(elapsed / 130));
        const fadeK = elapsed > coverDur ? easeStd((elapsed - coverDur) / CLOSE_FADE_DURATION) : 0;
        const entry = fromEntry * (1 - fadeK);
        const bg = fromBg * (1 - fadeK);
        animStateRef.current = { entry, openK: curOpenK, bg, arrow: arrowOp };

        if (elapsed >= totalDur) {
          animStateRef.current = { entry: 0, openK: 0, bg: 0, arrow: 0 };
          applyCoverFrame({
            bg: 0,
            entry: 0,
            bookK: 0,
            openK: 0,
            arrowOp: 0,
            coverVisible: true,
            shellLeftVisible: false,
            shellLeftShadow: true,
            halfLeftVisible: false,
          });
          setPhase('unmounted');
          return;
        }

        // Frame 1+: cover is now composited & lifting; hide static left half seamlessly underneath
        applyCoverFrame({
          bg,
          entry,
          bookK: curBookK,
          openK: curOpenK,
          arrowOp,
          coverVisible: true,
          shellLeftVisible: false,
          shellLeftShadow: true,
          halfLeftVisible: false,
        });
        coverRafRef.current = requestAnimationFrame(tick);
      };
      coverRafRef.current = requestAnimationFrame(tick);
      return () => {
        cancelAnimationFrame(coverRafRef.current);
        cancelAnimationFrame(handoffRafRef.current);
      };
    }
  }, [phase, applyCoverFrame]);

  const sheets = useMemo<SheetDef[]>(
    () => [
      // Leaf 0: Page 1 (Front) & Page 2 (Back)
      {
        front: (
          <div className="book-page-content">
            <div className="folio">1</div>
            <div className="book-kicker">群岛风光</div>
            <h3 className="book-h">山海共生的大陆</h3>
            <p className="book-lead">森林、草甸、雪峰、火山、大漠、沼泽与内陆湖泊，在同一片群岛自然衔接。</p>
            <WorldBiomePlate />
            <p className="book-p tight">
              你在温暖开阔的草甸海岸醒来。向北望去是皑皑雪峰与冰川苔原，向东是炙热火山与大漠红岩，向南则是密林、雨林、幽邃沼泽与清澈内陆湖泊。
            </p>
            <p className="book-p tight">
              天空随昼夜缓缓流转，清晨薄雾、正午碧空、金黄晚霞与璀璨星夜交替更迭，太阳与月光会在草地与沙滩上投下柔和的史莱姆身影。
            </p>
          </div>
        ),
        back: (
          <div className="book-page-content">
            <div className="folio">2</div>
            <div className="book-kicker">操作指南</div>
            <h3 className="book-h">步履、视角与快捷键</h3>
            <p className="book-lead">键鼠与触控共用同一套流畅操控。</p>
            <div className="book-keys">
              {KEY_ROWS.map(([k, v]) => (
                <div className="book-key-row" key={k}>
                  <span className="book-key">{k}</span>
                  <span>{v}</span>
                </div>
              ))}
            </div>
            <div className="book-note">
              <b>小贴士</b>
              <span>点击右上角图标或直接按键盘快捷键即可切页；按 Alt 可临时释放鼠标指针。</span>
            </div>
          </div>
        ),
      },
      // Leaf 1: Page 3 (Front) & Page 4 (Back)
      {
        front: (
          <div className="book-page-content">
            <div className="folio">3</div>
            <div className="book-kicker">深海探索</div>
            <h3 className="book-h">潜入珊瑚海底</h3>
            <p className="book-lead">海面之下藏着另一重明澈天地——按住左 Ctrl 潜向海底，空格随时上浮。</p>
            <DivingSeabedPlate />
            <p className="book-p tight">
              游进近海或海湾深水后，按住 <b>左 Ctrl</b>（或 F / X）即可优雅下潜，气泡随身形袅袅升向流动的海面。海底铺满珊瑚群、摇曳海草、海星、莹蓝水晶与沉没石拱。
            </p>
            <div className="book-note">
              <b>水下闭气</b>
              <span>潜入深海时，史莱姆头顶的蓝条即剩余气息；放开下潜键或按住空格可顺势上浮换气。</span>
            </div>
          </div>
        ),
        back: (
          <div className="book-page-content">
            <div className="folio">4</div>
            <div className="book-kicker">海面造物</div>
            <h3 className="book-h">分层生成与内置建模</h3>
            <p className="book-lead">不再局限于地图边缘——只要眼前是海水，就能随时许愿造岛。</p>
            <CreationWishPlate />
            <p className="book-p tight">
              面向任意开阔海域按 <b>E</b>，或在全屏海图（<b>M</b>）点击右下角开启「创造模式」后点击任意蓝色海域，写下愿望（例如“彩虹湖泊”或“冰封水晶峰”）。
            </p>
            <p className="book-p tight">
              造物按三层推进：先依据愿望雕塑地貌轮廓与海拔，再铺设生态植被与地标，若预设库缺少独特建筑，内置 3D 建模引擎会自动现场构建模型并落入世界。
            </p>
          </div>
        ),
      },
      // Leaf 2: Page 5 (Front) & Page 6 (Back)
      {
        front: (
          <div className="book-page-content">
            <div className="folio">5</div>
            <div className="book-kicker">海图与昼夜</div>
            <h3 className="book-h">云海地图与时间流转</h3>
            <DayNightCyclePlate />
            <p className="book-p tight">
              <b>全屏海图（M）</b>：默认左键拖动平移、滚轮缩放；点击右下角「创造模式」后，点击任意蓝色海域即可直接许愿开拓新岛。
            </p>
            <p className="book-p tight">
              <b>昼夜流转</b>：世界时间以十倍现实流速流转；打开 <b>设置（C）</b> 后点击标题旁的时间徽章，可切换晨曦、晴昼、落日与星夜，亦可定格心仪光影。
            </p>
            <div className="book-note">
              <b>模型配置与存档</b>
              <span>在设置（C）点击「模型配置」可配置 OpenAI / Anthropic / Gemini 接口与思考模式；所有开拓岛屿自动保存在本机。</span>
            </div>
          </div>
        ),
        back: (
          <div className="book-page-content book-colophon">
            <div className="folio">6</div>
            <div className="book-kicker">终章</div>
            <h3 className="book-h">祝旅途愉快</h3>
            <svg className="board-emblem" viewBox="0 0 120 120" aria-hidden>
              <circle cx="60" cy="60" r="44" fill="none" stroke="#c3b394" strokeWidth="1.2" />
              <circle cx="60" cy="60" r="34" fill="none" stroke="#d8cbb0" strokeWidth="0.8" />
              <path d="M60 16 70 50 104 60 70 70 60 104 50 70 16 60 50 50Z" fill="#f4ecd9" stroke="#b9a887" strokeWidth="1.1" />
              <circle cx="60" cy="60" r="5" fill="#59b5c9" />
            </svg>
            <p className="book-lead" style={{ marginTop: 18 }}>
              风从雾海吹来，每一朵云下都藏着新的海岸。
            </p>
          </div>
        ),
      },
    ],
    [],
  );

  const totalSheets = sheets.length;

  /** Applies exact diagonal curled-edge geometry directly to DOM refs at 60fps. */
  const applyCurlPose = useCallback((progress: number, dir: 1 | -1) => {
    const book = bookRef.current;
    const W = book ? book.clientWidth * 0.5 : 540;
    const H = book ? book.clientHeight : 640;
    const st = computePageCurl(progress, dir, W, H);

    if (curlFrontRef.current) {
      curlFrontRef.current.style.clipPath = st.frontClip;
    }

    if (curlBackRef.current) {
      curlBackRef.current.style.clipPath = st.backClip;
      curlBackRef.current.style.transform =
        `translate3d(${st.backOriginX.toFixed(2)}px, ${st.backOriginY.toFixed(2)}px, 0) ` +
        `rotate(${st.backRotateDeg.toFixed(3)}deg)`;
    }

    if (curlBackWrapRef.current) {
      const k = st.curlIntensity;
      const dx = (dir === 1 ? -12 : 12) * k;
      const dy = 14 * k;
      const blur = 2 + 18 * k;
      const dropAlpha = (k * 0.36).toFixed(3);
      curlBackWrapRef.current.style.filter =
        `drop-shadow(${dx.toFixed(2)}px ${dy.toFixed(2)}px ${blur.toFixed(2)}px rgba(38, 24, 10, ${dropAlpha}))`;
    }

    if (curlCreaseRef.current) {
      const bandW = 54 + st.curlIntensity * 82;
      curlCreaseRef.current.style.width = `${bandW.toFixed(1)}px`;
      curlCreaseRef.current.style.opacity = Math.pow(st.curlIntensity, 1.45).toFixed(3);
      // .curl-crease-band has top:-120% & height:240% so its 50% center is already at y=0
      curlCreaseRef.current.style.transform =
        `translate3d(${st.creaseLocalX.toFixed(2)}px, ${st.creaseLocalY.toFixed(2)}px, 0) ` +
        `rotate(${st.creaseLocalAngleDeg.toFixed(2)}deg)`;
    }

    if (curlUnderShadowRef.current) {
      curlUnderShadowRef.current.style.width = `${st.underShadowWidthPx.toFixed(1)}px`;
      curlUnderShadowRef.current.style.opacity = st.underShadowOpacity.toFixed(3);
      // .curl-under-shadow has top:-120% & height:240% so its 50% center is already at y=0
      curlUnderShadowRef.current.style.transform =
        `translate3d(${st.foldMidX.toFixed(2)}px, ${st.foldMidY.toFixed(2)}px, 0) ` +
        `rotate(${st.foldNormalDeg.toFixed(2)}deg)`;
    }

    if (curlLandingPeelRef.current) {
      const t = Math.max(0, Math.min(1, (st.progress - 0.72) / 0.24));
      curlLandingPeelRef.current.style.opacity = (t * t * (3 - 2 * t)).toFixed(3);
    }
  }, []);

  // Synchronously position the freshly mounted curl DOM before first paint (zero 1-frame flash)
  useLayoutEffect(() => {
    if (activeTurn) {
      applyCurlPose(0.024, activeTurn.dir);
    }
  }, [activeTurn, applyCurlPose]);

  const flip = useCallback(
    (dir: 1 | -1) => {
      if (phaseRef.current !== 'open') return;
      let baseFlipped = flippedRef.current;

      // Responsive rapid flipping once current curl is past 58%
      if (turnAnimRef.current) {
        const elapsed = performance.now() - turnAnimRef.current.start;
        if (elapsed < CURL_DURATION * 0.58) return;
        cancelAnimationFrame(turnRafRef.current);
        baseFlipped = turnAnimRef.current.nextFlipped;
        turnAnimRef.current = null;
        flippedRef.current = baseFlipped;
        setFlipped(baseFlipped);
      }

      const next = Math.max(0, Math.min(totalSheets, baseFlipped + dir));
      if (next === baseFlipped) return;

      const sheetIdx = dir === 1 ? baseFlipped : next;
      const start = performance.now();
      turnAnimRef.current = { sheet: sheetIdx, nextFlipped: next, dir, start };
      setActiveTurn({ sheet: sheetIdx, nextFlipped: next, dir });

      const step = (now: number) => {
        const a = turnAnimRef.current;
        if (!a) return;
        const raw = Math.min(1, (now - a.start) / CURL_DURATION);
        const eased = easePageCurl(raw);
        applyCurlPose(eased, a.dir);

        if (raw >= 1) {
          turnAnimRef.current = null;
          flippedRef.current = a.nextFlipped;
          setFlipped(a.nextFlipped);
          setActiveTurn(null);
          return;
        }
        turnRafRef.current = requestAnimationFrame(step);
      };

      turnRafRef.current = requestAnimationFrame((now) => {
        if (turnAnimRef.current) turnAnimRef.current.start = now;
        applyCurlPose(0.015, dir);
        turnRafRef.current = requestAnimationFrame(step);
      });
    },
    [totalSheets, applyCurlPose],
  );

  useEffect(() => {
    return () => {
      cancelAnimationFrame(coverRafRef.current);
      cancelAnimationFrame(handoffRafRef.current);
      cancelAnimationFrame(turnRafRef.current);
    };
  }, []);

  useEffect(() => {
    if (phase !== 'open') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyA' || e.code === 'ArrowLeft') flip(-1);
      else if (e.code === 'KeyD' || e.code === 'ArrowRight') flip(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, flip]);

  useLayoutEffect(() => {
    if (phase === 'open') {
      if (arrowLeftRef.current) arrowLeftRef.current.style.opacity = '1';
      if (arrowRightRef.current) arrowRightRef.current.style.opacity = '1';
    }
  }, [phase, flipped, activeTurn]);

  if (phase === 'unmounted') return null;

  // Static left & right pages visible underneath the curling sheet
  const leftSheetIdx = activeTurn
    ? activeTurn.dir === 1
      ? flipped - 1
      : activeTurn.sheet - 1
    : flipped - 1;
  const rightSheetIdx = activeTurn
    ? activeTurn.dir === 1
      ? activeTurn.sheet + 1
      : flipped
    : flipped;

  const isOpen = phase === 'open';
  const showPrevArrow = activeTurn ? activeTurn.nextFlipped > 0 : flipped > 0;
  const showNextArrow = activeTurn ? activeTurn.nextFlipped < totalSheets : flipped < totalSheets;

  // Inner face of the hinged leather hardcover matches .book-half.left pixel-for-pixel (single spine shadow, same corner peel)
  const coverInnerContent =
    flipped > 0 ? (
      <div className="book-leaf-static back">
        {sheets[flipped - 1].back}
        <span className="book-corner-peel left landing-peel" aria-hidden>
          <span className="peel-fold" />
        </span>
      </div>
    ) : (
      <div className="book-board-face left">
        <TitleBoardContent />
      </div>
    );

  // Content on the curling sheet's Front (peeling away) and Back (curling over onto opposite side)
  const curlOriginContent = activeTurn
    ? activeTurn.dir === 1
      ? sheets[activeTurn.sheet].front
      : sheets[activeTurn.sheet].back
    : null;
  const curlLandingContent = activeTurn
    ? activeTurn.dir === 1
      ? sheets[activeTurn.sheet].back
      : sheets[activeTurn.sheet].front
    : null;

  return (
    <div
      ref={overlayRef}
      className={`book-overlay phase-${phase}`}
      role="dialog"
      aria-label="旅人手册"
      data-stage={phase}
      data-spread={flipped}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && isOpen) onClose();
      }}
    >
      <div ref={backdropRef} className="book-backdrop" aria-hidden />
      <div ref={perspectiveRef} className="book-perspective">
        <div ref={bookRef} className={`book book-v2 phase-${phase}`}>
          {/* Left & right hard leather boards + page block stacks */}
          <div ref={shellLeftRef} className="book-shell-left" aria-hidden />
          <div className="book-shell-right" aria-hidden />

          {/* Left static half: inside front title board (spread 0) or turned sheet back pages */}
          <div ref={halfLeftRef} className="book-half left">
            {leftSheetIdx >= 0 ? (
              <div className="book-leaf-static back">
                {sheets[leftSheetIdx].back}
                <button
                  className={`book-corner-peel left ctl ${!isOpen || activeTurn ? 'turning' : ''}`}
                  onClick={() => flip(-1)}
                  tabIndex={!isOpen || activeTurn ? -1 : 0}
                  aria-label="翻回上一页"
                  title="点击卷页翻回上一页"
                >
                  <span className="peel-fold" />
                </button>
              </div>
            ) : (
              <div className="book-board-face left">
                <TitleBoardContent />
              </div>
            )}
          </div>

          {/* Right static half: active right page or inside back cover (close X lives ON the page) */}
          <div className="book-half right">
            {rightSheetIdx < totalSheets ? (
              <div className="book-leaf-static front">
                {sheets[rightSheetIdx].front}
                <button className="book-cross ctl" onClick={onClose} aria-label="关闭手册">
                  <IconClose size={20} />
                </button>
                <button
                  className={`book-corner-peel right ctl ${!isOpen || activeTurn ? 'turning' : ''}`}
                  onClick={() => flip(1)}
                  tabIndex={!isOpen || activeTurn ? -1 : 0}
                  aria-label="翻到下一页"
                  title="点击卷页翻到下一页"
                >
                  <span className="peel-fold" />
                </button>
              </div>
            ) : (
              <div className="book-board-face right">
                <div className="board-inner back-cover">
                  <span className="board-kicker">已翻至末页</span>
                  <div className="board-rule" />
                  <p className="board-sub">愿迷雾为你展开新的海岸</p>
                </div>
                <button className="book-cross ctl" onClick={onClose} aria-label="关闭手册">
                  <IconClose size={20} />
                </button>
              </div>
            )}
          </div>

          {/* Hinged walnut-leather front hardcover: ONE solid board (outer leather + inner leather & endpaper) */}
          <div ref={coverRef} className="book-front-cover" aria-hidden>
            <div className="cover-outer">
              <div className="cover-spine-band" />
              <div className="cover-outer-frame">
                <span className="cover-outer-kicker">旅人手册</span>
                <h2 className="cover-outer-title">浮雾群岛</h2>
                <div className="cover-outer-rule" />
                <svg className="cover-outer-emblem" viewBox="0 0 120 120" aria-hidden>
                  <circle cx="60" cy="60" r="44" fill="none" stroke="rgba(232,208,154,0.65)" strokeWidth="1.2" />
                  <circle cx="60" cy="60" r="34" fill="none" stroke="rgba(232,208,154,0.36)" strokeWidth="0.8" />
                  <path
                    d="M60 16 70 50 104 60 70 70 60 104 50 70 16 60 50 50Z"
                    fill="rgba(232,208,154,0.16)"
                    stroke="rgba(236,214,162,0.82)"
                    strokeWidth="1.15"
                  />
                  <circle cx="60" cy="60" r="4.8" fill="#e8cf96" />
                </svg>
                <span className="cover-outer-sub">MIST ISLES · FIELD GUIDE</span>
              </div>
            </div>

            <div className="cover-inner">
              <div className="cover-inner-page">{coverInnerContent}</div>
            </div>
          </div>

          {/* Continuous diagonal curled-edge page turn ("卷边翻页") */}
          {activeTurn && (
            <div className="curl-stage" aria-hidden>
              {/* Soft cast shadow on newly revealed underneath page, clipped neatly to book half */}
              <div className={`curl-under-clip ${activeTurn.dir === 1 ? 'right' : 'left'}`}>
                <div ref={curlUnderShadowRef} className="curl-under-shadow" />
              </div>

              {/* Remaining uncurled portion of the origin page (carries close X when curling away from right) */}
              <div
                ref={curlFrontRef}
                className={`curl-front ${activeTurn.dir === 1 ? 'right' : 'left'}`}
              >
                <div className={`book-leaf-static ${activeTurn.dir === 1 ? 'front' : 'back'}`}>
                  {curlOriginContent}
                  {activeTurn.dir === 1 && (
                    <span className="book-cross" aria-hidden>
                      <IconClose size={20} />
                    </span>
                  )}
                </div>
              </div>

              {/* Curled-over underside rolling smoothly across the spine with unclipped silhouette drop-shadow */}
              <div ref={curlBackWrapRef} className="curl-back-wrap">
                <div
                  ref={curlBackRef}
                  className={`curl-back ${activeTurn.dir === 1 ? 'dir-next' : 'dir-prev'}`}
                >
                  <div className={`book-leaf-static ${activeTurn.dir === 1 ? 'back' : 'front'}`}>
                    {curlLandingContent}
                    {activeTurn.dir === -1 && (
                      <span className="book-cross" aria-hidden>
                        <IconClose size={20} />
                      </span>
                    )}
                    <span
                      ref={curlLandingPeelRef}
                      className={`book-corner-peel landing-peel ${activeTurn.dir === 1 ? 'left' : 'right'}`}
                      style={{ opacity: 0 }}
                      aria-hidden
                    >
                      <span className="peel-fold" />
                    </span>
                  </div>
                  <div ref={curlCreaseRef} className="curl-crease-band" />
                </div>
              </div>
            </div>
          )}

          {/* Side navigation arrows (opacity driven smoothly via rAF so they never pop on/off) */}
          {showPrevArrow && (
            <button
              ref={arrowLeftRef}
              className="book-arrow left ctl"
              onClick={() => flip(-1)}
              aria-label="上一页"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14.5 5 8 12l6.5 7" />
              </svg>
            </button>
          )}
          {showNextArrow && (
            <button
              ref={arrowRightRef}
              className="book-arrow right ctl"
              onClick={() => flip(1)}
              aria-label="下一页"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9.5 5 16 12l-6.5 7" />
              </svg>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

