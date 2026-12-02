import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconClose } from './icons';
import { CreationWishPlate, DayNightCyclePlate, DivingSeabedPlate, WorldBiomePlate } from './HelpIllustrations';
import { computePageCurl, easePageCurl } from '../lib/pageCurlMath';

interface HelpBookProps {
  open: boolean;
  onClose: () => void;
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

type BookStage = 'unmounted' | 'closed' | 'open' | 'closing';

const OPEN_HOLD_MS = 170; // show the closed walnut-leather cover clearly before swinging open
const CLOSE_UNMOUNT_MS = 780;
const CURL_DURATION = 860; // ms: graceful single-leaf corner peel, diagonal roll, cushioned settle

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
export function HelpBook({ open, onClose }: HelpBookProps) {
  const [stage, setStage] = useState<BookStage>(open ? 'closed' : 'unmounted');
  const [flipped, setFlipped] = useState(0); // 0..sheets.length
  const [activeTurn, setActiveTurn] = useState<{ sheet: number; nextFlipped: number; dir: 1 | -1 } | null>(null);

  const bookRef = useRef<HTMLDivElement>(null);
  const curlFrontRef = useRef<HTMLDivElement>(null);
  const curlBackWrapRef = useRef<HTMLDivElement>(null);
  const curlBackRef = useRef<HTMLDivElement>(null);
  const curlCreaseRef = useRef<HTMLDivElement>(null);
  const curlUnderShadowRef = useRef<HTMLDivElement>(null);

  const openTimer = useRef(0);
  const closeTimer = useRef(0);
  const turnRafRef = useRef(0);
  const turnAnimRef = useRef<{ sheet: number; nextFlipped: number; dir: 1 | -1; start: number } | null>(null);
  const flippedRef = useRef(0);
  flippedRef.current = flipped;
  const stageRef = useRef<BookStage>(stage);
  stageRef.current = stage;

  // Classic smooth closed-volume -> open-spread -> reverse-close cover lifecycle
  useEffect(() => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);

    if (open) {
      cancelAnimationFrame(turnRafRef.current);
      turnAnimRef.current = null;
      setActiveTurn(null);
      setFlipped(0);
      flippedRef.current = 0;
      setStage('closed');
      // Hold closed leather volume visibly for a beat so the cover-opening motion reads unmistakably
      openTimer.current = window.setTimeout(() => {
        setStage('open');
      }, OPEN_HOLD_MS);
      return () => {
        window.clearTimeout(openTimer.current);
      };
    }

    if (stageRef.current === 'unmounted') return;

    // Commit any in-flight page curl cleanly before folding shut
    cancelAnimationFrame(turnRafRef.current);
    if (turnAnimRef.current) {
      const doneFlipped = turnAnimRef.current.nextFlipped;
      turnAnimRef.current = null;
      setActiveTurn(null);
      setFlipped(doneFlipped);
      flippedRef.current = doneFlipped;
    }

    setStage('closing');
    closeTimer.current = window.setTimeout(() => {
      setStage('unmounted');
    }, CLOSE_UNMOUNT_MS);

    return () => window.clearTimeout(closeTimer.current);
  }, [open]);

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
      const dropAlpha = (st.curlIntensity * 0.36).toFixed(3);
      curlBackWrapRef.current.style.filter =
        st.curlIntensity > 0.01
          ? `drop-shadow(${dir === 1 ? -12 : 12}px 14px 20px rgba(38, 24, 10, ${dropAlpha}))`
          : 'none';
    }

    if (curlCreaseRef.current) {
      const bandW = 54 + st.curlIntensity * 82;
      curlCreaseRef.current.style.width = `${bandW.toFixed(1)}px`;
      curlCreaseRef.current.style.opacity = st.curlIntensity.toFixed(3);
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
  }, []);

  // Synchronously position the freshly mounted curl DOM before first paint (zero 1-frame flash)
  useLayoutEffect(() => {
    if (activeTurn) {
      applyCurlPose(0.004, activeTurn.dir);
    }
  }, [activeTurn, applyCurlPose]);

  const flip = useCallback(
    (dir: 1 | -1) => {
      if (stageRef.current !== 'open') return;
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
      window.clearTimeout(openTimer.current);
      window.clearTimeout(closeTimer.current);
      cancelAnimationFrame(turnRafRef.current);
    };
  }, []);

  useEffect(() => {
    if (stage !== 'open') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyA' || e.code === 'ArrowLeft') flip(-1);
      else if (e.code === 'KeyD' || e.code === 'ArrowRight') flip(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stage, flip]);

  if (stage === 'unmounted') return null;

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

  const isOpen = stage === 'open';
  const canPrev = isOpen && (activeTurn ? activeTurn.nextFlipped > 0 : flipped > 0);
  const canNext = isOpen && (activeTurn ? activeTurn.nextFlipped < totalSheets : flipped < totalSheets);

  // Inner face of the hinged leather cover always matches the exact active left spread
  const coverInnerContent =
    flipped > 0 ? (
      <div className="book-leaf-static back">{sheets[flipped - 1].back}</div>
    ) : (
      <TitleBoardContent />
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
      className={`book-overlay stage-${stage}`}
      role="dialog"
      aria-label="旅人手册"
      data-stage={stage}
      data-spread={flipped}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && isOpen) onClose();
      }}
    >
      <div className="book-perspective">
        <div ref={bookRef} className={`book book-v2 stage-${stage}`}>
          {/* Left & right hard leather boards + page block stacks */}
          <div className="book-shell-left" aria-hidden />
          <div className="book-shell-right" aria-hidden />

          {/* Left static half: inside front title board (spread 0) or turned sheet back pages */}
          <div className="book-half left">
            {leftSheetIdx >= 0 ? (
              <div className="book-leaf-static back">
                {sheets[leftSheetIdx].back}
                {canPrev && !activeTurn && (
                  <button
                    className="book-corner-peel left ctl"
                    onClick={() => flip(-1)}
                    aria-label="翻回上一页"
                    title="点击卷页翻回上一页"
                  >
                    <span className="peel-fold" />
                  </button>
                )}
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
                {canNext && !activeTurn && (
                  <button
                    className="book-corner-peel right ctl"
                    onClick={() => flip(1)}
                    aria-label="翻到下一页"
                    title="点击卷页翻到下一页"
                  >
                    <span className="peel-fold" />
                  </button>
                )}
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

          {/* Center stitched spine valley shading */}
          <div className="book-spine-crease" aria-hidden />

          {/* Hinged walnut-leather front cover (smooth GPU CSS open & reverse close) */}
          <div className="book-front-cover" aria-hidden>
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

            <div className="cover-inner">{coverInnerContent}</div>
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
                  </div>
                  <div ref={curlCreaseRef} className="curl-crease-band" />
                </div>
              </div>
            </div>
          )}

          {/* Side navigation arrows */}
          {canPrev && (
            <button className="book-arrow left ctl" onClick={() => flip(-1)} aria-label="上一页">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14.5 5 8 12l6.5 7" />
              </svg>
            </button>
          )}
          {canNext && (
            <button className="book-arrow right ctl" onClick={() => flip(1)} aria-label="下一页">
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

