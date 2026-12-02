/**
 * Pure geometric page-curl math (continuous diagonal paper-fold kinematics)
 * for HelpBook inner page turns ("卷边翻页").
 *
 * Computes exact Sutherland-Hodgman half-plane clip polygons for both the
 * resting Front face and the curled-over Back face, plus the exact rigid
 * det=+1 rotation/translation that maps Back-page local coordinates onto the
 * folded flap with zero text mirroring and zero strip-slicing seams.
 */

export interface Vec2 {
  x: number;
  y: number;
}

export interface PageCurlState {
  /** Normalized curl progress in [0..1] (0 = flat on origin side, 1 = flat on target side). */
  progress: number;
  /** Direction: +1 = right-to-left (next page), -1 = left-to-right (previous page). */
  dir: 1 | -1;
  /** CSS clip-path polygon string (%) for the remaining uncurled Front face (origin page). */
  frontClip: string;
  /** CSS clip-path polygon string (%) for the curled-over Back face (in Back-page local space). */
  backClip: string;
  /** Back-page top-left origin in spread pixel coords (relative to spread [0..2W] x [0..H]). */
  backOriginX: number;
  backOriginY: number;
  /** Rigid rotation angle of the Back page in degrees (0deg when fully landed flat). */
  backRotateDeg: number;
  /** Fold line midpoint in spread pixel coordinates. */
  foldMidX: number;
  foldMidY: number;
  /** Angle of the fold line normal (pointing toward peeled-away corner) in degrees. */
  foldNormalDeg: number;
  /** Fold crease midpoint in Back-page local pixel coords (for exact clipped ridge shading). */
  creaseLocalX: number;
  creaseLocalY: number;
  /** Fold crease inward normal angle in Back-page local space (deg). */
  creaseLocalAngleDeg: number;
  /** Cast shadow opacity on the newly revealed underneath page. */
  underShadowOpacity: number;
  /** Cast shadow width perpendicular to fold line (px). */
  underShadowWidthPx: number;
  /** Curl ridge highlight & shading intensity (0 at flat rest, peaks mid-turn). */
  curlIntensity: number;
  /** Exact screen-space fold segment endpoints on the origin page (useful for tests/shadows). */
  foldStart: Vec2;
  foldEnd: Vec2;
  /** Current lifted corner position in spread coordinates. */
  cornerPos: Vec2;
}

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * Natural hand-turned page-curl easing: smooth thumb lift-off, fluid sweep
 * across the spine, and a gentle cushioned paper settle at landing.
 */
export function easePageCurl(t: number): number {
  const x = clamp01(t);
  const inv = 1 - x;
  const quartOut = 1 - inv * inv * inv * inv;
  const cubicInOut = x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  return cubicInOut * 0.58 + quartOut * 0.42;
}

/**
 * Clips a convex polygon against the half-plane `a*x + b*y + c >= 0`
 * (Sutherland-Hodgman algorithm).
 */
export function clipPolyHalfPlane(poly: Vec2[], a: number, b: number, c: number): Vec2[] {
  const out: Vec2[] = [];
  const n = poly.length;
  if (n === 0) return out;
  const eps = 1e-7;

  for (let i = 0; i < n; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % n];
    const d1 = a * p1.x + b * p1.y + c;
    const d2 = a * p2.x + b * p2.y + c;
    const in1 = d1 >= -eps;
    const in2 = d2 >= -eps;

    if (in1 && in2) {
      out.push(p2);
    } else if (in1 && !in2) {
      const denom = d1 - d2;
      const t = Math.abs(denom) > 1e-12 ? d1 / denom : 0;
      out.push({ x: p1.x + (p2.x - p1.x) * t, y: p1.y + (p2.y - p1.y) * t });
    } else if (!in1 && in2) {
      const denom = d1 - d2;
      const t = Math.abs(denom) > 1e-12 ? d1 / denom : 0;
      out.push({ x: p1.x + (p2.x - p1.x) * t, y: p1.y + (p2.y - p1.y) * t });
      out.push(p2);
    }
  }
  return out;
}

function polyToCssPct(poly: Vec2[], w: number, h: number): string {
  if (poly.length < 3) return 'polygon(0% 0%, 0% 0%, 0% 0%)';
  const parts = poly.map((p) => {
    const px = Math.max(0, Math.min(100, (p.x / w) * 100));
    const py = Math.max(0, Math.min(100, (p.y / h) * 100));
    return `${px.toFixed(2)}% ${py.toFixed(2)}%`;
  });
  return `polygon(${parts.join(', ')})`;
}

/**
 * Computes exact diagonal page-curl state for a single page of size (W x H)
 * inside a full spread of size (2W x H).
 *
 * - For `dir = +1` (next page): Front page sits on right `[W..2W]`, Back page lands on left `[0..W]`.
 * - For `dir = -1` (prev page): Front page sits on left `[0..W]`, Back page lands on right `[W..2W]`.
 *   Note: for `dir = -1`, `frontClip` clips the left page being lifted, and `backClip` clips its
 *   underside (the page landing on the right half).
 */
export function computePageCurl(
  progress: number,
  dir: 1 | -1,
  pageW: number,
  pageH: number,
): PageCurlState {
  const W = Math.max(1, pageW);
  const H = Math.max(1, pageH);
  const p = clamp01(progress);

  // Solve canonical forward curl in right-page local coords:
  // Spine is u = 0, outer fore-edge is u = W, top is v = 0, bottom is v = H.
  const rect: Vec2[] = [
    { x: 0, y: 0 },
    { x: W, y: 0 },
    { x: W, y: H },
    { x: 0, y: H },
  ];

  // Rest endpoints
  if (p <= 0.0005) {
    const full = 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)';
    const empty = 'polygon(0% 0%, 0% 0%, 0% 0%)';
    return {
      progress: 0,
      dir,
      frontClip: full,
      backClip: empty,
      backOriginX: dir === 1 ? W : 0,
      backOriginY: 0,
      backRotateDeg: 0,
      foldMidX: dir === 1 ? 2 * W : 0,
      foldMidY: H,
      foldNormalDeg: dir === 1 ? 0 : 180,
      creaseLocalX: 0,
      creaseLocalY: H,
      creaseLocalAngleDeg: 0,
      underShadowOpacity: 0,
      underShadowWidthPx: 0,
      curlIntensity: 0,
      foldStart: { x: dir === 1 ? 2 * W : 0, y: H },
      foldEnd: { x: dir === 1 ? 2 * W : 0, y: H },
      cornerPos: { x: dir === 1 ? 2 * W : 0, y: H },
    };
  }

  if (p >= 0.9995) {
    const full = 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)';
    const empty = 'polygon(0% 0%, 0% 0%, 0% 0%)';
    return {
      progress: 1,
      dir,
      frontClip: empty,
      backClip: full,
      backOriginX: dir === 1 ? 0 : W,
      backOriginY: 0,
      backRotateDeg: 0,
      foldMidX: W,
      foldMidY: H * 0.5,
      foldNormalDeg: dir === 1 ? 0 : 180,
      creaseLocalX: dir === 1 ? W : 0,
      creaseLocalY: H * 0.5,
      creaseLocalAngleDeg: dir === 1 ? 180 : 0,
      underShadowOpacity: 0,
      underShadowWidthPx: 0,
      curlIntensity: 0,
      foldStart: { x: W, y: 0 },
      foldEnd: { x: W, y: H },
      cornerPos: { x: dir === 1 ? 0 : 2 * W, y: H },
    };
  }

  // Smooth corner trajectory along a spine-safe arc:
  // cx sweeps from +W to -W; lift peaks gently in the first half so the bottom corner
  // peels diagonally first, then rolls smoothly flat across the spine.
  const phi = p * Math.PI;
  const cx = W * Math.cos(phi);
  // Natural diagonal corner curl: gentle thumb lift near pickup, flattening smoothly toward spine
  const maxLift = Math.min(H * 0.19, W * 0.28);
  const liftShape = Math.sin(phi) * (1.12 - 0.3 * p);
  const lift = Math.min(W * Math.sin(phi) * 0.85, maxLift * liftShape);
  const cy = H - lift;

  // Original corner A = (W, H), current corner C = (cx, cy).
  // Perpendicular bisector fold line L passes through midpoint M with unit normal n = (A - C)/|A - C|.
  const mx = (W + cx) * 0.5;
  const my = (H + cy) * 0.5;
  const dx = W - cx;
  const dy = H - cy; // >= 0
  const dist = Math.hypot(dx, dy);
  const nx = dx / dist;
  const ny = dy / dist;

  // Canonical Front clip (in right-page local coords [0..W]x[0..H]):
  // Keep side where (u - mx)*nx + (v - my)*ny <= 0  <=>  -nx*u - ny*v + (mx*nx + my*ny) >= 0
  const frontPolyCanon = clipPolyHalfPlane(rect, -nx, -ny, mx * nx + my * ny);

  // Canonical Back clip (in Back-page local coords (u_b, v_b) = (W - u, v)):
  // Keep side where (W - u_b - mx)*nx + (v_b - my)*ny >= 0
  // <=> -nx*u_b + ny*v_b + ((W - mx)*nx - my*ny) >= 0
  const backC = (W - mx) * nx - my * ny;
  const backPolyCanon = clipPolyHalfPlane(rect, -nx, ny, backC);

  // Exact det=+1 rigid transform of Back page in canonical right-page local coords:
  // Rotation angle = 2 * atan2(ny, nx)
  const beta = Math.atan2(ny, nx);
  const rot2 = 2 * beta;
  const sin2 = Math.sin(rot2);
  const cos2 = Math.cos(rot2);
  // Back's (0, H) maps to C = (cx, cy), so Back's (0, 0) maps to:
  const originU = cx + H * sin2;
  const originV = cy - H * cos2;

  // Fold segment intersection with the origin page rectangle (for cast shadow alignment)
  const peeledPoly = clipPolyHalfPlane(rect, nx, ny, -(mx * nx + my * ny));
  let foldStartLocal: Vec2 = { x: mx, y: my };
  let foldEndLocal: Vec2 = { x: mx, y: my };
  const onLine = peeledPoly.filter((pt) => Math.abs((pt.x - mx) * nx + (pt.y - my) * ny) < 0.75);
  if (onLine.length >= 2) {
    foldStartLocal = onLine[0];
    foldEndLocal = onLine[onLine.length - 1];
  }

  const arc = Math.sin(phi);
  const curlIntensity = Math.pow(arc, 0.85);
  const underShadowOpacity = Math.sin(phi) * 0.42;
  const underShadowWidthPx = 22 + Math.sin(phi) * 58;

  const foldMidLocalX = (foldStartLocal.x + foldEndLocal.x) * 0.5;
  const foldMidLocalY = (foldStartLocal.y + foldEndLocal.y) * 0.5;

  if (dir === 1) {
    // Convert right-page local u -> spread x = W + u
    const foldMidX = W + foldMidLocalX;
    const foldMidY = foldMidLocalY;
    const rawRotDeg = (rot2 * 180) / Math.PI;
    // In Back-page local space (u_b = W - u, v_b = v), the inward normal into the curled flap is (-nx, ny)
    const creaseLocalAngleDeg = (Math.atan2(ny, -nx) * 180) / Math.PI;
    return {
      progress: p,
      dir,
      frontClip: polyToCssPct(frontPolyCanon, W, H),
      backClip: polyToCssPct(backPolyCanon, W, H),
      backOriginX: W + originU,
      backOriginY: originV,
      backRotateDeg: rawRotDeg === 0 ? 0 : rawRotDeg,
      foldMidX,
      foldMidY,
      foldNormalDeg: (beta * 180) / Math.PI,
      creaseLocalX: W - foldMidLocalX,
      creaseLocalY: foldMidLocalY,
      creaseLocalAngleDeg,
      underShadowOpacity,
      underShadowWidthPx,
      curlIntensity,
      foldStart: { x: W + foldStartLocal.x, y: foldStartLocal.y },
      foldEnd: { x: W + foldEndLocal.x, y: foldEndLocal.y },
      cornerPos: { x: W + cx, y: cy },
    };
  }

  // Backward turn (dir = -1): exact horizontal mirror across the center spine x = W!
  const mirrorPoly = (pts: Vec2[]): Vec2[] => pts.map((pt) => ({ x: W - pt.x, y: pt.y }));
  const frontPolyLeft = mirrorPoly(frontPolyCanon);
  const backPolyRight = mirrorPoly(backPolyCanon);

  const backOriginX = W - originU - W * cos2;
  const backOriginY = originV + W * sin2;
  const rawRotDeg = (-rot2 * 180) / Math.PI;
  const foldMidX = W - foldMidLocalX;
  const foldMidY = foldMidLocalY;
  // In mirrored Back-page local space (u_r = u, v_r = v), inward normal into curled flap is (nx, ny)
  const creaseLocalAngleDeg = (Math.atan2(ny, nx) * 180) / Math.PI;

  return {
    progress: p,
    dir,
    frontClip: polyToCssPct(frontPolyLeft, W, H),
    backClip: polyToCssPct(backPolyRight, W, H),
    backOriginX,
    backOriginY,
    backRotateDeg: rawRotDeg === 0 ? 0 : rawRotDeg,
    foldMidX,
    foldMidY,
    foldNormalDeg: 180 - (beta * 180) / Math.PI,
    creaseLocalX: foldMidLocalX,
    creaseLocalY: foldMidLocalY,
    creaseLocalAngleDeg,
    underShadowOpacity,
    underShadowWidthPx,
    curlIntensity,
    foldStart: { x: W - foldStartLocal.x, y: foldStartLocal.y },
    foldEnd: { x: W - foldEndLocal.x, y: foldEndLocal.y },
    cornerPos: { x: W - cx, y: cy },
  };
}
