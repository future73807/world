import * as THREE from 'three';
import { lerp, smoothstep } from '../lib/noise';

/**
 * Pure Day-Night Cycle state sampled from normalized time `t` in [0, 1)
 * (0.00 = midnight, 0.25 = 06:00 dawn, 0.50 = 12:00 noon, 0.75 = 18:00 dusk).
 */
export interface DayNightSample {
  time: number;
  hour: number;
  phaseLabel: string;
  nightFactor: number;
  starOpacity: number;
  sunDir: [number, number, number];
  moonDir: [number, number, number];
  /** Active directional shadow-caster direction (sun by day, moon by night) */
  lightDir: [number, number, number];
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fillColor: number;
  fillIntensity: number;
  rimColor: number;
  rimIntensity: number;
  fogColor: number;
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  skyTopHex: number;
  skyMidHex: number;
  skyHorizonHex: number;
  cloudTint: number;
  cloudShadowHex: number;
  waterDeep: number;
  waterMid: number;
  waterShallow: number;
  shadowStrength: number;
}

export interface SkyWeatherInput {
  overcast: number;
  storm: number;
  sandstorm: number;
  lightning: number;
  wind: number;
}

interface Keyframe {
  t: number;
  skyTop: [number, number, number];
  skyMid: [number, number, number];
  skyHorizon: [number, number, number];
  fog: [number, number, number];
  sunCol: [number, number, number];
  sunInt: number;
  hemiSky: [number, number, number];
  hemiGnd: [number, number, number];
  hemiInt: number;
  fillCol: [number, number, number];
  fillInt: number;
  rimCol: [number, number, number];
  rimInt: number;
  cloudTint: [number, number, number];
  cloudShadow: [number, number, number];
  waterDeep: [number, number, number];
  waterMid: [number, number, number];
  waterShallow: [number, number, number];
}

const KEYS: Keyframe[] = [
  // 00:00 Midnight
  {
    t: 0.0,
    skyTop: [9, 18, 48],
    skyMid: [18, 36, 78],
    skyHorizon: [38, 62, 108],
    fog: [36, 58, 98],
    sunCol: [172, 206, 255],
    sunInt: 0.78,
    hemiSky: [76, 112, 178],
    hemiGnd: [30, 44, 62],
    hemiInt: 0.62,
    fillCol: [86, 126, 192],
    fillInt: 0.25,
    rimCol: [154, 198, 252],
    rimInt: 0.34,
    cloudTint: [116, 146, 196],
    cloudShadow: [30, 48, 86],
    waterDeep: [6, 28, 86],
    waterMid: [14, 64, 146],
    waterShallow: [42, 134, 196],
  },
  // 05:30 Dawn
  {
    t: 0.23,
    skyTop: [34, 78, 166],
    skyMid: [134, 158, 218],
    skyHorizon: [255, 198, 162],
    fog: [238, 210, 198],
    sunCol: [255, 200, 142],
    sunInt: 1.55,
    hemiSky: [255, 218, 196],
    hemiGnd: [102, 108, 90],
    hemiInt: 0.76,
    fillCol: [170, 196, 240],
    fillInt: 0.32,
    rimCol: [255, 214, 166],
    rimInt: 0.44,
    cloudTint: [255, 224, 202],
    cloudShadow: [152, 142, 188],
    waterDeep: [10, 56, 142],
    waterMid: [22, 114, 198],
    waterShallow: [78, 198, 232],
  },
  // 08:30 Bright Morning
  {
    t: 0.36,
    skyTop: [24, 106, 218],
    skyMid: [88, 180, 248],
    skyHorizon: [216, 242, 255],
    fog: [212, 238, 250],
    sunCol: [255, 246, 222],
    sunInt: 2.18,
    hemiSky: [198, 232, 255],
    hemiGnd: [112, 140, 94],
    hemiInt: 0.88,
    fillCol: [176, 218, 250],
    fillInt: 0.4,
    rimCol: [255, 244, 216],
    rimInt: 0.42,
    cloudTint: [255, 254, 250],
    cloudShadow: [164, 196, 228],
    waterDeep: [6, 62, 168],
    waterMid: [12, 132, 226],
    waterShallow: [46, 216, 242],
  },
  // 13:00 High Noon
  {
    t: 0.54,
    skyTop: [18, 96, 212],
    skyMid: [76, 174, 246],
    skyHorizon: [212, 240, 255],
    fog: [212, 239, 252],
    sunCol: [255, 248, 228],
    sunInt: 2.25,
    hemiSky: [204, 234, 255],
    hemiGnd: [114, 142, 96],
    hemiInt: 0.9,
    fillCol: [180, 220, 252],
    fillInt: 0.42,
    rimCol: [255, 244, 218],
    rimInt: 0.44,
    cloudTint: [255, 255, 252],
    cloudShadow: [158, 192, 226],
    waterDeep: [5, 58, 164],
    waterMid: [10, 128, 224],
    waterShallow: [44, 214, 242],
  },
  // 18:15 Golden Sunset
  {
    t: 0.76,
    skyTop: [36, 58, 142],
    skyMid: [186, 118, 152],
    skyHorizon: [255, 172, 112],
    fog: [238, 184, 160],
    sunCol: [255, 172, 102],
    sunInt: 1.72,
    hemiSky: [255, 196, 160],
    hemiGnd: [92, 82, 74],
    hemiInt: 0.74,
    fillCol: [158, 156, 218],
    fillInt: 0.34,
    rimCol: [255, 186, 126],
    rimInt: 0.52,
    cloudTint: [255, 200, 168],
    cloudShadow: [122, 96, 146],
    waterDeep: [16, 48, 124],
    waterMid: [34, 96, 172],
    waterShallow: [98, 174, 212],
  },
  // 20:30 Twilight
  {
    t: 0.86,
    skyTop: [13, 26, 74],
    skyMid: [34, 52, 114],
    skyHorizon: [72, 88, 140],
    fog: [60, 78, 124],
    sunCol: [176, 208, 255],
    sunInt: 0.88,
    hemiSky: [90, 124, 190],
    hemiGnd: [38, 48, 64],
    hemiInt: 0.64,
    fillCol: [96, 132, 198],
    fillInt: 0.28,
    rimCol: [166, 200, 252],
    rimInt: 0.38,
    cloudTint: [134, 156, 204],
    cloudShadow: [42, 56, 96],
    waterDeep: [8, 34, 96],
    waterMid: [18, 72, 152],
    waterShallow: [50, 142, 198],
  },
  // 24:00 Wrap back to Midnight
  {
    t: 1.0,
    skyTop: [9, 18, 48],
    skyMid: [18, 36, 78],
    skyHorizon: [38, 62, 108],
    fog: [36, 58, 98],
    sunCol: [172, 206, 255],
    sunInt: 0.78,
    hemiSky: [76, 112, 178],
    hemiGnd: [30, 44, 62],
    hemiInt: 0.62,
    fillCol: [86, 126, 192],
    fillInt: 0.25,
    rimCol: [154, 198, 252],
    rimInt: 0.34,
    cloudTint: [116, 146, 196],
    cloudShadow: [30, 48, 86],
    waterDeep: [6, 28, 86],
    waterMid: [14, 64, 146],
    waterShallow: [42, 134, 196],
  },
];

function mixRgb(a: [number, number, number], b: [number, number, number], k: number): [number, number, number] {
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}

function rgbHex(c: [number, number, number]): number {
  return ((Math.round(c[0]) & 255) << 16) | ((Math.round(c[1]) & 255) << 8) | (Math.round(c[2]) & 255);
}

function rgbCss(c: [number, number, number]): string {
  return `rgb(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])})`;
}

export function sampleDayNight(timeRaw: number): DayNightSample {
  const time = ((timeRaw % 1) + 1) % 1;
  const hour = time * 24;

  let i = 0;
  while (i < KEYS.length - 2 && time > KEYS[i + 1].t) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const span = Math.max(1e-5, b.t - a.t);
  const k = smoothstep(0, 1, (time - a.t) / span);

  // Sun orbits east (+X) at 06:00 -> zenith at 12:00 -> west (-X) at 18:00
  const sunAngle = (time - 0.25) * Math.PI * 2;
  const sx = Math.cos(sunAngle) * 0.78;
  const sy = Math.sin(sunAngle);
  const sz = 0.46;
  const sLen = Math.hypot(sx, sy, sz) || 1;
  const sunDir: [number, number, number] = [sx / sLen, sy / sLen, sz / sLen];
  const moonDir: [number, number, number] = [-sunDir[0], -sunDir[1], -sunDir[2]];

  const dayBlend = smoothstep(-0.1, 0.16, sunDir[1]);
  const nightFactor = 1 - dayBlend;
  const starOpacity = smoothstep(0.35, 0.9, nightFactor);

  // Active shadow direction: sun when sun is above horizon, moon otherwise (kept elevated for crisp shadows)
  const rawLight = sunDir[1] >= -0.02 ? sunDir : moonDir;
  const ly = Math.max(0.28, rawLight[1]);
  const lLen = Math.hypot(rawLight[0], ly, rawLight[2]) || 1;
  const lightDir: [number, number, number] = [rawLight[0] / lLen, ly / lLen, rawLight[2] / lLen];

  const skyTop = mixRgb(a.skyTop, b.skyTop, k);
  const skyMid = mixRgb(a.skyMid, b.skyMid, k);
  const skyHorizon = mixRgb(a.skyHorizon, b.skyHorizon, k);
  const fog = mixRgb(a.fog, b.fog, k);
  const sunCol = mixRgb(a.sunCol, b.sunCol, k);
  const hemiSky = mixRgb(a.hemiSky, b.hemiSky, k);
  const hemiGnd = mixRgb(a.hemiGnd, b.hemiGnd, k);
  const fillCol = mixRgb(a.fillCol, b.fillCol, k);
  const rimCol = mixRgb(a.rimCol, b.rimCol, k);
  const cloudTint = mixRgb(a.cloudTint, b.cloudTint, k);
  const cloudShadow = mixRgb(a.cloudShadow, b.cloudShadow, k);
  const waterDeep = mixRgb(a.waterDeep, b.waterDeep, k);
  const waterMid = mixRgb(a.waterMid, b.waterMid, k);
  const waterShallow = mixRgb(a.waterShallow, b.waterShallow, k);

  let phaseLabel = '正午';
  if (hour < 5 || hour >= 20.5) phaseLabel = '星夜';
  else if (hour < 7) phaseLabel = '黎明';
  else if (hour < 11) phaseLabel = '清晨';
  else if (hour < 16.5) phaseLabel = '正午';
  else if (hour < 19) phaseLabel = '黄昏';
  else phaseLabel = '暮色';

  return {
    time,
    hour,
    phaseLabel,
    nightFactor,
    starOpacity,
    sunDir,
    moonDir,
    lightDir,
    sunColor: rgbHex(sunCol),
    sunIntensity: lerp(a.sunInt, b.sunInt, k),
    hemiSky: rgbHex(hemiSky),
    hemiGround: rgbHex(hemiGnd),
    hemiIntensity: lerp(a.hemiInt, b.hemiInt, k),
    fillColor: rgbHex(fillCol),
    fillIntensity: lerp(a.fillInt, b.fillInt, k),
    rimColor: rgbHex(rimCol),
    rimIntensity: lerp(a.rimInt, b.rimInt, k),
    fogColor: rgbHex(fog),
    skyTop: rgbCss(skyTop),
    skyMid: rgbCss(skyMid),
    skyHorizon: rgbCss(skyHorizon),
    skyTopHex: rgbHex(skyTop),
    skyMidHex: rgbHex(skyMid),
    skyHorizonHex: rgbHex(skyHorizon),
    cloudTint: rgbHex(cloudTint),
    cloudShadowHex: rgbHex(cloudShadow),
    waterDeep: rgbHex(waterDeep),
    waterMid: rgbHex(waterMid),
    waterShallow: rgbHex(waterShallow),
    shadowStrength: lerp(0.95, 0.55, nightFactor),
  };
}

/** Formats 0..1 day time to HH:MM */
export function formatClock(time01: number): string {
  const mins = Math.floor((((time01 % 1) + 1) % 1) * 24 * 60);
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/* -------------------------------------------------------------------------- */
/*  Stylized 3D Atmospheric Sky Dome + Separate Sculpted Painterly Cloud Dome */
/* -------------------------------------------------------------------------- */

const SKY_DOME_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Shell 1 (renderOrder -20): Atmospheric gradient, Rayleigh/Mie sun glow, sun/moon discs & Milky Way
const SKY_BACKDROP_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyMid;
  uniform vec3 uSkyHorizon;
  uniform vec3 uFogColor;
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform vec3 uSunColor;
  uniform float uNight;
  uniform float uOvercast;
  uniform float uStorm;
  uniform float uSandstorm;
  uniform float uLightning;

  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm4(vec2 p) {
    float v = 0.0;
    float amp = 0.52;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += amp * noise2(p);
      p = rot * p * 2.04 + vec2(17.3, 9.2);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = dir.y;
    float hPos = max(h, 0.0);

    // 1. Perspective-anchored 3-band atmospheric sky gradient
    vec3 topCol = uSkyTop;
    vec3 midCol = uSkyMid;
    vec3 horCol = uSkyHorizon;

    // Weather palette modulation: rain/storm cools & softens; sandstorm warms lower sky
    vec3 stormSky = mix(vec3(0.16, 0.22, 0.32), vec3(0.05, 0.08, 0.14), uNight);
    vec3 rainSky  = mix(vec3(0.38, 0.48, 0.59), vec3(0.08, 0.12, 0.20), uNight);
    float weatherMix = clamp(uOvercast * 0.68 + uStorm * 0.55, 0.0, 0.90);
    vec3 weatherTint = mix(rainSky, stormSky, uStorm);
    topCol = mix(topCol, weatherTint * 0.82, weatherMix);
    midCol = mix(midCol, weatherTint, weatherMix * 0.88);
    horCol = mix(horCol, mix(weatherTint * 1.12, uFogColor, 0.52), weatherMix * 0.82);

    if (uSandstorm > 0.01) {
      vec3 sandCol = vec3(0.76, 0.56, 0.30);
      horCol = mix(horCol, sandCol, uSandstorm * 0.72);
      midCol = mix(midCol, sandCol * 0.84, uSandstorm * 0.42);
    }

    float tMid = smoothstep(0.0, 0.32, pow(hPos, 0.66));
    float tTop = smoothstep(0.13, 0.84, pow(hPos, 0.58));
    vec3 col = mix(horCol, midCol, tMid);
    col = mix(col, topCol, tTop);

    // Seamless sub-horizon blend matching scene fog so sea/fog edges never show a hard horizon line
    if (h < 0.0) {
      float below = smoothstep(0.0, -0.25, h);
      col = mix(horCol, mix(uFogColor, horCol, 0.35), below);
    }

    // 2. Directional Mie / Rayleigh solar atmospheric wrap & glowing sun disc
    float sunDot = dot(dir, uSunDir);
    float sunAbove = smoothstep(-0.14, 0.08, uSunDir.y);
    float clearSky = 1.0 - clamp(uOvercast * 0.78 + uStorm * 0.45, 0.0, 0.92);
    float lowSun = smoothstep(0.58, -0.05, uSunDir.y);
    float horizonWrap = smoothstep(0.54, -0.04, h) * pow(max(sunDot, 0.0), 3.0);
    vec3 scatterCol = mix(uSunColor, vec3(1.0, 0.46, 0.20), lowSun * 0.62);
    col += scatterCol * horizonWrap * (0.24 + lowSun * 0.38) * sunAbove * clearSky;

    float sunBloom = pow(max(sunDot, 0.0), 20.0) * 0.30 + pow(max(sunDot, 0.0), 170.0) * 0.78;
    float sunDisc = smoothstep(0.99835, 0.99925, sunDot) * smoothstep(-0.02, 0.03, h);
    col += uSunColor * sunBloom * sunAbove * clearSky;
    col += mix(uSunColor, vec3(1.0, 0.99, 0.95), 0.75) * sunDisc * 2.5 * sunAbove * (0.35 + 0.65 * clearSky);

    // 3. Analytical lunar disc with maria + silvery moon halo at night
    float moonDot = dot(dir, uMoonDir);
    float moonAbove = smoothstep(-0.12, 0.10, uMoonDir.y);
    if (moonAbove > 0.01) {
      float moonHalo = pow(max(moonDot, 0.0), 16.0) * 0.18 + pow(max(moonDot, 0.0), 130.0) * 0.52;
      col += vec3(0.52, 0.72, 1.0) * moonHalo * moonAbove * clearSky;
      float moonMask = smoothstep(0.99855, 0.99925, moonDot) * smoothstep(-0.01, 0.03, h);
      if (moonMask > 0.001) {
        vec3 rightM = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir + vec3(0.0001, 0.0, 0.0001)));
        vec3 upM = cross(uMoonDir, rightM);
        vec2 mUv = vec2(dot(dir - uMoonDir, rightM), dot(dir - uMoonDir, upM)) * 32.0;
        float maria = fbm4(mUv * 1.45 + vec2(3.1, 7.4));
        float limb = smoothstep(1.05, 0.18, length(mUv));
        vec3 moonCol = mix(vec3(0.74, 0.85, 0.98), vec3(1.0, 0.99, 0.94), 0.52 + maria * 0.48);
        col = mix(col, moonCol * (0.98 + 0.58 * limb), moonMask * moonAbove * (0.4 + 0.6 * clearSky));
      }
    }

    // 4. Luminous tilted Milky Way starlight band sweeping diagonally across the starry night arch
    if (uNight > 0.05 && h > 0.0) {
      vec3 galAxis = normalize(vec3(0.76, -0.58, 0.28));
      float galDist = abs(dot(dir, galAxis));
      float galBand = exp(-galDist * galDist * 13.0);
      vec2 galUv = vec2(atan(dir.z, dir.x) * 2.2, h * 3.6);
      float dust = fbm4(galUv * 2.4 + vec2(1.7, -2.4));
      float rift = smoothstep(0.40, 0.76, noise2(galUv * 5.0 + vec2(5.2, 1.1)));
      vec3 mwCol = mix(vec3(0.16, 0.28, 0.62), vec3(0.52, 0.66, 1.0), dust);
      col += mwCol * galBand * (0.42 + 0.58 * dust) * (1.0 - rift * 0.44) * uNight * clearSky * 0.52 * smoothstep(0.03, 0.22, h);
    }

    // Subtle lightning sky-sheet flash during thunderstorms
    col += vec3(0.36, 0.50, 0.72) * uLightning * 0.34;

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Shell 3 (renderOrder -16): Sculpted Worley-billow cumulus + wispy cirrus OVER stars so clouds occlude stars naturally
const CLOUD_DOME_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uCloudLight;
  uniform vec3 uCloudShadow;
  uniform float uNight;
  uniform float uOvercast;
  uniform float uStorm;
  uniform float uLightning;
  uniform float uWind;

  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float amp = 0.54;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += amp * noise2(p);
      p = rot * p * 2.06 + vec2(13.7, 7.9);
      amp *= 0.48;
    }
    return v;
  }

  // Inverted Worley cellular puff field -> rounded Ghibli/Genshin cauliflower cumulus domes
  float worleyBillow(vec2 p) {
    vec2 n = floor(p);
    vec2 f = fract(p);
    float md = 1.4;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 o = hash22(n + g);
        vec2 r = g + o - f;
        float d = dot(r, r);
        md = min(md, d);
      }
    }
    return clamp(1.0 - sqrt(md) * 0.92, 0.0, 1.0);
  }

  // Crisp sculpted painterly cumulus density combining macro cloud islands with Worley cauliflower lobes
  float cumulusDensity(vec2 uv, float coverage, float t) {
    vec2 drift = vec2(t * 0.011, t * 0.004);
    vec2 p = uv + drift;
    // Domain-warped macro cloud-bank distribution
    vec2 warp = vec2(
      noise2(p * 0.52 + vec2(3.4, -2.1)),
      noise2(p * 0.52 + vec2(-5.2, 4.7))
    );
    float macro = fbm3(p * 0.72 + (warp - 0.5) * 0.48);
    // Two-scale Worley cauliflower lobes carve crisp, fluffy, convex cumulus puffs
    float puffBig = worleyBillow(p * 1.48 - drift * 0.35);
    float puffSmall = worleyBillow(p * 3.15 + drift * 0.55);
    float puffs = puffBig * 0.66 + puffSmall * 0.34;
    float shape = macro * 0.62 + puffs * 0.42 - 0.04;
    // Tight painterly silhouette transition (crisp sculpted puffs, zero muddy smear)
    return smoothstep(coverage, coverage + 0.145, shape);
  }

  float hgPhase(float cosTheta, float g) {
    float g2 = g * g;
    float denom = max(0.001, 1.0 + g2 - 2.0 * g * cosTheta);
    return (1.0 - g2) / (4.0 * 3.14159 * pow(denom, 1.5));
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = dir.y;
    if (h < 0.008) discard;

    float windT = uTime * (0.75 + uWind * 1.35);
    float sunDot = dot(dir, uSunDir);
    float sunAbove = smoothstep(-0.14, 0.08, uSunDir.y);
    float lowSun = smoothstep(0.58, -0.05, uSunDir.y);
    vec3 scatterCol = mix(uSunColor, vec3(1.0, 0.48, 0.22), lowSun * 0.65);

    vec3 outCol = vec3(0.0);
    float outAlpha = 0.0;

    // Layer A: Delicate high-altitude wispy cirrus streaks
    vec2 cirrusUv = (dir.xz / (h + 0.28)) * vec2(0.95, 0.34) + vec2(windT * 0.005, -windT * 0.002);
    float c1 = fbm3(cirrusUv * 1.8);
    float c2 = noise2(cirrusUv * 4.4 + vec2(c1 * 1.4, -c1 * 1.0));
    float cirrus = smoothstep(0.58, 0.84, c1 * 0.68 + c2 * 0.36)
      * smoothstep(0.05, 0.26, h)
      * (1.0 - uStorm * 0.65)
      * mix(0.24, 0.09, uNight);
    if (cirrus > 0.004) {
      vec3 cirrusCol = mix(uCloudLight, scatterCol * 1.12, lowSun * 0.45) * mix(1.0, 0.42, uNight);
      outCol = cirrusCol;
      outAlpha = cirrus;
    }

    // Layer B: Sculpted cauliflower cumulus deck with directional sun self-shadowing & silver lining
    vec2 cloudUv = (dir.xz / (h + 0.21)) * 1.18;
    // Clear day: open airy sky with crisp cloud banks; clear night: sparse delicate wisps; rain/storm: dense deck
    float baseCov = mix(0.565, 0.635, uNight);
    float coverage = mix(baseCov, 0.27, clamp(uOvercast * 0.85 + uStorm * 0.55, 0.0, 1.0));
    float dens = cumulusDensity(cloudUv, coverage, windT);

    if (dens > 0.004) {
      vec2 sunStep = normalize(uSunDir.xz + vec2(0.0001)) * 0.14;
      float d1 = cumulusDensity(cloudUv + sunStep, coverage, windT);
      float d2 = cumulusDensity(cloudUv + sunStep * 2.3, coverage, windT);
      float optical = d1 * 0.62 + d2 * 0.48;
      float lightTrans = exp(-optical * 1.95);

      // Painterly 3-band puff lighting: crisp bright cream tops & cool periwinkle/violet shaded bases
      float puffLight = clamp(lightTrans * 0.78 + (1.0 - dens) * 0.24 + 0.08, 0.0, 1.0);
      float toonLight = mix(puffLight, smoothstep(0.18, 0.82, puffLight), 0.65);

      vec3 cLight = mix(uCloudLight, vec3(0.42, 0.48, 0.58), uStorm * 0.72);
      vec3 cShadow = mix(uCloudShadow, vec3(0.12, 0.17, 0.26), uStorm * 0.75);
      // Warm dusk/dawn illumination on sun-facing cumulus crests
      cLight = mix(cLight, scatterCol * 1.06, lowSun * sunAbove * 0.36 * (1.0 - uStorm * 0.6));
      vec3 cloudCol = mix(cShadow, cLight, toonLight);

      // Henyey-Greenstein forward-scattered golden/silver lining along thin cloud edges
      float hg = clamp(hgPhase(sunDot, 0.74) * 0.68, 0.0, 1.45);
      float rim = (1.0 - dens * 0.72) * smoothstep(0.04, 0.46, dens) * sunAbove * (1.0 - uStorm * 0.5);
      cloudCol += scatterCol * hg * rim * 1.05;

      // Internal storm lightning illumination inside dense cumulus cells
      if (uLightning > 0.01) {
        cloudCol += vec3(0.75, 0.92, 1.38) * uLightning * smoothstep(0.22, 0.85, dens) * 1.15;
      }

      float horizonFade = smoothstep(0.016, 0.21, h);
      float maxAlpha = mix(mix(0.92, 0.38, uNight), 0.95, clamp(uOvercast + uStorm * 0.5, 0.0, 1.0));
      float cloudAlpha = clamp(dens * horizonFade * maxAlpha, 0.0, 0.96);

      // Composite cumulus cleanly over high cirrus
      outCol = mix(outCol, cloudCol, cloudAlpha / max(0.0001, cloudAlpha + outAlpha * (1.0 - cloudAlpha)));
      outAlpha = cloudAlpha + outAlpha * (1.0 - cloudAlpha);
    }

    if (outAlpha < 0.006) discard;
    gl_FragColor = vec4(outCol, outAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/* -------------------------------------------------------------------------- */
/*  Anti-Aliased Twinkling Shader Starfield & Periodic Shooting Stars         */
/* -------------------------------------------------------------------------- */

const STAR_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  attribute float aSize;
  attribute float aPhase;
  attribute float aSpeed;
  attribute vec3 aTint;
  varying vec3 vTint;
  varying float vTwinkle;
  varying float vSize;

  void main() {
    vTint = aTint;
    vSize = aSize;
    float tw = 0.58 + 0.42 * sin(uTime * aSpeed + aPhase) * cos(uTime * aSpeed * 0.47 - aPhase * 0.6);
    vTwinkle = tw;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = clamp(aSize * uPixelRatio * (0.85 + 0.25 * tw), 1.5, 16.0);
  }
`;

const STAR_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vTint;
  varying float vTwinkle;
  varying float vSize;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Soft circular core + gentle airglow halo (zero hard square pixels!)
    float core = exp(-r * r * 11.0);
    float halo = exp(-r * r * 3.2) * 0.42;

    // Subtle 4-point star sparkle on brighter anchor stars
    float sparkle = 0.0;
    if (vSize > 5.0) {
      float ax = exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.8);
      float ay = exp(-abs(p.x) * 14.0) * exp(-abs(p.y) * 2.8);
      sparkle = (ax + ay) * 0.48 * smoothstep(5.0, 9.0, vSize);
    }

    float intensity = (core + halo + sparkle) * vTwinkle;
    float alpha = clamp(intensity * uOpacity, 0.0, 1.0);
    if (alpha < 0.01) discard;

    vec3 col = mix(vTint, vec3(1.0, 1.0, 1.0), core * 0.65);
    gl_FragColor = vec4(col * (1.0 + core * 0.6), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface ShootingStar {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  life: number;
  cooldown: number;
  start: THREE.Vector3;
  vel: THREE.Vector3;
}

const METEOR_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const METEOR_FRAG = /* glsl */ `
  uniform float uAlpha;
  varying vec2 vUv;
  void main() {
    // Tapered glowing streak: bright head at vUv.x = 1, gossamer tail fading to 0
    float along = pow(clamp(vUv.x, 0.0, 1.0), 2.2) * smoothstep(1.0, 0.92, vUv.x);
    float across = exp(-pow((vUv.y - 0.5) * 2.0, 2.0) * 6.5);
    float a = along * across * uAlpha;
    if (a < 0.01) discard;
    vec3 col = mix(vec3(0.42, 0.72, 1.0), vec3(1.0, 0.99, 0.90), smoothstep(0.6, 0.98, vUv.x));
    gl_FragColor = vec4(col * 1.6, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 3D Atmospheric Sky Dome following the camera:
 *   - Perspective-true 3-band atmospheric sky gradient + Mie/Henyey-Greenstein sun glow
 *   - Multi-layer procedural painterly clouds (wispy cirrus + self-shadowed billowy cumulus)
 *   - Analytical lunar disc + subtle night Milky Way band
 *   - Anti-aliased 560-star twinkling shader dome + periodic shooting stars
 */
export class DayNightSky {
  readonly group = new THREE.Group();
  private dome: THREE.Mesh;
  private domeMat: THREE.ShaderMaterial;
  private cloudDome: THREE.Mesh;
  private cloudMat: THREE.ShaderMaterial;
  private stars: THREE.Points;
  private starMat: THREE.ShaderMaterial;
  private meteors: ShootingStar[] = [];
  private lastCssKey = '';
  private lastElapsed = 0;

  constructor() {
    this.group.name = 'DayNight_Sky';

    // 1. Shell 1: 3D Atmospheric Sky Backdrop Dome (gradient, sun/moon discs, Milky Way)
    const domeGeo = new THREE.SphereGeometry(520, 48, 32);
    this.domeMat = new THREE.ShaderMaterial({
      vertexShader: SKY_DOME_VERT,
      fragmentShader: SKY_BACKDROP_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uSkyTop: { value: new THREE.Color(0x1860d4) },
        uSkyMid: { value: new THREE.Color(0x52b2f8) },
        uSkyHorizon: { value: new THREE.Color(0xd8f2ff) },
        uFogColor: { value: new THREE.Color(0xd4eef9) },
        uSunDir: { value: new THREE.Vector3(0.4, 0.65, 0.45).normalize() },
        uMoonDir: { value: new THREE.Vector3(-0.4, -0.65, -0.45).normalize() },
        uSunColor: { value: new THREE.Color(0xfff6de) },
        uNight: { value: 0 },
        uOvercast: { value: 0 },
        uStorm: { value: 0 },
        uSandstorm: { value: 0 },
        uLightning: { value: 0 },
      },
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    this.dome = new THREE.Mesh(domeGeo, this.domeMat);
    this.dome.renderOrder = -20;
    this.dome.frustumCulled = false;
    this.group.add(this.dome);

    // 2. Shell 2: Anti-aliased 640-star twinkling shader dome (renders BEHIND clouds so clouds occlude stars naturally!)
    const starCount = 640;
    const pos = new Float32Array(starCount * 3);
    const sizes = new Float32Array(starCount);
    const phases = new Float32Array(starCount);
    const speeds = new Float32Array(starCount);
    const tints = new Float32Array(starCount * 3);
    const palette = [
      new THREE.Color(0xfff4d6), // warm gold
      new THREE.Color(0xd8ecff), // crisp blue-white
      new THREE.Color(0xffffff), // pure white
      new THREE.Color(0xc2dcff), // azure star
      new THREE.Color(0xffe0d0), // pale rose-amber
    ];
    for (let i = 0; i < starCount; i++) {
      const u = ((Math.sin(i * 12.9898 + 1.3) * 43758.5453) % 1 + 1) % 1;
      const v = ((Math.sin(i * 78.233 + 5.7) * 43758.5453) % 1 + 1) % 1;
      const w = ((Math.sin(i * 39.425 + 9.1) * 43758.5453) % 1 + 1) % 1;
      const theta = u * Math.PI * 2;
      const phi = Math.acos(0.08 + v * 0.91);
      const R = 508;
      pos[i * 3] = Math.sin(phi) * Math.cos(theta) * R;
      pos[i * 3 + 1] = Math.cos(phi) * R;
      pos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * R;
      sizes[i] = w > 0.89 ? 7.2 + (w - 0.89) * 38 : 2.6 + Math.pow(w, 2.0) * 3.8;
      phases[i] = u * Math.PI * 2 + v * 17.0;
      speeds[i] = 1.2 + w * 2.8;
      const tc = palette[i % palette.length];
      tints[i * 3] = tc.r;
      tints[i * 3 + 1] = tc.g;
      tints[i * 3 + 2] = tc.b;
    }
    const sgeo = new THREE.BufferGeometry();
    sgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sgeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    sgeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    sgeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    sgeo.setAttribute('aTint', new THREE.BufferAttribute(tints, 3));
    this.starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.stars = new THREE.Points(sgeo, this.starMat);
    this.stars.renderOrder = -18;
    this.stars.frustumCulled = false;
    this.group.add(this.stars);

    // 3. Two periodic night shooting-star light streaks (also behind clouds)
    for (let m = 0; m < 2; m++) {
      const mGeo = new THREE.PlaneGeometry(34, 1.35);
      const mMat = new THREE.ShaderMaterial({
        vertexShader: METEOR_VERT,
        fragmentShader: METEOR_FRAG,
        uniforms: { uAlpha: { value: 0 } },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      const mesh = new THREE.Mesh(mGeo, mMat);
      mesh.visible = false;
      mesh.renderOrder = -17;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.meteors.push({
        mesh,
        mat: mMat,
        active: false,
        age: 0,
        life: 0.8,
        cooldown: 5 + m * 9,
        start: new THREE.Vector3(),
        vel: new THREE.Vector3(),
      });
    }

    // 4. Shell 3: Dedicated Painterly Worley-Cumulus + Cirrus Cloud Dome (renderOrder -16 -> occludes stars!)
    const cloudGeo = new THREE.SphereGeometry(492, 48, 28, 0, Math.PI * 2, 0, Math.PI * 0.52);
    this.cloudMat = new THREE.ShaderMaterial({
      vertexShader: SKY_DOME_VERT,
      fragmentShader: CLOUD_DOME_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.4, 0.65, 0.45).normalize() },
        uSunColor: { value: new THREE.Color(0xfff6de) },
        uCloudLight: { value: new THREE.Color(0xfffefa) },
        uCloudShadow: { value: new THREE.Color(0xa4c4e4) },
        uNight: { value: 0 },
        uOvercast: { value: 0 },
        uStorm: { value: 0 },
        uLightning: { value: 0 },
        uWind: { value: 0.2 },
      },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    this.cloudDome = new THREE.Mesh(cloudGeo, this.cloudMat);
    this.cloudDome.renderOrder = -16;
    this.cloudDome.frustumCulled = false;
    this.group.add(this.cloudDome);
  }

  update(
    sample: DayNightSample,
    anchor: THREE.Vector3,
    elapsed: number,
    stageEl?: HTMLElement | null,
    underwater = false,
    weather?: SkyWeatherInput,
  ) {
    const dt = Math.max(0, Math.min(0.1, elapsed - this.lastElapsed));
    this.lastElapsed = elapsed;

    this.group.position.set(anchor.x, 0, anchor.z);
    this.group.visible = !underwater;

    if (!underwater) {
      const overcast = weather?.overcast ?? 0;
      const storm = weather?.storm ?? 0;
      const sandstorm = weather?.sandstorm ?? 0;
      const lightning = weather?.lightning ?? 0;
      const wind = weather?.wind ?? 0.2;

      const u = this.domeMat.uniforms;
      u.uTime.value = elapsed;
      u.uSkyTop.value.setHex(sample.skyTopHex);
      u.uSkyMid.value.setHex(sample.skyMidHex);
      u.uSkyHorizon.value.setHex(sample.skyHorizonHex);
      u.uFogColor.value.setHex(sample.fogColor);
      u.uSunDir.value.set(sample.sunDir[0], sample.sunDir[1], sample.sunDir[2]).normalize();
      u.uMoonDir.value.set(sample.moonDir[0], sample.moonDir[1], sample.moonDir[2]).normalize();
      u.uSunColor.value.setHex(sample.sunColor);
      u.uNight.value = sample.nightFactor;
      u.uOvercast.value = overcast;
      u.uStorm.value = storm;
      u.uSandstorm.value = sandstorm;
      u.uLightning.value = lightning;

      const cu = this.cloudMat.uniforms;
      cu.uTime.value = elapsed;
      cu.uSunDir.value.copy(u.uSunDir.value);
      cu.uSunColor.value.copy(u.uSunColor.value);
      cu.uCloudLight.value.setHex(sample.cloudTint);
      cu.uCloudShadow.value.setHex(sample.cloudShadowHex);
      cu.uNight.value = sample.nightFactor;
      cu.uOvercast.value = overcast;
      cu.uStorm.value = storm;
      cu.uLightning.value = lightning;
      cu.uWind.value = wind;

      const starClear = 1 - Math.min(0.92, overcast * 0.85 + storm * 0.5);
      const starOp = sample.starOpacity * starClear;
      this.starMat.uniforms.uTime.value = elapsed;
      this.starMat.uniforms.uOpacity.value = starOp;
      this.stars.visible = starOp > 0.01;
      this.stars.rotation.y = elapsed * 0.0022;

      // Update occasional shooting stars on clear starry nights
      for (let i = 0; i < this.meteors.length; i++) {
        const mt = this.meteors[i];
        if (starOp < 0.35) {
          mt.active = false;
          mt.mesh.visible = false;
          continue;
        }
        if (!mt.active) {
          mt.cooldown -= dt;
          if (mt.cooldown <= 0) {
            mt.active = true;
            mt.age = 0;
            mt.life = 0.65 + ((Math.sin(elapsed * 3.1 + i * 7.3) * 0.5 + 0.5) * 0.35);
            mt.cooldown = 11 + ((Math.sin(elapsed * 1.7 + i * 11.9) * 0.5 + 0.5) * 14);
            const az = ((elapsed * 1.37 + i * 2.4) % (Math.PI * 2));
            const elev = 0.42 + ((Math.sin(elapsed * 2.3 + i) * 0.5 + 0.5) * 0.36);
            const R = 440;
            mt.start.set(Math.cos(az) * Math.cos(elev) * R, Math.sin(elev) * R, Math.sin(az) * Math.cos(elev) * R);
            // Tangential diagonal downward streak across the sky sphere
            const tangentX = -Math.sin(az);
            const tangentZ = Math.cos(az);
            mt.vel.set(tangentX * 145, -72, tangentZ * 145);
            mt.mesh.visible = true;
          }
        }
        if (mt.active) {
          mt.age += dt;
          const p = mt.age / mt.life;
          if (p >= 1) {
            mt.active = false;
            mt.mesh.visible = false;
          } else {
            mt.mesh.position.copy(mt.start).addScaledVector(mt.vel, mt.age);
            // Face the camera center while aligning local +X along velocity
            const toCenter = mt.mesh.position.clone().negate().normalize();
            const forward = mt.vel.clone().normalize();
            const up = new THREE.Vector3().crossVectors(toCenter, forward).normalize();
            const basis = new THREE.Matrix4().makeBasis(forward, up, toCenter);
            mt.mesh.quaternion.setFromRotationMatrix(basis);
            mt.mat.uniforms.uAlpha.value = Math.sin(p * Math.PI) * starOp;
          }
        }
      }
    }

    // Keep host stage backdrop synchronized (underwater ocean gradient when diving, matching horizon above)
    if (stageEl) {
      if (underwater) {
        const nf = Math.round(sample.nightFactor * 10) / 10;
        const key = `uw|${nf}`;
        if (key !== this.lastCssKey) {
          this.lastCssKey = key;
          const topR = Math.round(lerp(20, 6, nf));
          const topG = Math.round(lerp(116, 36, nf));
          const topB = Math.round(lerp(144, 58, nf));
          const botR = Math.round(lerp(8, 3, nf));
          const botG = Math.round(lerp(56, 18, nf));
          const botB = Math.round(lerp(78, 32, nf));
          stageEl.style.background = `linear-gradient(180deg, rgb(${topR},${topG},${topB}) 0%, rgb(${botR},${botG},${botB}) 100%)`;
        }
      } else {
        const key = `${sample.skyTop}|${sample.skyHorizon}`;
        if (key !== this.lastCssKey) {
          this.lastCssKey = key;
          stageEl.style.background = sample.skyHorizon;
        }
      }
    }
  }

  dispose() {
    this.dome.geometry.dispose();
    this.domeMat.dispose();
    this.cloudDome.geometry.dispose();
    this.cloudMat.dispose();
    this.stars.geometry.dispose();
    this.starMat.dispose();
    for (const m of this.meteors) {
      m.mesh.geometry.dispose();
      m.mat.dispose();
    }
  }
}
