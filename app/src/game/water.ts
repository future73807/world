import * as THREE from 'three';
import { IslandField, SEA } from './world';
import { PAL, SUN_DIR } from './palette';

/**
 * Physically inspired stylized-realistic ocean & special-lake water surface.
 *
 * Features:
 * - 4 crossing Gerstner-style rolling swell trains + dual-scale fBm wind ripples
 * - Beer-Lambert optical depth absorption: crystal-clear aquamarine shallows ->
 *   luminous cerulean mid-water -> rich royal sapphire deep ocean
 * - Sunlit wave-crest Subsurface Scattering (SSS) glow + Schlick Fresnel sky gradient reflection
 * - Dancing diamond sun-glitter path + lacy cellular shoreline surf foam + deep-sea whitecaps
 * - Per-lake Special Water Zones (up to 8): e.g. flowing 7-color iridescent Rainbow Lakes
 *   (彩虹湖泊), emerald mineral springs, rose lagoons, and bioluminescent celestial pools
 * - Expanded 960 BU bathymetry texture so distant newly created islands get full shoreline foam
 */

const DEPTH_GRID = 512;
const DEPTH_SPAN = 960;
const DEPTH_MAX = 14;
const SHEET_SPAN = 460;
const SHEET_SEGS = 160;
const MAX_LAKES = 8;

const STYLE_CODE: Record<string, number> = {
  normal: 0,
  rainbow: 1,
  emerald: 2,
  rose: 3,
  celestial: 4,
  amber: 5,
  crystal: 6,
};

export class Water {
  readonly group = new THREE.Group();
  private mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private depthData = new Uint8Array(DEPTH_GRID * DEPTH_GRID);
  private depthTex: THREE.DataTexture;
  private field: IslandField;
  private time = 0;

  constructor(field: IslandField) {
    this.field = field;
    this.group.name = 'Water';

    this.depthTex = new THREE.DataTexture(this.depthData, DEPTH_GRID, DEPTH_GRID, THREE.RedFormat);
    this.depthTex.magFilter = THREE.LinearFilter;
    this.depthTex.minFilter = THREE.LinearFilter;
    this.depthTex.wrapS = THREE.ClampToEdgeWrapping;
    this.depthTex.wrapT = THREE.ClampToEdgeWrapping;
    this.depthTex.needsUpdate = true;

    const lakeVecs = Array.from({ length: MAX_LAKES }, () => new THREE.Vector4(0, 0, 0, 0));
    const lakeCols = Array.from({ length: MAX_LAKES }, () => new THREE.Color(0x38e4ff));

    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uDepthMap: { value: this.depthTex },
        uDepthSpan: { value: DEPTH_SPAN },
        uDepthMax: { value: DEPTH_MAX },
        uSunDir: { value: new THREE.Vector3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z).normalize() },
        uSunColor: { value: new THREE.Color(0xfff6dc) },
        uDeep: { value: new THREE.Color(PAL.waterDeep) },
        uMid: { value: new THREE.Color(PAL.waterMid) },
        uShallow: { value: new THREE.Color(PAL.waterShallow) },
        uFoam: { value: new THREE.Color(PAL.waterFoam) },
        uSkyTop: { value: new THREE.Color(PAL.skyTop) },
        uSkyHorizon: { value: new THREE.Color(PAL.skyHorizon) },
        uFogColor: { value: new THREE.Color(0xd6f0fc) },
        uFogNear: { value: 24 },
        uFogFar: { value: 90 },
        uEye: { value: new THREE.Vector3() },
        uNight: { value: 0 },
        uWaveScale: { value: 1 },
        uLakeCount: { value: 0 },
        uLakes: { value: lakeVecs },
        uLakeCols: { value: lakeCols },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uWaveScale;
        varying vec3 vWorld;
        varying float vWave;

        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vec2 p = wp.xz;
          // 4 crossing Gerstner-like ocean swells with naturally sharpened crests
          float ph1 = p.x * 0.21 + p.y * 0.13 - uTime * 1.42;
          float ph2 = p.x * -0.15 + p.y * 0.27 - uTime * 1.12;
          float ph3 = p.x * 0.39 - p.y * 0.34 + uTime * 1.95;
          float ph4 = p.x * -0.52 - p.y * 0.22 - uTime * 2.35;
          float w1 = sin(ph1) * 0.068 + 0.014 * sin(ph1 * 2.0);
          float w2 = sin(ph2) * 0.052 + 0.010 * sin(ph2 * 2.0);
          float w3 = cos(ph3) * 0.024;
          float w4 = sin(ph4) * 0.014;
          float h = (w1 + w2 + w3 + w4) * uWaveScale;
          wp.y += h;
          vWorld = wp.xyz;
          vWave = h;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        #define MAX_LAKES 8

        uniform float uTime;
        uniform sampler2D uDepthMap;
        uniform float uDepthSpan;
        uniform float uDepthMax;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uDeep;
        uniform vec3 uMid;
        uniform vec3 uShallow;
        uniform vec3 uFoam;
        uniform vec3 uSkyTop;
        uniform vec3 uSkyHorizon;
        uniform vec3 uFogColor;
        uniform float uFogNear;
        uniform float uFogFar;
        uniform vec3 uEye;
        uniform float uNight;
        uniform int uLakeCount;
        uniform vec4 uLakes[MAX_LAKES];
        uniform vec3 uLakeCols[MAX_LAKES];

        varying vec3 vWorld;
        varying float vWave;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float fbm(vec2 p) {
          float s = 0.0;
          float a = 0.5;
          mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 3; i++) {
            s += a * vnoise(p);
            p = m * p * 2.05;
            a *= 0.5;
          }
          return s;
        }

        // Dual-scale ocean ripple surface for realistic analytical normals & dancing glints
        float rippleH(vec2 p) {
          vec2 flowA = p * 0.36 + vec2(uTime * 0.42, uTime * 0.21);
          vec2 flowB = p * 0.64 + vec2(-uTime * 0.31, uTime * 0.39);
          vec2 fineC = p * 1.55 + vec2(uTime * 0.72, -uTime * 0.54);
          float r1 = fbm(flowA);
          float r2 = fbm(flowB + r1 * 0.52);
          float r3 = vnoise(fineC + r2 * 0.4) * 0.24;
          float cap = sin(p.x * 2.2 + p.y * 1.4 - uTime * 3.1) * 0.055 + cos(p.x * -1.6 + p.y * 2.4 - uTime * 2.5) * 0.055;
          return r1 * 0.48 + r2 * 0.38 + r3 + cap;
        }

        // Crisp Voronoi-like refracted shallow-water caustics
        float caustic(vec2 p) {
          vec2 p1 = p * 0.56 + vec2(uTime * 0.34, -uTime * 0.22);
          vec2 p2 = p * 0.74 + vec2(-uTime * 0.26, uTime * 0.31);
          float c1 = abs(sin(p1.x + sin(p1.y * 1.4 + uTime * 0.68)) + cos(p1.y + cos(p1.x * 1.3 - uTime * 0.58)));
          float c2 = abs(sin(p2.x - cos(p2.y * 1.5 - uTime * 0.75)) + cos(p2.y + sin(p2.x * 1.2 + uTime * 0.48)));
          float v = 1.0 - min(c1, c2) * 0.48;
          return pow(clamp(v, 0.0, 1.0), 4.2);
        }

        // Vivid, harmonious 7-band rainbow spectral palette for Rainbow Lakes
        vec3 rainbowSpectrum(float t) {
          vec3 c = 0.54 + 0.46 * cos(6.28318 * (t + vec3(0.00, 0.33, 0.67)));
          // Lift brightness slightly so it reads as luminous crystalline mineral water, never muddy
          return mix(c, pow(clamp(c, 0.0, 1.0), vec3(0.85)) * 1.06, 0.65);
        }

        void main() {
          vec2 uv = vWorld.xz / uDepthSpan + 0.5;
          float raw = (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0)
            ? texture2D(uDepthMap, uv).r
            : 1.0;
          float depth = raw * uDepthMax;

          if (depth < 0.02) discard;

          vec2 eps = vec2(0.16, 0.0);
          float h0 = rippleH(vWorld.xz);
          float hx = rippleH(vWorld.xz + eps.xy);
          float hz = rippleH(vWorld.xz + eps.yx);
          vec3 N = normalize(vec3((h0 - hx) * 1.85, 1.0, (h0 - hz) * 1.85));

          vec3 V = normalize(uEye - vWorld);
          bool under = uEye.y < 0.0;
          if (under) N = -N;

          float ndotv = clamp(dot(N, V), 0.0, 1.0);
          // Physical Schlick Fresnel (F0 = 0.02 for water)
          float fresnel = 0.02 + 0.98 * pow(1.0 - ndotv, 4.4);

          // Beer-Lambert optical water depth: red absorbs rapidly -> luminous tropical aquamarine shallows
          // -> vivid Mediterranean cerulean mid-water -> deep, rich royal-sapphire open ocean
          vec3 absorb = exp(-depth * vec3(0.86, 0.24, 0.072));
          float shallowK = smoothstep(0.04, 1.85, depth);
          float deepK = smoothstep(1.35, 5.6, depth);
          vec3 bodyCol = mix(uShallow, uMid, shallowK);
          bodyCol = mix(bodyCol, uDeep, deepK);
          // 3D rolling swell trough/crest depth shading so waves look sculptural and alive
          float swellShade = smoothstep(-0.08, 0.10, vWave + (h0 - 0.5) * 0.14);
          bodyCol *= mix(0.76, 1.12, swellShade);
          // Enhance jewel-like sapphire saturation in mid-to-deep ocean via optical transmission
          vec3 col = mix(bodyCol, uDeep * 0.68 + uMid * 0.48 * absorb, 0.36 * deepK);

          // Special Lake Water Zones (e.g. Rainbow Lake / Emerald Spring / Rose Lagoon)
          float specialBoost = 0.0;
          for (int i = 0; i < MAX_LAKES; i++) {
            if (i >= uLakeCount) break;
            vec4 lk = uLakes[i];
            if (lk.z <= 0.1) continue;
            vec2 rel = vWorld.xz - lk.xy;
            float distL = length(rel);
            float nWarp = (h0 - 0.5) * lk.z * 0.15;
            float mask = 1.0 - smoothstep(lk.z * 0.72, lk.z * 1.08, distL + nWarp);
            if (mask > 0.005) {
              if (lk.w < 1.5) {
                // Prismatic flowing 7-color Rainbow Lake (concentric mineral terraces + gentle angular shimmer)
                float ang = atan(rel.y, rel.x);
                float swirl = sin(ang * 2.0 + distL * 0.22 - uTime * 0.45) * 0.09;
                float phase = (distL / max(lk.z, 1.0)) * 1.65 + swirl + (h0 - 0.5) * 0.22 - uTime * 0.065;
                vec3 prism = rainbowSpectrum(phase);
                vec3 rainbowWater = mix(prism, vec3(0.96, 0.99, 1.0), 0.10 + 0.14 * (1.0 - smoothstep(0.1, 1.8, depth)));
                col = mix(col, rainbowWater, mask * 0.92);
                specialBoost = max(specialBoost, mask);
              } else {
                // Custom jewel-tinted mineral lake (emerald, rose, celestial, amber, crystal)
                vec3 tintCol = uLakeCols[i];
                vec3 jewel = mix(tintCol * 1.18, tintCol * 0.62, smoothstep(0.4, 3.6, depth));
                col = mix(col, jewel, mask * 0.86);
                specialBoost = max(specialBoost, mask * 0.65);
              }
            }
          }

          vec3 L = normalize(uSunDir);

          // Sunlit Subsurface Scattering (SSS) through raised wave crests
          float sssView = pow(clamp(dot(V, normalize(-L + N * 0.42)), 0.0, 1.0), 3.0);
          float crestHeight = smoothstep(-0.01, 0.11, vWave + (h0 - 0.5) * 0.10);
          vec3 sssTint = mix(vec3(0.06, 0.82, 0.98), uShallow, 0.52);
          col += sssTint * (sssView * 0.52 + crestHeight * 0.22) * (1.0 - uNight * 0.78) * (1.0 - specialBoost * 0.45);

          // Flowing sunlit current ribbons across deep ocean
          float currentRibbon = smoothstep(0.55, 0.82, h0);
          col += vec3(0.03, 0.12, 0.22) * currentRibbon * 0.42 * (1.0 - uNight * 0.55);

          // Shimmering shallow-water caustics (extra radiant inside special rainbow/mineral lakes)
          float caust = caustic(vWorld.xz) * (1.0 - smoothstep(0.4, 5.2, depth) * (1.0 - specialBoost * 0.55)) * (1.0 - uNight * 0.70);
          col += uSunColor * caust * (0.34 + specialBoost * 0.28);

          // Rich azure sky-gradient Fresnel reflection (preserves deep royal-sapphire ocean without white horizon washout)
          vec3 R = reflect(-V, N);
          vec3 azureHoriz = mix(uSkyHorizon, uMid * 1.12, 0.46 * (1.0 - uNight * 0.5));
          vec3 skyRefl = mix(azureHoriz, uSkyTop, pow(clamp(R.y, 0.0, 1.0), 0.44));
          col = mix(col, skyRefl, clamp(fresnel * (under ? 0.46 : 0.36), 0.0, 0.42));

          // Sun / Moon specular path: silk broad sheen + crisp dancing diamond sparkles
          vec3 H = normalize(L + V);
          float specBroad = pow(max(dot(N, H), 0.0), 42.0);
          float specSpark = pow(max(dot(N, H), 0.0), 360.0);
          col += uSunColor * (specBroad * 0.32 + specSpark * 2.15) * (under ? 0.35 : 1.0);

          // Lacy organic shoreline surf foam (broken up by cellular fBm so it reads like real bubbling foam)
          float foamTex = fbm(vWorld.xz * 1.35 + vec2(uTime * 0.28, -uTime * 0.19));
          float shoreWave = sin(depth * 8.5 - uTime * 2.9 + h0 * 5.2);
          float shoreBand = (1.0 - smoothstep(0.04, 1.18, depth)) * smoothstep(0.20, 0.78, shoreWave * 0.5 + 0.5 + foamTex * 0.42 - depth * 0.26);
          float edgeFoam = (1.0 - smoothstep(0.02, 0.28, depth)) * smoothstep(0.24, 0.62, foamTex + (0.26 - depth));
          float foamMask = clamp(max(edgeFoam * 0.94, shoreBand * 0.66), 0.0, 1.0);
          // Delicate wind-swept open-sea whitecaps on tallest wave crests
          float crest = smoothstep(0.078, 0.132, vWave + (h0 - 0.5) * 0.08) * smoothstep(2.0, 5.0, depth) * smoothstep(0.42, 0.76, foamTex) * 0.38;
          col = mix(col, uFoam, clamp(foamMask + crest, 0.0, 0.94));

          // Underwater view: luminous cerulean Snell's window overhead
          if (under) {
            float snell = smoothstep(0.30, 0.88, ndotv);
            vec3 ceilingBase = mix(uFogColor, uDeep * 0.95, 0.35);
            vec3 windowCol = mix(uMid * 1.18, uSkyHorizon * 0.85 + uSunColor * 0.32, 0.58);
            col = mix(ceilingBase, windowCol, snell * 0.80);
          }

          // Clear turquoise shore edge -> rich deep sapphire ocean body
          float alpha = mix(0.48, 0.96, smoothstep(0.05, 3.6, depth));
          alpha = max(alpha, specialBoost * 0.88);
          alpha = max(alpha, foamMask * 0.94);
          alpha = max(alpha, fresnel * 0.48);
          alpha *= smoothstep(0.02, 0.12, depth);
          if (under) alpha = mix(0.86, 0.44, ndotv);

          // Distant azure ocean horizon fog (keeps ocean vivid blue all the way toward the horizon)
          float dist = length(uEye - vWorld);
          float wFogNear = under ? uFogNear : max(uFogNear * 1.45, 58.0);
          float wFogFar = under ? uFogFar : max(uFogFar * 1.85, 210.0);
          float fogK = smoothstep(wFogNear, wFogFar, dist);
          vec3 oceanHorizonFog = under ? uFogColor : mix(uFogColor, mix(uDeep, uSkyTop, 0.50), 0.46 * (1.0 - uNight * 0.65));
          col = mix(col, oceanHorizonFog, fogK * (under ? 1.0 : 0.82));
          alpha *= (1.0 - fogK * 0.08);

          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.98));
        }
      `,
    });

    const geo = new THREE.PlaneGeometry(SHEET_SPAN, SHEET_SPAN, SHEET_SEGS, SHEET_SEGS);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.position.y = SEA;
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
  }

  setField(field: IslandField) {
    this.field = field;
    this.syncLakes();
  }

  setReach(fogFar: number) {
    this.mat.uniforms.uFogFar.value = Math.max(48, fogFar);
  }

  /** Pushes all special-water lake zones (Rainbow Lakes, mineral springs) to shader uniforms. */
  syncLakes() {
    const zones = this.field.specialWaterZones();
    const vecs = this.mat.uniforms.uLakes.value as THREE.Vector4[];
    const cols = this.mat.uniforms.uLakeCols.value as THREE.Color[];
    const count = Math.min(MAX_LAKES, zones.length);
    for (let i = 0; i < MAX_LAKES; i++) {
      if (i < count) {
        const z = zones[i];
        vecs[i].set(z.x, z.z, z.r, STYLE_CODE[z.style] ?? 1);
        cols[i].set(z.color);
      } else {
        vecs[i].set(0, 0, 0, 0);
      }
    }
    this.mat.uniforms.uLakeCount.value = count;
  }

  /** Updates water colors, sky reflection gradient, and sun/moon specular from the Day-Night Cycle. */
  setAtmosphere(opts: {
    sunDir: [number, number, number];
    sunColor: number;
    skyTop: number;
    skyHorizon: number;
    deep: number;
    mid: number;
    shallow: number;
    nightFactor: number;
  }) {
    this.mat.uniforms.uSunDir.value.set(opts.sunDir[0], Math.max(0.18, opts.sunDir[1]), opts.sunDir[2]).normalize();
    this.mat.uniforms.uSunColor.value.setHex(opts.sunColor);
    this.mat.uniforms.uSkyTop.value.setHex(opts.skyTop);
    this.mat.uniforms.uSkyHorizon.value.setHex(opts.skyHorizon);
    this.mat.uniforms.uDeep.value.setHex(opts.deep);
    this.mat.uniforms.uMid.value.setHex(opts.mid);
    this.mat.uniforms.uShallow.value.setHex(opts.shallow);
    this.mat.uniforms.uNight.value = opts.nightFactor;
  }

  /** Modulate ocean swell amplitude during rain/storms/snow without rebuilding geometry. */
  setWeather(stormAmount: number, rainAmount: number, snowAmount: number) {
    const scale = Math.max(0.28, 1.0 + rainAmount * 0.32 + stormAmount * 0.95 - snowAmount * 0.55);
    this.mat.uniforms.uWaveScale.value = scale;
  }

  refreshAll() {
    this.syncLakes();
    this.refresh(-DEPTH_SPAN / 2, -DEPTH_SPAN / 2, DEPTH_SPAN / 2, DEPTH_SPAN / 2);
  }

  refresh(minX: number, minZ: number, maxX: number, maxZ: number) {
    this.syncLakes();
    const toCell = (v: number) => Math.max(0, Math.min(DEPTH_GRID - 1, Math.floor((v / DEPTH_SPAN + 0.5) * DEPTH_GRID)));
    const x0 = toCell(minX);
    const x1 = toCell(maxX);
    const z0 = toCell(minZ);
    const z1 = toCell(maxZ);
    for (let j = z0; j <= z1; j++) {
      const wz = ((j + 0.5) / DEPTH_GRID - 0.5) * DEPTH_SPAN;
      const row = j * DEPTH_GRID;
      for (let i = x0; i <= x1; i++) {
        const wx = ((i + 0.5) / DEPTH_GRID - 0.5) * DEPTH_SPAN;
        const h = this.field.height(wx, wz);
        const depth = Math.max(0, Math.min(DEPTH_MAX, SEA - h));
        this.depthData[row + i] = Math.round((depth / DEPTH_MAX) * 255);
      }
    }
    this.depthTex.needsUpdate = true;
  }

  update(dt: number, px: number, pz: number, camera: THREE.Camera, fog: THREE.Fog) {
    this.time += dt;
    const step = SHEET_SPAN / SHEET_SEGS;
    this.mesh.position.x = Math.round(px / step) * step;
    this.mesh.position.z = Math.round(pz / step) * step;
    this.mat.uniforms.uTime.value = this.time;
    this.mat.uniforms.uEye.value.copy(camera.position);
    this.mat.uniforms.uFogColor.value.copy(fog.color);
    this.mat.uniforms.uFogNear.value = fog.near;
    this.mat.uniforms.uFogFar.value = fog.far;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.depthTex.dispose();
  }
}
