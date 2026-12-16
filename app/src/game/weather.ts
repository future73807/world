import * as THREE from 'three';
import { clamp, lerp, mulberry32, smoothstep } from '../lib/noise';
import type { BiomeWeights } from './biomes';
import { SEA } from './world';

/**
 * 5-State Dynamic Weather, Biome Micro-Climate & Refined Stylized Airborne VFX System.
 *
 * States: `clear` | `rain` | `snow` | `storm` | `mist` (plus `auto` cycling mode).
 * Biome micro-climate overrides:
 *   - Snow / Glacier / Tundra / Alpine peaks: rain & storm transform into crystalline snow / blizzard.
 *   - Desert / Badlands: rain & storm transform into billowing golden sandstorm wisps (zero wetness).
 *   - Volcanic: slow drifting ash motes & glowing warm embers.
 *   - Lush Meadow / Forest in clear breeze: sculpted 3D curved sakura petals, sunlit golden pollen motes & gossamer wind ribbons.
 *
 * All airborne particles use dedicated soft custom GLSL shaders (zero hard polygon chunks or flat sticks)
 * with smooth height, distance, and near-camera lens fade envelopes.
 */

export type WeatherKind = 'clear' | 'rain' | 'snow' | 'storm' | 'mist';
export type WeatherMode = 'auto' | WeatherKind;
export type MicroClimateKind = 'normal' | 'snow' | 'sandstorm' | 'ash' | 'petals';

export const WEATHER_LABELS: Record<WeatherKind, string> = {
  clear: '晴朗',
  rain: '细雨',
  snow: '飘雪',
  storm: '雷暴',
  mist: '浓雾',
};

export const WEATHER_CYCLE_ORDER: WeatherMode[] = ['auto', 'clear', 'rain', 'snow', 'storm', 'mist'];

export interface WeatherSnapshot {
  mode: WeatherMode;
  kind: WeatherKind;
  label: string;
  microClimate: MicroClimateKind;
  intensity: number;
  /** 0..1 dampness darkening terrain/props/slime */
  wetness: number;
  /** 0..1 dynamic snow layer on upward-facing facets */
  snowCover: number;
  /** 0..1 active rain strength (used for ripples, water boost, wildlife shelter) */
  rainAmount: number;
  /** 0..1 active snowfall strength */
  snowAmount: number;
  /** 0..1 active storm strength (waves, lightning, wind) */
  stormAmount: number;
  /** 0..1 active mist fog boost */
  mistAmount: number;
  /** 0..1 wind speed scalar */
  windStrength: number;
  /** 0..1 transient lightning sky flash */
  lightningFlash: number;
}

interface DropParticle {
  ox: number;
  oy: number;
  oz: number;
  speed: number;
  len: number;
  phase: number;
}

interface DriftParticle {
  ox: number;
  oy: number;
  oz: number;
  speed: number;
  sway: number;
  phase: number;
  rotSpeed: number;
  scale: number;
  variant: number;
}

interface WindRibbon {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  ox: number;
  oy: number;
  oz: number;
  phase: number;
  speed: number;
  yaw: number;
}

interface RippleRing {
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
  active: boolean;
}

/* -------------------------------------------------------------------------- */
/*  Custom Soft Stylized VFX Shaders                                          */
/* -------------------------------------------------------------------------- */

// 1. Velocity-aligned cylindrical billboard raindrop streaks (tapered gossamer tail -> bright tip)
const RAIN_VERT = /* glsl */ `
  uniform vec3 uRainAxis;
  varying vec2 vUv;
  varying float vFade;

  void main() {
    vUv = uv;
    vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    float wScale = length(instanceMatrix[0].xyz);
    float hScale = length(instanceMatrix[1].xyz);
    vec3 toCam = normalize(cameraPosition - center);
    vec3 side = cross(uRainAxis, toCam);
    float sLen = length(side);
    side = sLen > 0.001 ? side / sLen : vec3(1.0, 0.0, 0.0);

    vec3 worldPos = center + side * (position.x * wScale) + uRainAxis * (position.y * hScale);
    float camDist = length(cameraPosition - center);
    float nearFade = smoothstep(1.35, 3.6, camDist);
    float farFade = smoothstep(26.5, 13.5, camDist);
    vFade = nearFade * farFade;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const RAIN_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uColor;
  varying vec2 vUv;
  varying float vFade;

  void main() {
    // Tapered raindrop streak: fine misty top tail -> crisp luminous droplet tip at bottom (vUv.y = 0)
    float across = exp(-pow((vUv.x - 0.5) * 2.0, 2.0) * 5.8);
    float tail = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.45) * smoothstep(0.0, 0.14, vUv.y);
    float headGlint = exp(-pow((vUv.y - 0.13) * 8.0, 2.0)) * 0.45;
    float alpha = (tail + headGlint) * across * uOpacity * vFade;
    if (alpha < 0.008) discard;
    vec3 col = mix(uColor, vec3(1.0, 1.0, 1.0), headGlint * 0.8);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// 2. Crystalline 6-point star-flake + soft frosty bokeh snow billboard
const SNOW_VERT = /* glsl */ `
  attribute float aRot;
  varying vec2 vUv;
  varying float vFade;
  varying float vRot;

  void main() {
    vUv = uv;
    vRot = aRot;
    vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    float sz = length(instanceMatrix[0].xyz);
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 worldPos = center + (camRight * position.x + camUp * position.y) * sz;

    float camDist = length(cameraPosition - center);
    vFade = smoothstep(1.2, 3.2, camDist) * smoothstep(26.0, 13.0, camDist);
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const SNOW_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uColor;
  varying vec2 vUv;
  varying float vFade;
  varying float vRot;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float c = cos(vRot), s = sin(vRot);
    vec2 rp = mat2(c, -s, s, c) * p;
    float ang = atan(rp.y, rp.x);
    // Delicate 6-fold crystal star inside a soft frosty bokeh glow
    float star = 0.65 + 0.35 * cos(ang * 6.0);
    float crystal = smoothstep(0.62 * star, 0.10, r);
    float bokeh = exp(-r * r * 3.8) * 0.65;
    float alpha = clamp(crystal * 0.72 + bokeh * 0.55, 0.0, 1.0) * uOpacity * vFade;
    if (alpha < 0.01) discard;
    vec3 col = mix(uColor, vec3(1.0, 1.0, 1.0), crystal * 0.5);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// 3. Sculpted 3D curved sakura blossom petal shader (soft translucent sunlit glow + lens fade)
const PETAL_VERT = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vNormalW;
  varying float vFade;

  void main() {
    vColor = color;
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(instanceMatrix) * normal);
    float camDist = length(cameraPosition - wp.xyz);
    vFade = smoothstep(1.2, 3.0, camDist) * smoothstep(25.0, 12.0, camDist);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const PETAL_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uSunDir;
  varying vec3 vColor;
  varying vec3 vNormalW;
  varying float vFade;

  void main() {
    // Subsurface backlit translucency so petals glow warmly in sunlight from both sides
    float ndl = abs(dot(normalize(vNormalW), normalize(uSunDir)));
    vec3 col = vColor * (0.86 + 0.28 * ndl);
    float alpha = uOpacity * vFade;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// 4. Sunlit golden pollen / air motes (soft Gaussian bokeh glow floating in sunbeams)
const MOTE_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uAnchor;
  attribute float aPhase;
  attribute float aSize;
  varying float vFade;
  varying float vPulse;

  void main() {
    vec3 rel = position;
    // Lazy upward thermal curl drift wrapped seamlessly around player box
    rel.y = mod(rel.y + uTime * (0.18 + fract(aPhase) * 0.14), 10.5) - 0.5;
    rel.x += sin(uTime * 0.42 + aPhase) * 1.15;
    rel.z += cos(uTime * 0.36 + aPhase * 1.3) * 1.15;
    vec3 worldPos = uAnchor + rel;

    float heightEnv = smoothstep(-0.3, 1.4, rel.y) * smoothstep(10.0, 7.6, rel.y);
    float camDist = length(cameraPosition - worldPos);
    float distEnv = smoothstep(1.1, 2.8, camDist) * smoothstep(20.0, 8.5, camDist);
    vFade = heightEnv * distEnv;
    vPulse = 0.55 + 0.45 * sin(uTime * 1.85 + aPhase * 3.1);

    vec4 mv = modelViewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp((aSize * uPixelRatio * 34.0) / max(1.4, -mv.z), 2.2, 16.0);
  }
`;

const MOTE_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uColor;
  varying float vFade;
  varying float vPulse;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float core = exp(-r * r * 10.5);
    float aura = exp(-r * r * 2.8) * 0.45;
    float a = (core + aura) * vFade * vPulse * uOpacity;
    if (a < 0.008) discard;
    vec3 col = mix(uColor, vec3(1.0, 1.0, 0.96), core * 0.65);
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// 5. Gossamer Wind Waker / BotW curved breeze ribbons
const WIND_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vDistFade;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float d = length(cameraPosition - wp.xyz);
    vDistFade = smoothstep(2.0, 5.5, d) * smoothstep(36.0, 18.0, d);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WIND_FRAG = /* glsl */ `
  uniform float uPhase;
  uniform float uOpacity;
  uniform vec3 uColor;
  varying vec2 vUv;
  varying float vDistFade;

  void main() {
    // Traveling silky breeze pulse along the curved ribbon
    float head = fract(uPhase);
    float span = 0.46;
    float d = vUv.x - head;
    float along = smoothstep(-span, -span * 0.25, d) * smoothstep(0.05, -0.06, d);
    // Also wrap smoothly across seam
    float dWrap = vUv.x - (head - 1.0);
    along = max(along, smoothstep(-span, -span * 0.25, dWrap) * smoothstep(0.05, -0.06, dWrap));
    // Taper ribbon ends and cross-section cleanly
    float endEnv = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159);
    float across = exp(-pow((vUv.y - 0.5) * 2.0, 2.0) * 4.5);
    float a = along * endEnv * across * uOpacity * vDistFade;
    if (a < 0.006) discard;
    gl_FragColor = vec4(uColor, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// 6. Soft sandstorm wisps & glowing volcanic embers/ash billboard
const HAZARD_VERT = /* glsl */ `
  attribute float aVariant;
  varying vec2 vUv;
  varying float vFade;
  varying float vVariant;

  void main() {
    vUv = uv;
    vVariant = aVariant;
    vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    float sx = length(instanceMatrix[0].xyz);
    float sy = length(instanceMatrix[1].xyz);
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 worldPos = center + camRight * (position.x * sx) + camUp * (position.y * sy);
    float camDist = length(cameraPosition - center);
    vFade = smoothstep(1.3, 3.4, camDist) * smoothstep(26.0, 13.0, camDist);
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const HAZARD_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform float uMode; // 0 = sandstorm dust wisp, 1 = volcanic embers & ash
  uniform float uTime;
  varying vec2 vUv;
  varying float vFade;
  varying float vVariant;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    if (uMode < 0.5) {
      // Soft wind-streaked golden sand dust
      float dust = exp(-r * r * 3.2);
      float a = dust * uOpacity * vFade * 0.55;
      if (a < 0.01) discard;
      gl_FragColor = vec4(vec3(0.82, 0.58, 0.28), a);
    } else {
      // Volcanic: ~45% glowing warm orange-gold embers, ~55% soft charcoal-gray drifting ash
      if (vVariant > 0.55) {
        float pulse = 0.65 + 0.35 * sin(uTime * 5.2 + vVariant * 24.0);
        float core = exp(-r * r * 12.0);
        float halo = exp(-r * r * 3.2) * 0.65;
        vec3 col = mix(vec3(1.0, 0.22, 0.03), vec3(1.0, 0.78, 0.24), core);
        float a = (core + halo) * pulse * uOpacity * vFade;
        if (a < 0.01) discard;
        gl_FragColor = vec4(col * 1.6, a);
      } else {
        float ash = exp(-r * r * 4.5);
        float a = ash * uOpacity * vFade * 0.48;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vec3(0.18, 0.17, 0.18), a);
      }
    }
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// 7. Dual concentric soft-feathered raindrop ripples
const RIPPLE_VERT = /* glsl */ `
  attribute float aLife;
  varying vec2 vUv;
  varying float vLife;
  void main() {
    vUv = uv;
    vLife = aLife;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const RIPPLE_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vLife;
  void main() {
    if (vLife <= 0.001 || vLife >= 0.999) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float ring1 = exp(-pow((r - vLife * 0.88) * 14.0, 2.0));
    float ring2 = exp(-pow((r - max(0.0, vLife - 0.22) * 0.72) * 16.0, 2.0)) * 0.55;
    float env = sin(vLife * 3.14159) * (1.0 - vLife * 0.35);
    float a = (ring1 + ring2) * env * uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vec3(0.80, 0.94, 1.0), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// 8. Forked glowing lightning bolt (hot white core + electric cyan-blue corona)
const BOLT_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BOLT_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float center = 1.0 - abs(vUv.x * 2.0 - 1.0);
    float core = pow(clamp(center, 0.0, 1.0), 3.6);
    float corona = pow(clamp(center, 0.0, 1.0), 1.25) * 0.65;
    float tipFade = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
    float a = (core + corona) * tipFade * uOpacity;
    if (a < 0.01) discard;
    vec3 col = mix(vec3(0.32, 0.64, 1.0), vec3(1.0, 1.0, 1.0), core);
    gl_FragColor = vec4(col * 2.2, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Builds a delicate 3D cupped & heart-notched cherry blossom petal with rose-to-ivory gradient. */
function buildSakuraPetalGeometry(): THREE.BufferGeometry {
  // 8 vertices forming a graceful cupped teardrop with notched upper tip
  const verts = [
    [0.0, 0.0, -0.095],      // 0: tapered base stem
    [-0.058, 0.012, -0.025], // 1: lower-left curve (slightly cupped up)
    [0.0, -0.006, 0.0],      // 2: cupped midrib center
    [0.058, 0.012, -0.025],  // 3: lower-right curve
    [-0.068, 0.022, 0.055],  // 4: upper-left lobe
    [0.0, 0.008, 0.045],     // 5: heart notch center
    [0.068, 0.022, 0.055],   // 6: upper-right lobe
    [-0.032, 0.028, 0.095],  // 7: left petal tip
    [0.032, 0.028, 0.095],   // 8: right petal tip
  ];
  const tris = [
    [0, 1, 2],
    [0, 2, 3],
    [1, 4, 2],
    [2, 4, 5],
    [2, 5, 6],
    [2, 6, 3],
    [4, 7, 5],
    [5, 8, 6],
  ];
  const baseCol = new THREE.Color(0xff94bc); // soft rose pink base
  const midCol = new THREE.Color(0xffc9de);  // sakura blush
  const tipCol = new THREE.Color(0xfff5f9);  // creamy ivory petal rim
  const c = new THREE.Color();

  const positions: number[] = [];
  const colors: number[] = [];
  for (const [ia, ib, ic] of tris) {
    for (const idx of [ia, ib, ic]) {
      const v = verts[idx];
      positions.push(v[0], v[1], v[2]);
      const t = clamp((v[2] + 0.095) / 0.19, 0, 1);
      if (t < 0.5) c.copy(baseCol).lerp(midCol, t * 2);
      else c.copy(midCol).lerp(tipCol, (t - 0.5) * 2);
      colors.push(c.r, c.g, c.b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Builds a gracefully curving gossamer breeze ribbon mesh. */
function buildWindRibbonGeometry(length = 9.5, width = 0.24, segs = 20): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = (t - 0.5) * length;
    const y = Math.sin(t * Math.PI * 2.0) * 0.42 + Math.sin(t * Math.PI) * 0.28;
    const z = Math.cos(t * Math.PI * 1.5) * 0.55;
    const hw = width * (0.45 + 0.55 * Math.sin(t * Math.PI));
    pos.push(x, y - hw, z, x, y + hw, z);
    uv.push(t, 0, t, 1);
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

export class WeatherSystem {
  readonly group = new THREE.Group();

  private mode: WeatherMode = 'auto';
  private current: WeatherKind = 'clear';
  private target: WeatherKind = 'clear';
  private blend = 1;
  private transitionDur = 12;
  private autoTimer = 95;
  private rng = mulberry32(0x7f4a7c15);

  private wetness = 0;
  private snowCover = 0;
  private rainAmount = 0;
  private snowAmount = 0;
  private stormAmount = 0;
  private mistAmount = 0;
  private windStrength = 0.15;
  private microClimate: MicroClimateKind = 'normal';

  private stormElapsed = 0;
  private boltCooldown = 11;
  private boltTimer = 0;
  private lightningFlash = 0;
  private rippleTimer = 0;

  // 1. Velocity-aligned soft raindrop streaks
  private rainMesh: THREE.InstancedMesh;
  private rainMat: THREE.ShaderMaterial;
  private drops: DropParticle[] = [];

  // 2. Crystalline star-flake + bokeh snow billboards
  private snowMesh: THREE.InstancedMesh;
  private snowMat: THREE.ShaderMaterial;
  private snowRotAttr: THREE.InstancedBufferAttribute;
  private snowParticles: DriftParticle[] = [];

  // 3. Dedicated curved 3D cherry-blossom petals
  private petalMesh: THREE.InstancedMesh;
  private petalMat: THREE.ShaderMaterial;
  private petalParticles: DriftParticle[] = [];

  // 4. Sunlit golden air motes / floating pollen
  private motePoints: THREE.Points;
  private moteMat: THREE.ShaderMaterial;

  // 5. Gossamer curved breeze wind ribbons
  private windRibbons: WindRibbon[] = [];

  // 6. Soft sandstorm wisps & glowing volcanic embers/ash
  private hazardMesh: THREE.InstancedMesh;
  private hazardMat: THREE.ShaderMaterial;
  private hazardParticles: DriftParticle[] = [];

  // 7. Dual-ring soft-feathered raindrop ripples
  private rippleMesh: THREE.InstancedMesh;
  private rippleMat: THREE.ShaderMaterial;
  private rippleLifeAttr: THREE.InstancedBufferAttribute;
  private ripples: RippleRing[] = [];

  // 8. Forked glowing 3D lightning bolt
  private boltMesh: THREE.Mesh;
  private boltMat: THREE.ShaderMaterial;

  private dummy = new THREE.Object3D();

  constructor() {
    this.group.name = 'Weather_System';

    // 1. Velocity-aligned soft raindrop streaks (400 instances, tighter framing for rich cinema rain)
    const rainGeo = new THREE.PlaneGeometry(0.074, 1.25);
    this.rainMat = new THREE.ShaderMaterial({
      vertexShader: RAIN_VERT,
      fragmentShader: RAIN_FRAG,
      uniforms: {
        uRainAxis: { value: new THREE.Vector3(0.18, -0.98, 0.03).normalize() },
        uOpacity: { value: 0.62 },
        uColor: { value: new THREE.Color(0xdcf0ff) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const rainCount = 400;
    this.rainMesh = new THREE.InstancedMesh(rainGeo, this.rainMat, rainCount);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.renderOrder = 5;
    for (let i = 0; i < rainCount; i++) {
      const r = 1.5 + Math.sqrt(this.rng()) * 16.5;
      const a = this.rng() * Math.PI * 2;
      this.drops.push({
        ox: Math.cos(a) * r,
        oy: this.rng() * 17,
        oz: Math.sin(a) * r,
        speed: 14.8 + this.rng() * 5.8,
        len: 0.85 + this.rng() * 0.62,
        phase: this.rng() * Math.PI * 2,
      });
    }
    this.group.add(this.rainMesh);

    // 2. Crystalline snowflakes (420 camera-facing shader billboards, layered foreground + midground depth)
    const snowGeo = new THREE.PlaneGeometry(0.28, 0.28);
    const snowCount = 420;
    const snowRots = new Float32Array(snowCount);
    this.snowRotAttr = new THREE.InstancedBufferAttribute(snowRots, 1);
    snowGeo.setAttribute('aRot', this.snowRotAttr);
    this.snowMat = new THREE.ShaderMaterial({
      vertexShader: SNOW_VERT,
      fragmentShader: SNOW_FRAG,
      uniforms: {
        uOpacity: { value: 0.90 },
        uColor: { value: new THREE.Color(0xf4fbff) },
      },
      transparent: true,
      depthWrite: false,
    });
    this.snowMesh = new THREE.InstancedMesh(snowGeo, this.snowMat, snowCount);
    this.snowMesh.frustumCulled = false;
    this.snowMesh.renderOrder = 5;
    for (let i = 0; i < snowCount; i++) {
      const r = 1.4 + Math.sqrt(this.rng()) * 16.8;
      const a = this.rng() * Math.PI * 2;
      this.snowParticles.push({
        ox: Math.cos(a) * r,
        oy: this.rng() * 13,
        oz: Math.sin(a) * r,
        speed: 0.82 + this.rng() * 0.65,
        sway: 0.35 + this.rng() * 0.55,
        phase: this.rng() * Math.PI * 2,
        rotSpeed: (this.rng() - 0.5) * 1.8,
        scale: 0.62 + this.rng() * 0.88,
        variant: this.rng(),
      });
    }
    this.group.add(this.snowMesh);

    // 3. Curved notched 3D cherry-blossom petals (220 instances)
    const petalGeo = buildSakuraPetalGeometry();
    petalGeo.scale(1.22, 1.22, 1.22);
    this.petalMat = new THREE.ShaderMaterial({
      vertexShader: PETAL_VERT,
      fragmentShader: PETAL_FRAG,
      uniforms: {
        uOpacity: { value: 0.92 },
        uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.4).normalize() },
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const petalCount = 220;
    this.petalMesh = new THREE.InstancedMesh(petalGeo, this.petalMat, petalCount);
    this.petalMesh.frustumCulled = false;
    this.petalMesh.renderOrder = 5;
    for (let i = 0; i < petalCount; i++) {
      const r = 1.4 + Math.sqrt(this.rng()) * 16.2;
      const a = this.rng() * Math.PI * 2;
      this.petalParticles.push({
        ox: Math.cos(a) * r,
        oy: this.rng() * 10.5,
        oz: Math.sin(a) * r,
        speed: 0.44 + this.rng() * 0.34,
        sway: 0.55 + this.rng() * 0.72,
        phase: this.rng() * Math.PI * 2,
        rotSpeed: 1.1 + this.rng() * 1.4,
        scale: 0.88 + this.rng() * 0.68,
        variant: this.rng(),
      });
    }
    this.group.add(this.petalMesh);

    // 4. Sunlit golden air motes / pollen floating lazily in warm daytime sunbeams (200 points)
    const moteCount = 200;
    const mPos = new Float32Array(moteCount * 3);
    const mPhase = new Float32Array(moteCount);
    const mSize = new Float32Array(moteCount);
    for (let i = 0; i < moteCount; i++) {
      const r = 1.3 + Math.sqrt(this.rng()) * 14.0;
      const a = this.rng() * Math.PI * 2;
      mPos[i * 3] = Math.cos(a) * r;
      mPos[i * 3 + 1] = this.rng() * 7.8;
      mPos[i * 3 + 2] = Math.sin(a) * r;
      mPhase[i] = this.rng() * Math.PI * 2;
      mSize[i] = 0.95 + this.rng() * 1.55;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
    moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(mPhase, 1));
    moteGeo.setAttribute('aSize', new THREE.BufferAttribute(mSize, 1));
    this.moteMat = new THREE.ShaderMaterial({
      vertexShader: MOTE_VERT,
      fragmentShader: MOTE_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1 },
        uAnchor: { value: new THREE.Vector3() },
        uOpacity: { value: 0.72 },
        uColor: { value: new THREE.Color(0xffe89c) },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.motePoints = new THREE.Points(moteGeo, this.moteMat);
    this.motePoints.frustumCulled = false;
    this.motePoints.renderOrder = 5;
    this.group.add(this.motePoints);

    // 5. Eighteen gossamer breeze wind ribbons (graceful stylized wind wisps)
    const ribbonGeo = buildWindRibbonGeometry(7.8, 0.30, 22);
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: WIND_VERT,
        fragmentShader: WIND_FRAG,
        uniforms: {
          uPhase: { value: this.rng() },
          uOpacity: { value: 0.34 },
          uColor: { value: new THREE.Color(0xf6fcff) },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(ribbonGeo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      const r = 3.2 + this.rng() * 13.5;
      const a = (i / 18) * Math.PI * 2 + this.rng() * 0.35;
      this.group.add(mesh);
      this.windRibbons.push({
        mesh,
        mat,
        ox: Math.cos(a) * r,
        oy: 1.4 + this.rng() * 5.2,
        oz: Math.sin(a) * r,
        phase: this.rng(),
        speed: 0.22 + this.rng() * 0.14,
        yaw: (this.rng() - 0.5) * 0.55,
      });
    }

    // 6. Soft sandstorm dust wisps & glowing volcanic embers/ash (180 instances)
    const hazardCount = 180;
    const hazardGeo = new THREE.PlaneGeometry(0.28, 0.28);
    const variants = new Float32Array(hazardCount);
    for (let i = 0; i < hazardCount; i++) {
      const v = this.rng();
      variants[i] = v;
      const r = 1.8 + Math.sqrt(this.rng()) * 23;
      const a = this.rng() * Math.PI * 2;
      this.hazardParticles.push({
        ox: Math.cos(a) * r,
        oy: this.rng() * 15,
        oz: Math.sin(a) * r,
        speed: 0.65 + this.rng() * 0.65,
        sway: 0.35 + this.rng() * 0.5,
        phase: this.rng() * Math.PI * 2,
        rotSpeed: 0,
        scale: 0.65 + this.rng() * 0.95,
        variant: v,
      });
    }
    hazardGeo.setAttribute('aVariant', new THREE.InstancedBufferAttribute(variants, 1));
    this.hazardMat = new THREE.ShaderMaterial({
      vertexShader: HAZARD_VERT,
      fragmentShader: HAZARD_FRAG,
      uniforms: {
        uOpacity: { value: 0.72 },
        uMode: { value: 0 },
        uTime: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
    });
    this.hazardMesh = new THREE.InstancedMesh(hazardGeo, this.hazardMat, hazardCount);
    this.hazardMesh.frustumCulled = false;
    this.hazardMesh.renderOrder = 5;
    this.group.add(this.hazardMesh);

    // 7. Dual-ring soft-feathered raindrop ripples (36 pooled quads)
    const ripGeo = new THREE.PlaneGeometry(1.75, 1.75);
    ripGeo.rotateX(-Math.PI / 2);
    const ripCount = 36;
    const ripLives = new Float32Array(ripCount);
    this.rippleLifeAttr = new THREE.InstancedBufferAttribute(ripLives, 1);
    ripGeo.setAttribute('aLife', this.rippleLifeAttr);
    this.rippleMat = new THREE.ShaderMaterial({
      vertexShader: RIPPLE_VERT,
      fragmentShader: RIPPLE_FRAG,
      uniforms: { uOpacity: { value: 0.62 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.rippleMesh = new THREE.InstancedMesh(ripGeo, this.rippleMat, ripCount);
    this.rippleMesh.frustumCulled = false;
    this.rippleMesh.renderOrder = 4;
    for (let i = 0; i < ripCount; i++) {
      this.ripples.push({ x: 0, y: -99, z: 0, age: 1, life: 0.5, active: false });
    }
    this.group.add(this.rippleMesh);

    // 8. Forked glowing 3D lightning bolt (main trunk + 2 natural side forks)
    const boltGeo = this.buildBoltGeometry();
    this.boltMat = new THREE.ShaderMaterial({
      vertexShader: BOLT_VERT,
      fragmentShader: BOLT_FRAG,
      uniforms: { uOpacity: { value: 0 } },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.boltMesh = new THREE.Mesh(boltGeo, this.boltMat);
    this.boltMesh.visible = false;
    this.boltMesh.renderOrder = 6;
    this.group.add(this.boltMesh);
  }

  private buildBoltGeometry(): THREE.BufferGeometry {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];

    const addRibbon = (pts: [number, number, number][], baseW: number, tipW: number) => {
      const startV = pos.length / 3;
      const n = pts.length - 1;
      for (let i = 0; i <= n; i++) {
        const f = i / Math.max(1, n);
        const w = lerp(baseW, tipW, f);
        const [x, y, z] = pts[i];
        pos.push(x - w, y, z, x + w, y, z);
        uv.push(0, 1 - f, 1, 1 - f);
        if (i < n) {
          const a = startV + i * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
    };

    // Main jagged lightning trunk
    const trunk: [number, number, number][] = [];
    let x = 0;
    let z = 0;
    const totalH = 48;
    const segs = 14;
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const y = (1 - f) * totalH;
      if (i > 0 && i < segs) {
        x += (this.rng() - 0.5) * 3.6;
        z += (this.rng() - 0.5) * 3.2;
      }
      trunk.push([x, y, z]);
    }
    addRibbon(trunk, 0.95, 0.24);

    // Two organic side forks branching off upper-middle trunk
    for (const [branchAt, dir] of [[4, 1], [7, -1]] as [number, number][]) {
      const origin = trunk[branchAt];
      const fork: [number, number, number][] = [origin];
      let fx = origin[0];
      let fy = origin[1];
      let fz = origin[2];
      for (let k = 1; k <= 5; k++) {
        fx += dir * (1.2 + this.rng() * 1.4);
        fy -= 2.4 + this.rng() * 1.4;
        fz += (this.rng() - 0.5) * 1.8;
        fork.push([fx, Math.max(1, fy), fz]);
      }
      addRibbon(fork, 0.42, 0.08);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    return geo;
  }

  setMode(mode: WeatherMode, instant = false): void {
    this.mode = mode;
    if (mode !== 'auto') {
      this.transitionTo(mode, instant ? 0.01 : 3.2);
      if (instant) {
        this.current = mode;
        this.target = mode;
        this.blend = 1;
        if (mode === 'snow') this.snowCover = 0.85;
        if (mode === 'rain' || mode === 'storm') this.wetness = 0.85;
      }
    } else {
      this.autoTimer = 60;
    }
  }

  getMode(): WeatherMode {
    return this.mode;
  }

  cycleMode(): WeatherMode {
    const idx = WEATHER_CYCLE_ORDER.indexOf(this.mode);
    const next = WEATHER_CYCLE_ORDER[(idx + 1) % WEATHER_CYCLE_ORDER.length];
    this.setMode(next);
    return next;
  }

  transitionTo(next: WeatherKind, durationSec = 14): void {
    if (next === this.target && this.blend < 1) return;
    if (next === this.current && this.blend >= 1) return;
    this.current = this.target;
    this.target = next;
    this.blend = 0;
    this.transitionDur = Math.max(1.2, durationSec);
  }

  update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    camPos: THREE.Vector3,
    dayTime: number,
    biomeWeights: BiomeWeights,
    surfaceHeight: (x: number, z: number) => number,
    underwater: boolean,
    insideCave: boolean,
  ): WeatherSnapshot {
    // 1. Advance automatic weather schedule
    if (this.mode === 'auto') {
      this.autoTimer -= dt;
      if (this.autoTimer <= 0) {
        this.autoTimer = 105 + this.rng() * 85;
        const isDawn = dayTime > 0.20 && dayTime < 0.33;
        const r = this.rng();
        let next: WeatherKind = 'clear';
        if (isDawn && r < 0.38) next = 'mist';
        else if (r < 0.44) next = 'clear';
        else if (r < 0.66) next = 'rain';
        else if (r < 0.80) next = 'mist';
        else if (r < 0.91) next = 'snow';
        else next = 'storm';
        this.transitionTo(next, 14);
      }
    }

    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / this.transitionDur);
      if (this.blend >= 1) this.current = this.target;
    }

    const wFrom = this.weightsOf(this.current);
    const wTo = this.weightsOf(this.target);
    const k = smoothstep(0, 1, this.blend);
    const baseRain = lerp(wFrom.rain, wTo.rain, k);
    const baseSnow = lerp(wFrom.snow, wTo.snow, k);
    const baseStorm = lerp(wFrom.storm, wTo.storm, k);
    const baseMist = lerp(wFrom.mist, wTo.mist, k);

    // 2. Local biome micro-climate overrides
    const coldFactor = clamp(
      biomeWeights.snow + biomeWeights.glacier + biomeWeights.tundra * 0.85 + smoothstep(10.5, 14.0, playerPos.y),
      0,
      1,
    );
    const aridFactor = clamp(biomeWeights.desert + biomeWeights.badlands * 0.9, 0, 1);
    const volcanicFactor = clamp(biomeWeights.volcanic, 0, 1);
    const lushFactor = clamp(biomeWeights.meadow + biomeWeights.forest * 0.8, 0, 1);

    const precip = Math.max(baseRain, baseStorm);
    let effRain = baseRain;
    let effSnow = baseSnow;
    let effSand = 0;
    let effAsh = 0;
    let effPetals = 0;

    if (coldFactor > 0.45 && precip > 0.05) {
      effSnow = Math.max(effSnow, precip * coldFactor);
      effRain *= 1 - coldFactor;
    }
    if (aridFactor > 0.45 && precip > 0.05) {
      effSand = precip * aridFactor;
      effRain *= 1 - aridFactor;
    }
    if (volcanicFactor > 0.45) {
      effAsh = Math.max(0.35, precip * 0.85) * volcanicFactor;
      effRain *= 1 - volcanicFactor * 0.7;
    }
    if (lushFactor > 0.55 && precip < 0.15 && effSnow < 0.15 && baseMist < 0.5) {
      effPetals = lushFactor * 0.6;
    }

    if (effSand > 0.25) this.microClimate = 'sandstorm';
    else if (effAsh > 0.3) this.microClimate = 'ash';
    else if (effSnow > 0.25 && this.target !== 'snow') this.microClimate = 'snow';
    else if (effPetals > 0.3 && this.target === 'clear') this.microClimate = 'petals';
    else this.microClimate = 'normal';

    this.rainAmount = clamp(effRain, 0, 1);
    this.snowAmount = clamp(effSnow, 0, 1);
    this.stormAmount = clamp(baseStorm, 0, 1);
    this.mistAmount = clamp(baseMist + effSand * 0.45, 0, 1);
    this.windStrength = clamp(0.18 + this.rainAmount * 0.28 + this.stormAmount * 0.68 + effSand * 0.55, 0, 1);

    // Smooth wetness & GPU snow accumulation uniforms (zero mesh rebuilds!)
    const targetWet = this.rainAmount > 0.08 ? clamp(this.rainAmount * 0.85 + this.stormAmount * 0.35, 0, 1) : 0;
    if (targetWet > this.wetness) this.wetness = Math.min(targetWet, this.wetness + dt * 0.12);
    else this.wetness = Math.max(0, this.wetness - dt * 0.045);

    if (this.snowAmount > 0.12) {
      this.snowCover = Math.min(1, this.snowCover + dt * 0.065 * this.snowAmount);
    } else {
      this.snowCover = Math.max(0, this.snowCover - dt * 0.03);
    }

    // 3. Visibility masks (hide airborne VFX underwater or deep inside caves)
    const hideAir = underwater || insideCave;
    const isDay = dayTime > 0.22 && dayTime < 0.79;
    const dayWarmth = isDay ? Math.sin(clamp((dayTime - 0.22) / 0.57, 0, 1) * Math.PI) : 0;

    this.rainMesh.visible = !hideAir && this.rainAmount > 0.04;
    this.snowMesh.visible = !hideAir && this.snowAmount > 0.05;
    this.petalMesh.visible = !hideAir && effPetals > 0.12 && this.snowAmount < 0.15;
    const hazardStrength = Math.max(effSand, effAsh);
    this.hazardMesh.visible = !hideAir && hazardStrength > 0.1;
    const moteStrength = !hideAir && precip < 0.2 && this.snowAmount < 0.15 && effSand < 0.15 ? clamp(dayWarmth * 1.15, 0, 1) : 0;
    this.motePoints.visible = moteStrength > 0.04;
    const windRibbonAlpha = !hideAir && this.rainAmount < 0.35 && this.stormAmount < 0.35 ? (0.24 + this.windStrength * 0.26) * (0.50 + dayWarmth * 0.50) : 0;
    this.rippleMesh.visible = !underwater && !insideCave && this.rainAmount > 0.1;

    // 4. Animate velocity-aligned raindrop streaks
    if (this.rainMesh.visible) {
      const tilt = lerp(0.14, 0.42, this.stormAmount);
      const speedMul = 1 + this.stormAmount * 0.55;
      const axis = this.rainMat.uniforms.uRainAxis.value as THREE.Vector3;
      axis.set(Math.sin(tilt), -Math.cos(tilt), Math.sin(tilt) * 0.22).normalize();
      this.rainMat.uniforms.uOpacity.value = clamp(0.30 + this.rainAmount * 0.44 + this.stormAmount * 0.16, 0, 0.84);
      const activeRain = Math.floor(this.drops.length * clamp(this.rainAmount * 1.15, 0.25, 1));
      for (let i = 0; i < this.drops.length; i++) {
        if (i >= activeRain) {
          this.dummy.scale.setScalar(0.0001);
          this.dummy.updateMatrix();
          this.rainMesh.setMatrixAt(i, this.dummy.matrix);
          continue;
        }
        const d = this.drops[i];
        d.oy -= d.speed * speedMul * dt;
        if (d.oy < -1.5) d.oy += 17.5;
        const wx = playerPos.x + d.ox + d.oy * Math.sin(tilt) * 0.32;
        const wy = Math.max(SEA + 0.1, playerPos.y - 1.5 + d.oy);
        const wz = playerPos.z + d.oz;
        this.dummy.position.set(wx, wy, wz);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(1.0, d.len * (1 + this.stormAmount * 0.38), 1.0);
        this.dummy.updateMatrix();
        this.rainMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.rainMesh.instanceMatrix.needsUpdate = true;
    }

    // 5. Animate crystalline snowflakes
    if (this.snowMesh.visible) {
      this.snowMat.uniforms.uOpacity.value = clamp(0.42 + this.snowAmount * 0.56, 0, 0.96);
      const activeSnow = Math.floor(this.snowParticles.length * clamp(this.snowAmount * 1.15, 0.22, 1));
      const driftX = 0.6 + this.windStrength * 1.9;
      for (let i = 0; i < this.snowParticles.length; i++) {
        if (i >= activeSnow) {
          this.dummy.scale.setScalar(0.0001);
          this.dummy.updateMatrix();
          this.snowMesh.setMatrixAt(i, this.dummy.matrix);
          continue;
        }
        const f = this.snowParticles[i];
        f.oy -= f.speed * dt;
        f.ox += driftX * dt;
        if (f.oy < -1) f.oy += 13.5;
        if (f.ox > 18.5) f.ox -= 37;
        const sx = playerPos.x + f.ox + Math.sin(elapsed * 1.15 + f.phase) * f.sway;
        const sy = Math.max(SEA + 0.15, playerPos.y - 0.8 + f.oy);
        const sz = playerPos.z + f.oz + Math.cos(elapsed * 0.95 + f.phase * 1.3) * f.sway;
        this.dummy.position.set(sx, sy, sz);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(f.scale);
        this.dummy.updateMatrix();
        this.snowMesh.setMatrixAt(i, this.dummy.matrix);
        this.snowRotAttr.setX(i, elapsed * f.rotSpeed + f.phase);
      }
      this.snowRotAttr.needsUpdate = true;
      this.snowMesh.instanceMatrix.needsUpdate = true;
    }

    // 6. Animate curved 3D sakura blossom petals with aerodynamic flutter tumble
    if (this.petalMesh.visible) {
      this.petalMat.uniforms.uOpacity.value = clamp(effPetals * 1.25, 0.25, 0.92);
      const activePetals = Math.floor(this.petalParticles.length * clamp(effPetals * 1.15, 0.35, 1));
      const driftX = 0.85 + this.windStrength * 1.4;
      for (let i = 0; i < this.petalParticles.length; i++) {
        if (i >= activePetals) {
          this.dummy.scale.setScalar(0.0001);
          this.dummy.updateMatrix();
          this.petalMesh.setMatrixAt(i, this.dummy.matrix);
          continue;
        }
        const p = this.petalParticles[i];
        p.oy -= p.speed * dt;
        p.ox += driftX * dt;
        if (p.oy < -0.5) p.oy += 11.0;
        if (p.ox > 18.0) p.ox -= 36;
        // Organic swirling breeze curl
        const swirl = Math.sin(elapsed * 0.85 + p.phase) * p.sway;
        const lift = Math.sin(elapsed * 1.6 + p.phase * 2.1) * 0.22;
        const sx = playerPos.x + p.ox + swirl;
        const sy = Math.max(SEA + 0.18, playerPos.y - 0.4 + p.oy + lift);
        const sz = playerPos.z + p.oz + Math.cos(elapsed * 0.72 + p.phase * 1.4) * p.sway;
        this.dummy.position.set(sx, sy, sz);
        // Gentle leaf-fluttering oscillation rather than stiff uniform spinning
        this.dummy.rotation.set(
          Math.sin(elapsed * p.rotSpeed + p.phase) * 0.85,
          elapsed * p.rotSpeed * 0.55 + p.phase,
          Math.cos(elapsed * p.rotSpeed * 1.2 + p.phase) * 0.72,
        );
        this.dummy.scale.setScalar(p.scale);
        this.dummy.updateMatrix();
        this.petalMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.petalMesh.instanceMatrix.needsUpdate = true;
    }

    // 7. Update sunlit golden air motes
    if (this.motePoints.visible) {
      this.moteMat.uniforms.uTime.value = elapsed;
      this.moteMat.uniforms.uAnchor.value.copy(playerPos);
      this.moteMat.uniforms.uOpacity.value = moteStrength * 0.82;
    }

    // 8. Update gossamer curved breeze ribbons
    for (let i = 0; i < this.windRibbons.length; i++) {
      const wr = this.windRibbons[i];
      wr.mesh.visible = windRibbonAlpha > 0.02;
      if (!wr.mesh.visible) continue;
      wr.phase = (wr.phase + dt * wr.speed * (0.75 + this.windStrength * 1.4)) % 1;
      wr.mat.uniforms.uPhase.value = wr.phase;
      wr.mat.uniforms.uOpacity.value = windRibbonAlpha;
      const sway = Math.sin(elapsed * 0.45 + i * 1.9) * 1.6;
      wr.mesh.position.set(playerPos.x + wr.ox, Math.max(SEA + 1.5, playerPos.y + wr.oy + Math.sin(elapsed * 0.6 + i) * 0.6), playerPos.z + wr.oz + sway);
      wr.mesh.rotation.set(0, wr.yaw, 0);
    }

    // 9. Animate sandstorm wisps / glowing volcanic embers
    if (this.hazardMesh.visible) {
      const isVolcanic = effAsh >= effSand;
      this.hazardMat.uniforms.uMode.value = isVolcanic ? 1 : 0;
      this.hazardMat.uniforms.uTime.value = elapsed;
      this.hazardMat.uniforms.uOpacity.value = clamp(0.35 + hazardStrength * 0.55, 0, 0.9);
      const activeH = Math.floor(this.hazardParticles.length * clamp(hazardStrength * 1.1, 0.25, 1));
      for (let i = 0; i < this.hazardParticles.length; i++) {
        if (i >= activeH) {
          this.dummy.scale.setScalar(0.0001);
          this.dummy.updateMatrix();
          this.hazardMesh.setMatrixAt(i, this.dummy.matrix);
          continue;
        }
        const f = this.hazardParticles[i];
        if (isVolcanic) {
          // Volcanic embers rise gently while ash slowly drifts down
          f.oy += (f.variant > 0.55 ? f.speed * 0.75 : -f.speed * 0.42) * dt;
          f.ox += (0.5 + this.windStrength * 0.9) * dt;
          if (f.oy > 15) f.oy -= 15;
          if (f.oy < -0.5) f.oy += 15;
        } else {
          f.oy -= f.speed * 0.35 * dt;
          f.ox += 5.4 * dt;
          if (f.oy < -0.5) f.oy += 14;
        }
        if (f.ox > 24) f.ox -= 48;
        this.dummy.position.set(
          playerPos.x + f.ox + Math.sin(elapsed * 1.3 + f.phase) * f.sway,
          Math.max(SEA + 0.15, playerPos.y - 0.5 + f.oy),
          playerPos.z + f.oz + Math.cos(elapsed * 1.1 + f.phase) * f.sway,
        );
        this.dummy.rotation.set(0, 0, 0);
        // Stretch sand wisps horizontally with wind; keep volcanic embers delicate compact sparks
        this.dummy.scale.set(
          f.scale * (isVolcanic ? 0.85 : 2.8),
          f.scale * (isVolcanic ? 0.85 : 0.72),
          1,
        );
        this.dummy.updateMatrix();
        this.hazardMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.hazardMesh.instanceMatrix.needsUpdate = true;
    }

    // 10. Dual-ring soft raindrop ripples near player
    if (this.rippleMesh.visible) {
      this.rippleTimer -= dt;
      if (this.rippleTimer <= 0) {
        this.rippleTimer = lerp(0.15, 0.05, this.rainAmount);
        for (let i = 0; i < this.ripples.length; i++) {
          const rp = this.ripples[i];
          if (!rp.active) {
            const ang = this.rng() * Math.PI * 2;
            const dist = 1.2 + this.rng() * 12;
            const rx = playerPos.x + Math.cos(ang) * dist;
            const rz = playerPos.z + Math.sin(ang) * dist;
            const gy = Math.max(SEA + 0.04, surfaceHeight(rx, rz) + 0.04);
            rp.x = rx;
            rp.y = gy;
            rp.z = rz;
            rp.age = 0;
            rp.life = 0.48 + this.rng() * 0.26;
            rp.active = true;
            break;
          }
        }
      }
      for (let i = 0; i < this.ripples.length; i++) {
        const rp = this.ripples[i];
        if (!rp.active) {
          this.rippleLifeAttr.setX(i, 0);
          this.dummy.scale.setScalar(0.0001);
          this.dummy.updateMatrix();
          this.rippleMesh.setMatrixAt(i, this.dummy.matrix);
          continue;
        }
        rp.age += dt;
        const p = rp.age / rp.life;
        if (p >= 1) {
          rp.active = false;
          this.rippleLifeAttr.setX(i, 0);
          this.dummy.scale.setScalar(0.0001);
        } else {
          this.rippleLifeAttr.setX(i, p);
          this.dummy.position.set(rp.x, rp.y, rp.z);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.setScalar(0.85);
        }
        this.dummy.updateMatrix();
        this.rippleMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.rippleLifeAttr.needsUpdate = true;
      this.rippleMesh.instanceMatrix.needsUpdate = true;
    }

    // 11. Storm forked 3D lightning bolt + brief sky flash
    if (this.stormAmount > 0.55 && !underwater) {
      this.stormElapsed += dt;
      if (this.stormElapsed > 6) {
        this.boltCooldown -= dt;
        if (this.boltCooldown <= 0) {
          this.boltCooldown = 9 + this.rng() * 11;
          this.boltTimer = 0.34;
          this.lightningFlash = 1.0;
          const ang = this.rng() * Math.PI * 2;
          const dist = 34 + this.rng() * 44;
          const bx = playerPos.x + Math.cos(ang) * dist;
          const bz = playerPos.z + Math.sin(ang) * dist;
          const by = Math.max(SEA, surfaceHeight(bx, bz));
          this.boltMesh.position.set(bx, by, bz);
          this.boltMesh.rotation.y = Math.atan2(camPos.x - bx, camPos.z - bz);
          this.boltMesh.visible = true;
        }
      }
    } else {
      this.stormElapsed = 0;
    }

    if (this.boltTimer > 0) {
      this.boltTimer = Math.max(0, this.boltTimer - dt);
      this.boltMat.uniforms.uOpacity.value = smoothstep(0, 0.28, this.boltTimer);
      if (this.boltTimer <= 0) this.boltMesh.visible = false;
    }
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - dt * 9.5);
    }

    const activeKind = this.blend > 0.5 ? this.target : this.current;
    let label = WEATHER_LABELS[activeKind];
    if (this.microClimate === 'sandstorm') label = '沙尘风';
    else if (this.microClimate === 'ash') label = '火山灰';
    else if (this.microClimate === 'snow' && activeKind !== 'snow') label = '高山雪';
    else if (this.microClimate === 'petals' && activeKind === 'clear') label = '落英微风';

    return {
      mode: this.mode,
      kind: activeKind,
      label,
      microClimate: this.microClimate,
      intensity: Math.max(this.rainAmount, this.snowAmount, this.stormAmount, this.mistAmount),
      wetness: this.wetness,
      snowCover: this.snowCover,
      rainAmount: this.rainAmount,
      snowAmount: this.snowAmount,
      stormAmount: this.stormAmount,
      mistAmount: this.mistAmount,
      windStrength: this.windStrength,
      lightningFlash: this.lightningFlash,
    };
  }

  /** Updates the directional sunlight vector used to softly backlight 3D petals. */
  setSunDir(dir: THREE.Vector3): void {
    this.petalMat.uniforms.uSunDir.value.copy(dir).normalize();
  }

  private weightsOf(k: WeatherKind): { rain: number; snow: number; storm: number; mist: number } {
    switch (k) {
      case 'rain': return { rain: 0.82, snow: 0, storm: 0, mist: 0.28 };
      case 'snow': return { rain: 0, snow: 0.9, storm: 0, mist: 0.22 };
      case 'storm': return { rain: 1.0, snow: 0, storm: 1.0, mist: 0.45 };
      case 'mist': return { rain: 0, snow: 0, storm: 0, mist: 0.92 };
      default: return { rain: 0, snow: 0, storm: 0, mist: 0 };
    }
  }

  dispose(): void {
    this.rainMesh.geometry.dispose();
    this.rainMat.dispose();
    this.snowMesh.geometry.dispose();
    this.snowMat.dispose();
    this.petalMesh.geometry.dispose();
    this.petalMat.dispose();
    this.motePoints.geometry.dispose();
    this.moteMat.dispose();
    if (this.windRibbons.length) {
      this.windRibbons[0].mesh.geometry.dispose();
      for (const wr of this.windRibbons) wr.mat.dispose();
    }
    this.hazardMesh.geometry.dispose();
    this.hazardMat.dispose();
    this.rippleMesh.geometry.dispose();
    this.rippleMat.dispose();
    this.boltMesh.geometry.dispose();
    this.boltMat.dispose();
  }
}
