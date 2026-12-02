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
  skyHorizonHex: number;
  cloudTint: number;
  waterDeep: number;
  waterMid: number;
  waterShallow: number;
  shadowStrength: number;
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
  waterDeep: [number, number, number];
  waterMid: [number, number, number];
  waterShallow: [number, number, number];
}

const KEYS: Keyframe[] = [
  // 00:00 Midnight
  {
    t: 0.0,
    skyTop: [10, 22, 58],
    skyMid: [20, 44, 94],
    skyHorizon: [42, 70, 118],
    fog: [38, 62, 102],
    sunCol: [172, 206, 255],
    sunInt: 0.78,
    hemiSky: [76, 112, 178],
    hemiGnd: [30, 44, 62],
    hemiInt: 0.62,
    fillCol: [86, 126, 192],
    fillInt: 0.25,
    rimCol: [154, 198, 252],
    rimInt: 0.34,
    cloudTint: [126, 152, 198],
    waterDeep: [6, 28, 86],
    waterMid: [14, 64, 146],
    waterShallow: [42, 134, 196],
  },
  // 05:30 Dawn
  {
    t: 0.23,
    skyTop: [36, 86, 176],
    skyMid: [136, 168, 224],
    skyHorizon: [255, 204, 168],
    fog: [238, 214, 204],
    sunCol: [255, 200, 142],
    sunInt: 1.55,
    hemiSky: [255, 218, 196],
    hemiGnd: [102, 108, 90],
    hemiInt: 0.76,
    fillCol: [170, 196, 240],
    fillInt: 0.32,
    rimCol: [255, 214, 166],
    rimInt: 0.44,
    cloudTint: [255, 228, 210],
    waterDeep: [10, 56, 142],
    waterMid: [22, 114, 198],
    waterShallow: [78, 198, 232],
  },
  // 08:30 Bright Morning
  {
    t: 0.36,
    skyTop: [22, 108, 222],
    skyMid: [82, 178, 248],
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
    cloudTint: [255, 255, 255],
    waterDeep: [6, 62, 168],
    waterMid: [12, 132, 226],
    waterShallow: [46, 216, 242],
  },
  // 13:00 High Noon
  {
    t: 0.54,
    skyTop: [18, 98, 216],
    skyMid: [72, 172, 246],
    skyHorizon: [214, 242, 255],
    fog: [214, 240, 252],
    sunCol: [255, 248, 228],
    sunInt: 2.25,
    hemiSky: [204, 234, 255],
    hemiGnd: [114, 142, 96],
    hemiInt: 0.9,
    fillCol: [180, 220, 252],
    fillInt: 0.42,
    rimCol: [255, 244, 218],
    rimInt: 0.44,
    cloudTint: [255, 255, 255],
    waterDeep: [5, 58, 164],
    waterMid: [10, 128, 224],
    waterShallow: [44, 214, 242],
  },
  // 18:15 Golden Sunset
  {
    t: 0.76,
    skyTop: [38, 66, 152],
    skyMid: [188, 124, 152],
    skyHorizon: [255, 178, 118],
    fog: [238, 186, 164],
    sunCol: [255, 172, 102],
    sunInt: 1.72,
    hemiSky: [255, 196, 160],
    hemiGnd: [92, 82, 74],
    hemiInt: 0.74,
    fillCol: [158, 156, 218],
    fillInt: 0.34,
    rimCol: [255, 186, 126],
    rimInt: 0.52,
    cloudTint: [255, 206, 182],
    waterDeep: [16, 48, 124],
    waterMid: [34, 96, 172],
    waterShallow: [98, 174, 212],
  },
  // 20:30 Twilight
  {
    t: 0.86,
    skyTop: [14, 30, 82],
    skyMid: [36, 58, 122],
    skyHorizon: [76, 94, 146],
    fog: [62, 82, 128],
    sunCol: [176, 208, 255],
    sunInt: 0.88,
    hemiSky: [90, 124, 190],
    hemiGnd: [38, 48, 64],
    hemiInt: 0.64,
    fillCol: [96, 132, 198],
    fillInt: 0.28,
    rimCol: [166, 200, 252],
    rimInt: 0.38,
    cloudTint: [148, 166, 208],
    waterDeep: [8, 34, 96],
    waterMid: [18, 72, 152],
    waterShallow: [50, 142, 198],
  },
  // 24:00 Wrap back to Midnight
  {
    t: 1.0,
    skyTop: [10, 22, 58],
    skyMid: [20, 44, 94],
    skyHorizon: [42, 70, 118],
    fog: [38, 62, 102],
    sunCol: [172, 206, 255],
    sunInt: 0.78,
    hemiSky: [76, 112, 178],
    hemiGnd: [30, 44, 62],
    hemiInt: 0.62,
    fillCol: [86, 126, 192],
    fillInt: 0.25,
    rimCol: [154, 198, 252],
    rimInt: 0.34,
    cloudTint: [126, 152, 198],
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
    skyHorizonHex: rgbHex(skyHorizon),
    cloudTint: rgbHex(cloudTint),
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

function makeGlowSpriteTexture(inner: string, mid: string, outer: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  gr.addColorStop(0, inner);
  gr.addColorStop(0.28, mid);
  gr.addColorStop(0.65, outer);
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeFluffyCloudTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 256, 128);
  // Marshmallow multi-puff cartoon cloud silhouette
  const puffs = [
    [66, 76, 40],
    [104, 58, 48],
    [150, 62, 44],
    [188, 78, 36],
    [126, 80, 44],
  ];
  // Soft warm underside shadow
  for (const [x, y, r] of puffs) {
    const gr = g.createRadialGradient(x, y + 8, r * 0.2, x, y + 6, r * 1.05);
    gr.addColorStop(0, 'rgba(218, 232, 246, 0.72)');
    gr.addColorStop(0.75, 'rgba(205, 224, 242, 0.45)');
    gr.addColorStop(1, 'rgba(205, 224, 242, 0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y + 6, r * 1.05, 0, Math.PI * 2);
    g.fill();
  }
  // Fluffy bright white marshmallow puffs
  for (const [x, y, r] of puffs) {
    const gr = g.createRadialGradient(x - r * 0.2, y - r * 0.28, r * 0.1, x, y, r);
    gr.addColorStop(0, 'rgba(255, 255, 255, 1)');
    gr.addColorStop(0.72, 'rgba(255, 255, 255, 0.96)');
    gr.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * 3D celestial backdrop following the camera: Sun, Moon, twinkling Starfield, and drifting puffy clouds.
 */
export class DayNightSky {
  readonly group = new THREE.Group();
  private sunSprite: THREE.Sprite;
  private moonSprite: THREE.Sprite;
  private stars: THREE.Points;
  private starMat: THREE.PointsMaterial;
  private clouds: { sprite: THREE.Sprite; angle: number; dist: number; y: number; speed: number }[] = [];
  private cloudMatBase: THREE.CanvasTexture;
  private lastCssKey = '';

  constructor() {
    this.group.name = 'DayNight_Sky';

    const sunTex = makeGlowSpriteTexture('rgba(255,254,235,1)', 'rgba(255,232,162,0.88)', 'rgba(255,196,112,0.18)');
    this.sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex, transparent: true, depthWrite: false, fog: false }));
    this.sunSprite.scale.set(58, 58, 1);
    this.sunSprite.renderOrder = -10;
    this.group.add(this.sunSprite);

    const moonTex = makeGlowSpriteTexture('rgba(245,250,255,1)', 'rgba(202,226,255,0.72)', 'rgba(148,186,240,0.12)');
    this.moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTex, transparent: true, depthWrite: false, fog: false }));
    this.moonSprite.scale.set(36, 36, 1);
    this.moonSprite.renderOrder = -10;
    this.group.add(this.moonSprite);

    // Twinkling starfield dome
    const starCount = 340;
    const pos = new Float32Array(starCount * 3);
    const col = new Float32Array(starCount * 3);
    const c = new THREE.Color();
    for (let i = 0; i < starCount; i++) {
      const u = ((Math.sin(i * 12.9898 + 1.3) * 43758.5453) % 1 + 1) % 1;
      const v = ((Math.sin(i * 78.233 + 5.7) * 43758.5453) % 1 + 1) % 1;
      const theta = u * Math.PI * 2;
      const phi = Math.acos(0.14 + v * 0.85);
      const R = 360;
      pos[i * 3] = Math.sin(phi) * Math.cos(theta) * R;
      pos[i * 3 + 1] = Math.cos(phi) * R;
      pos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * R;
      c.setHSL(0.56 + ((i * 7) % 10) * 0.015, 0.35, 0.85 + ((i * 13) % 10) * 0.015);
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    const sgeo = new THREE.BufferGeometry();
    sgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sgeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.starMat = new THREE.PointsMaterial({
      size: 2.8,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      sizeAttenuation: true,
    });
    this.stars = new THREE.Points(sgeo, this.starMat);
    this.stars.renderOrder = -11;
    this.group.add(this.stars);

    // Drifting marshmallow-soft sky clouds
    this.cloudMatBase = makeFluffyCloudTexture();
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.cloudMatBase,
        color: 0xffffff,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        fog: false,
      });
      const sp = new THREE.Sprite(mat);
      const scale = 42 + ((i * 29) % 34);
      sp.scale.set(scale * 1.9, scale * 0.95, 1);
      sp.renderOrder = -8;
      this.group.add(sp);
      this.clouds.push({
        sprite: sp,
        angle: (i / 16) * Math.PI * 2 + (i % 3) * 0.17,
        dist: 170 + (i % 4) * 34,
        y: 66 + (i % 5) * 14,
        speed: 0.005 + (i % 4) * 0.0022,
      });
    }
  }

  update(sample: DayNightSample, anchor: THREE.Vector3, elapsed: number, stageEl?: HTMLElement | null, underwater = false) {
    this.group.position.set(anchor.x, 0, anchor.z);
    this.group.visible = !underwater;

    if (!underwater) {
      const R = 310;
      this.sunSprite.position.set(sample.sunDir[0] * R, sample.sunDir[1] * R, sample.sunDir[2] * R);
      this.sunSprite.visible = sample.sunDir[1] > -0.14;
      (this.sunSprite.material as THREE.SpriteMaterial).opacity = smoothstep(-0.12, 0.14, sample.sunDir[1]);

      this.moonSprite.position.set(sample.moonDir[0] * R, sample.moonDir[1] * R, sample.moonDir[2] * R);
      this.moonSprite.visible = sample.moonDir[1] > -0.14;
      (this.moonSprite.material as THREE.SpriteMaterial).opacity = smoothstep(-0.1, 0.16, sample.moonDir[1]) * 0.92;

      this.starMat.opacity = sample.starOpacity * (0.85 + Math.sin(elapsed * 2.1) * 0.15);
      this.stars.visible = this.starMat.opacity > 0.01;
      this.stars.rotation.y = elapsed * 0.003;

      const tint = new THREE.Color(sample.cloudTint);
      for (let i = 0; i < this.clouds.length; i++) {
        const cl = this.clouds[i];
        const a = cl.angle + elapsed * cl.speed;
        cl.sprite.position.set(Math.cos(a) * cl.dist, cl.y + Math.sin(elapsed * 0.3 + i) * 1.4, Math.sin(a) * cl.dist);
        const m = cl.sprite.material as THREE.SpriteMaterial;
        m.color.copy(tint);
        m.opacity = lerp(0.76, 0.34, sample.nightFactor);
      }
    }

    // Paint the host stage backdrop: deep luminous ocean gradient underwater, sky gradient above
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
        const key = `${sample.skyTop}|${sample.skyMid}|${sample.skyHorizon}`;
        if (key !== this.lastCssKey) {
          this.lastCssKey = key;
          stageEl.style.background = `linear-gradient(180deg, ${sample.skyTop} 0%, ${sample.skyMid} 16%, ${sample.skyHorizon} 36%, ${sample.skyHorizon} 100%)`;
        }
      }
    }
  }

  dispose() {
    this.cloudMatBase.dispose();
    (this.sunSprite.material as THREE.SpriteMaterial).map?.dispose();
    (this.sunSprite.material as THREE.SpriteMaterial).dispose();
    (this.moonSprite.material as THREE.SpriteMaterial).map?.dispose();
    (this.moonSprite.material as THREE.SpriteMaterial).dispose();
    this.stars.geometry.dispose();
    this.starMat.dispose();
    for (const c of this.clouds) (c.sprite.material as THREE.SpriteMaterial).dispose();
  }
}
