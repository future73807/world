/**
 * Pure physical motion kinematics for the 3D HelpBook open/close cover sweep
 * and single-leaf curved-feel parchment page turning.
 *
 * Keeps all animation curves continuous, monotonic at endpoints, and free of
 * rigid linear/PPT snaps.
 */

export interface BookCoverPose {
  /** Normalized 0..1 open amount after easing */
  eased: number;
  /** Horizontal centering shift in % (-25 closed -> 0 open) */
  bookTranslateX: number;
  /** Subtle tabletop elevation lift in px */
  bookTranslateY: number;
  /** Gentle reading perspective tilt in deg (9deg closed -> 0deg open) */
  bookRotateX: number;
  /** Scale of the bound book (0.91 closed -> 1.0 open) */
  bookScale: number;
  /** Front cover hinge angle in deg (0deg closed -> -180deg open) */
  coverAngle: number;
  /** Subtle Z arch on the lifting leather cover in px */
  coverLiftZ: number;
  /** Cast shadow opacity falling from the cover onto the right page */
  coverShadowOpacity: number;
  /** Whether the cover has passed the 90deg spine midpoint */
  pastHalf: boolean;
  /** Smooth spine crease opacity (0 closed -> 1 open) */
  spineOpacity: number;
}

export interface PageTurnPose {
  /** Sheet flip progress in [0..1] (0 = resting right, 1 = resting left) */
  progress: number;
  /** Primary hinge angle around the center spine (0deg -> -180deg) */
  angleY: number;
  /** Organic thumb-corner forward pitch in deg (peaks mid-turn, 0 at rest) */
  tiltX: number;
  /** Subtle diagonal corner lift twist in deg (peaks mid-turn, 0 at rest) */
  twistZ: number;
  /** Physical arch height above the page stack in px */
  liftZ: number;
  /** Subtle curved-paper foreshortening factor near 90deg */
  scaleX: number;
  /** Front face shading intensity (0..1) */
  frontShade: number;
  /** Back face shading intensity (0..1) */
  backShade: number;
  /** Moving warm parchment specular highlight intensity */
  sheen: number;
  /** Highlight band center position in % across leaf width */
  sheenPosPct: number;
  /** Which side receives the sweeping cast shadow */
  shadowSide: 'right' | 'left';
  /** Cast shadow opacity */
  shadowOpacity: number;
  /** Cast shadow spread width in % of full book */
  shadowWidthPct: number;
}

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * Smooth leather-cover open/close curve: weighted lift-off with a long,
 * cushioned tabletop settle (C1 continuous, strictly monotonic 0 -> 1).
 */
export function easeBookCover(t: number): number {
  const x = clamp01(t);
  // Quintic asymmetric smooth curve: soft start, brisk glide, silky deceleration
  const inv = 1 - x;
  const smoothOut = 1 - inv * inv * inv * inv;
  const smoothInOut = x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
  return smoothInOut * 0.62 + smoothOut * 0.38;
}

/**
 * Natural hand-turned paper curve: crisp thumb pickup, airy swing over the spine,
 * and a soft cushioned paper flutter as the leaf lands onto the stack.
 */
export function easePaperLeaf(t: number): number {
  const x = clamp01(t);
  const inv = 1 - x;
  const quintOut = 1 - inv * inv * inv * inv * inv;
  const cubicInOut = x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  return cubicInOut * 0.55 + quintOut * 0.45;
}

/** Evaluates full 3D pose of the bound book & hinged cover for openProgress in [0..1]. */
export function sampleBookCoverPose(openProgress: number): BookCoverPose {
  const raw = clamp01(openProgress);
  const eased = easeBookCover(raw);

  // Book centers & tilts slightly ahead of the cover landing so the motion feels unified
  const settle = easeBookCover(Math.min(1, raw * 1.12));
  // Cover opens slightly after initial tabletop lift and glides softly to -180deg
  const coverU = easeBookCover(clamp01((raw - 0.04) / 0.96));
  const rawCoverAngle = -coverU * 180;
  const coverAngle = rawCoverAngle === 0 ? 0 : rawCoverAngle;
  const arc = Math.sin(coverU * Math.PI);

  const rawTranslateX = -25 * (1 - settle);
  return {
    eased,
    bookTranslateX: rawTranslateX === 0 ? 0 : rawTranslateX,
    bookTranslateY: 16 * (1 - settle) - arc * 4,
    bookRotateX: 9.5 * (1 - settle),
    bookScale: 0.91 + 0.09 * settle,
    coverAngle,
    coverLiftZ: arc * 10,
    coverShadowOpacity: arc * 0.36,
    pastHalf: coverU >= 0.5,
    spineOpacity: clamp01((coverU - 0.42) / 0.38),
  };
}

/**
 * Evaluates full 3D pose of a single unbroken turning parchment leaf.
 * `progress = 0` is resting flat on the right side; `progress = 1` is resting flat on the left.
 * `dir` (+1 forward / -1 backward) biases the subtle thumb-corner lead angle naturally.
 */
export function samplePageTurnPose(progress: number, dir: 1 | -1 = 1): PageTurnPose {
  const p = clamp01(progress);
  const rad = p * Math.PI;
  const arc = Math.sin(rad); // 0 at rest, 1 at upright midpoint
  const arcSoft = Math.pow(arc, 1.35);

  // Subtle physical corner-lead pitch & diagonal curl (zero at endpoints!)
  const tiltX = arcSoft * 3.2;
  const rawTwist = -dir * arcSoft * 1.45;
  const twistZ = rawTwist === 0 ? 0 : rawTwist;
  const liftZ = arc * 14;
  const scaleX = 1 - arcSoft * 0.024;
  const rawAngleY = -p * 180;
  const angleY = rawAngleY === 0 ? 0 : rawAngleY;

  const frontShade = Math.sin(Math.min(1, p * 2) * Math.PI * 0.5) * 0.22;
  const backShade = Math.sin(Math.min(1, (1 - p) * 2) * Math.PI * 0.5) * 0.22;
  const sheen = Math.pow(arc, 1.65) * 0.28;
  const sheenPosPct = 18 + p * 64;

  const shadowSide: 'right' | 'left' = p < 0.5 ? 'right' : 'left';
  const shadowOpacity = arc * 0.32;
  const shadowWidthPct = 8 + arc * 34;

  return {
    progress: p,
    angleY,
    tiltX,
    twistZ,
    liftZ,
    scaleX,
    frontShade,
    backShade,
    sheen,
    sheenPosPct,
    shadowSide,
    shadowOpacity,
    shadowWidthPct,
  };
}
