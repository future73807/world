import * as THREE from 'three';
import { IslandField, CHUNK, SUBDIV, SEA, tileBounds, TileState } from './world';
import { PAL } from './palette';
import type { BiomeWeights } from './biomes';
import { Perlin2, smoothstep, lerp, hash01, clamp01, mulberry32 } from '../lib/noise';

const tmpColor = new Float32Array(3);

export const WORLD_SPAN = 380; // world-space span the boot minimap canvas covers

/** Deterministic XY jitter keyed by integer grid coords so chunk seams still match. */
function jitter(ix: number, iz: number): [number, number] {
  return [(hash01(ix, iz) - 0.5) * 0.08, (hash01(iz + 41.7, ix - 13.3) - 0.5) * 0.08];
}

/**
 * One chunk mesh: indexed shared-vertex grid, analytic normals, biome vertex colours.
 * Heights are sampled once on a grid with a one-cell margin so every normal comes from
 * neighbouring samples — a fifth of the height() calls of the per-vertex version.
 */
export function buildChunkMesh(field: IslandField, cx: number, cz: number): THREE.BufferGeometry {
  const step = CHUNK / SUBDIV;
  const row = SUBDIV + 1;
  const ox = cx * CHUNK;
  const oz = cz * CHUNK;
  const n = SUBDIV + 3;
  const hs = new Float32Array(n * n);
  for (let j = -1; j <= SUBDIV + 1; j++) {
    for (let i = -1; i <= SUBDIV + 1; i++) {
      const [jx, jz] = jitter(cx * SUBDIV + i, cz * SUBDIV + j);
      hs[(j + 1) * n + (i + 1)] = field.height(ox + i * step + jx, oz + j * step + jz);
    }
  }

  const positions: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  for (let j = 0; j <= SUBDIV; j++) {
    for (let i = 0; i <= SUBDIV; i++) {
      const [jx, jz] = jitter(cx * SUBDIV + i, cz * SUBDIV + j);
      const x = ox + i * step + jx;
      const z = oz + j * step + jz;
      const h = hs[(j + 1) * n + (i + 1)];
      const hx = hs[(j + 1) * n + (i + 2)] - hs[(j + 1) * n + i];
      const hz = hs[(j + 2) * n + (i + 1)] - hs[j * n + (i + 1)];
      const nx = -hx;
      const nz = -hz;
      const ny = 2 * step;
      const len = Math.hypot(nx, ny, nz) || 1;
      positions.push(x, h, z);
      normals.push(nx / len, ny / len, nz / len);
      field.groundColor(x, z, h, ny / len, tmpColor);
      // a whisper of per-sample tone so large facets never read as one flat fill
      const k = 1 + (hash01(cx * SUBDIV + i + 7.3, cz * SUBDIV + j - 2.1) - 0.5) * 0.06;
      colors.push(tmpColor[0] * k, tmpColor[1] * k, tmpColor[2] * k);
    }
  }

  const caves = field.getCaves();
  for (let j = 0; j < SUBDIV; j++) {
    for (let i = 0; i < SUBDIV; i++) {
      const a = j * row + i;
      const b = a + 1;
      const d = a + row;
      const c = d + 1;
      const pushTri = (i0: number, i1: number, i2: number) => {
        if (caves) {
          const mx = (positions[i0 * 3] + positions[i1 * 3] + positions[i2 * 3]) / 3;
          const mz = (positions[i0 * 3 + 2] + positions[i1 * 3 + 2] + positions[i2 * 3 + 2]) / 3;
          if (caves.shouldCutTriangle(mx, mz)) return;
        }
        indices.push(i0, i1, i2);
      };
      if ((cx + cz + i + j) % 2 === 0) {
        pushTri(a, c, b);
        pushTri(a, d, c);
      } else {
        pushTri(a, d, b);
        pushTri(b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * True only when a chunk is far beyond any coastal diving zone.
 * Coastal reefs and ocean shelves down to -12.5 BU always build real seabed geometry
 * so diving anywhere around the island reveals a continuous underwater world.
 */
export function isDeepSea(field: IslandField, cx: number, cz: number): boolean {
  const ox = cx * CHUNK;
  const oz = cz * CHUNK;
  for (let j = 0; j <= 3; j++) {
    for (let i = 0; i <= 3; i++) {
      if (field.height(ox + (i / 3) * CHUNK, oz + (j / 3) * CHUNK) > -12.5) return false;
    }
  }
  return true;
}

/** Chunk range covering every generated tile plus `margin` chunks. */
export function chunkRange(tiles: TileState[], margin = 1): { x0: number; x1: number; z0: number; z1: number } {
  const b = tileBounds(tiles, margin * CHUNK);
  return { x0: Math.floor(b.minX / CHUNK), x1: Math.floor(b.maxX / CHUNK), z0: Math.floor(b.minZ / CHUNK), z1: Math.floor(b.maxZ / CHUNK) };
}

/** Shared underwater caustics & dynamic weather uniforms updated once per frame for all terrain meshes. */
const terrainCausticsUniforms = {
  uTime: { value: 0 },
  uSunStrength: { value: 1 },
  uCamY: { value: 6 },
  uWetness: { value: 0 },
  uSnowCover: { value: 0 },
};

export function setTerrainWeather(wetness: number, snowCover: number) {
  terrainCausticsUniforms.uWetness.value = wetness;
  terrainCausticsUniforms.uSnowCover.value = snowCover;
}

export function patchTerrainUnderwaterShader(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCaustTime = terrainCausticsUniforms.uTime;
    shader.uniforms.uCaustSun = terrainCausticsUniforms.uSunStrength;
    shader.uniforms.uCaustCamY = terrainCausticsUniforms.uCamY;
    shader.uniforms.uWeatherWet = terrainCausticsUniforms.uWetness;
    shader.uniforms.uWeatherSnow = terrainCausticsUniforms.uSnowCover;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vTerrainWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
vTerrainWorldNormal = normalize( mat3( modelMatrix ) * normal );`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uCaustTime;
uniform float uCaustSun;
uniform float uCaustCamY;
uniform float uWeatherWet;
uniform float uWeatherSnow;
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;

float seabedCaustic( vec2 p, float t ) {
  vec2 p1 = p * 0.42 + vec2( t * 0.34, -t * 0.21 );
  vec2 p2 = p * 0.56 + vec2( -t * 0.26, t * 0.31 );
  float c1 = abs( sin( p1.x + sin( p1.y * 1.35 + t * 0.65 ) ) + cos( p1.y + cos( p1.x * 1.25 - t * 0.55 ) ) );
  float c2 = abs( sin( p2.x - cos( p2.y * 1.45 - t * 0.72 ) ) + cos( p2.y + sin( p2.x * 1.18 + t * 0.48 ) ) );
  float v = 1.0 - min( c1, c2 ) * 0.48;
  return pow( clamp( v, 0.0, 1.0 ), 3.4 );
}`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
if ( vTerrainWorldPos.y >= 0.08 ) {
  // Dynamic rain wetness: softly darkens damp soil/stone & adds subtle wet sheen
  if ( uWeatherWet > 0.01 ) {
    float wet = uWeatherWet * smoothstep( 0.08, 0.65, vTerrainWorldPos.y );
    reflectedLight.directDiffuse *= mix( 1.0, 0.85, wet );
    reflectedLight.indirectDiffuse *= mix( 1.0, 0.88, wet );
    reflectedLight.directSpecular += vec3( 0.06, 0.08, 0.10 ) * wet * max( 0.0, vTerrainWorldNormal.y );
  }
  // Dynamic GPU snow accumulation on upward-facing facets (zero geometry rebuild)
  if ( uWeatherSnow > 0.01 ) {
    float sNoise = sin( vTerrainWorldPos.x * 0.27 ) * cos( vTerrainWorldPos.z * 0.23 ) * 0.14;
    float upMask = smoothstep( 0.54, 0.86, vTerrainWorldNormal.y + sNoise );
    float landMask = smoothstep( 0.25, 1.15, vTerrainWorldPos.y );
    float snowK = clamp( upMask * landMask * uWeatherSnow, 0.0, 0.94 );
    // Silky smooth undulating snow tint + ultra-fine sub-decimeter sparkle (zero visible grid tiles!)
    float snowDrift = sin( vTerrainWorldPos.x * 0.42 + cos( vTerrainWorldPos.z * 0.37 ) ) * 0.03;
    vec3 snowDirect = ( vec3( 0.90, 0.94, 0.99 ) + snowDrift ) * ( 0.36 + 0.64 * uCaustSun );
    vec3 snowIndirect = vec3( 0.36, 0.44, 0.54 ) * ( 0.42 + 0.58 * uCaustSun );
    reflectedLight.directDiffuse = mix( reflectedLight.directDiffuse, snowDirect, snowK );
    reflectedLight.indirectDiffuse = mix( reflectedLight.indirectDiffuse, snowIndirect, snowK * 0.88 );
    vec2 microCell = floor( vTerrainWorldPos.xz * 26.0 );
    float microHash = fract( sin( dot( microCell, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
    float glint = smoothstep( 0.985, 0.999, microHash );
    reflectedLight.directSpecular += vec3( 0.30, 0.36, 0.44 ) * glint * snowK * uCaustSun;
  }
}
if ( vTerrainWorldPos.y < 0.08 ) {
  float depth = max( 0.0, -vTerrainWorldPos.y );
  float subMask = smoothstep( 0.08, -0.18, vTerrainWorldPos.y );
  // Natural marine absorption: warm sunlit golden-teal sand in shallows -> luminous deep ocean floor
  vec3 reefTint = mix( vec3( 0.42, 0.78, 0.78 ), vec3( 0.07, 0.28, 0.44 ), clamp( depth / 8.5, 0.0, 1.0 ) );
  reflectedLight.directDiffuse = mix( reflectedLight.directDiffuse, reflectedLight.directDiffuse * reefTint * 1.04, subMask * 0.80 );
  reflectedLight.indirectDiffuse = mix( reflectedLight.indirectDiffuse, reflectedLight.indirectDiffuse * reefTint * 1.08 + vec3( 0.015, 0.06, 0.095 ), subMask * 0.76 );

  // Dancing sunlit underwater caustics projected across the seabed
  float cFade = exp( -depth * 0.14 ) * subMask * ( 0.24 + 0.76 * uCaustSun );
  float cWeb = seabedCaustic( vTerrainWorldPos.xz, uCaustTime );
  float boost = uCaustCamY < 0.0 ? 0.38 : 0.24;
  reflectedLight.directDiffuse += vec3( 0.44, 0.88, 0.94 ) * cWeb * cFade * boost;
}`,
      );
  };
  mat.customProgramCacheKey = () => 'mist-terrain-caustics-weather-v2';
}

/** Chunked terrain: chunks are built on demand so new regions can extend the world. */
export class TerrainChunks {
  readonly group = new THREE.Group();
  private chunks = new Map<number, THREE.Mesh>();
  /** chunks whose geometry came from the Blender terrain export (not built in the browser) */
  private imported = new Set<number>();
  private mat: THREE.MeshStandardMaterial;
  private abyssSkirt: THREE.Mesh;
  triangleCount = 0;
  /** meshes touched by the last buildRange, so callers can fog-reveal them */
  readonly lastBuilt: THREE.Mesh[] = [];

  private field: IslandField;

  constructor(field: IslandField) {
    this.field = field;
    this.mat = terrainMaterial();
    this.group.name = 'Terrain_Chunks';

    // Wide deep ocean floor plane beneath all chunks so diving underwater NEVER shows bright sky void
    const skirtGeo = new THREE.PlaneGeometry(760, 760);
    skirtGeo.rotateX(-Math.PI / 2);
    const skirtMat = new THREE.MeshStandardMaterial({
      color: 0x264c58,
      roughness: 0.96,
      metalness: 0,
    });
    patchTerrainUnderwaterShader(skirtMat);
    this.abyssSkirt = new THREE.Mesh(skirtGeo, skirtMat);
    this.abyssSkirt.position.y = -11.4;
    this.abyssSkirt.receiveShadow = true;
    this.abyssSkirt.name = 'Seabed_Abyss_Floor';
    this.group.add(this.abyssSkirt);
  }

  /** Updates animated underwater caustics & sunlight penetration on all terrain chunks. */
  updateUnderwater(time: number, sunStrength: number, camY: number, px: number, pz: number) {
    terrainCausticsUniforms.uTime.value = time;
    terrainCausticsUniforms.uSunStrength.value = sunStrength;
    terrainCausticsUniforms.uCamY.value = camY;
    this.abyssSkirt.position.x = Math.round(px / 20) * 20;
    this.abyssSkirt.position.z = Math.round(pz / 20) * 20;
  }

  /**
   * Samples exact interpolated height on the rendered triangulated chunk mesh at (x, z),
   * eliminating the tiny height mismatch between analytic noise and triangulated terrain
   * facets that caused grass tufts to poke/clip on hillsides.
   */
  surfaceHeight(x: number, z: number): number {
    const cx = Math.floor(x / CHUNK);
    const cz = Math.floor(z / CHUNK);
    const mesh = this.chunks.get((cx + 512) * 4096 + (cz + 512));
    if (!mesh) return this.field.height(x, z);
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos || pos.count < (SUBDIV + 1) * (SUBDIV + 1)) return this.field.height(x, z);

    const step = CHUNK / SUBDIV;
    const row = SUBDIV + 1;
    const fx = (x - cx * CHUNK) / step;
    const fz = (z - cz * CHUNK) / step;
    const i = Math.max(0, Math.min(SUBDIV - 1, Math.floor(fx)));
    const j = Math.max(0, Math.min(SUBDIV - 1, Math.floor(fz)));
    const u = Math.max(0, Math.min(1, fx - i));
    const v = Math.max(0, Math.min(1, fz - j));

    const a = j * row + i;
    const b = a + 1;
    const d = a + row;
    const c = d + 1;

    const ya = pos.getY(a);
    const yb = pos.getY(b);
    const yc = pos.getY(c);
    const yd = pos.getY(d);

    // Match the exact diagonal split used in buildChunkMesh()
    if ((cx + cz + i + j) % 2 === 0) {
      // triangles: (a, c, b) where u >= v, and (a, d, c) where v > u
      return u >= v ? ya + u * (yb - ya) + v * (yc - yb) : ya + u * (yc - yd) + v * (yd - ya);
    }
    // triangles: (a, d, b) where u + v <= 1, and (b, d, c) where u + v > 1
    return u + v <= 1 ? ya + u * (yb - ya) + v * (yd - ya) : yc + (1 - u) * (yd - yc) + (1 - v) * (yb - yc);
  }

  has(cx: number, cz: number): boolean {
    return this.chunks.has((cx + 512) * 4096 + (cz + 512));
  }

  isImported(cx: number, cz: number): boolean {
    return this.imported.has((cx + 512) * 4096 + (cz + 512));
  }

  /**
   * Installs a chunk mesh that Blender exported. The browser draws it as-is; the
   * heights that go with it are registered on the field by the caller.
   */
  useImported(cx: number, cz: number, geometry: THREE.BufferGeometry) {
    const key = (cx + 512) * 4096 + (cz + 512);
    const existing = this.chunks.get(key);
    if (existing) {
      this.triangleCount -= (existing.geometry.getIndex()?.count ?? 0) / 3;
      existing.geometry.dispose();
      this.group.remove(existing);
    }
    const geo = new THREE.BufferGeometry();
    const pos = geometry.getAttribute('position');
    geo.setAttribute('position', new THREE.BufferAttribute(pos.array as Float32Array, 3));
    const col = geometry.getAttribute('color');
    if (col) geo.setAttribute('color', toRgb(col));
    geo.setIndex(geometry.index ? geometry.index : null);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.receiveShadow = true;
    mesh.name = `Chunk_${cx}_${cz}`;
    this.chunks.set(key, mesh);
    this.imported.add(key);
    this.group.add(mesh);
    this.triangleCount += (geo.getIndex()?.count ?? 0) / 3;
  }

  /**
   * Builds (or REBUILDS) one chunk in the browser. A rebuild discards a Blender-exported
   * mesh for that chunk: new terrain has raised the ground under it, so the old surface
   * is stale.
   */
  buildChunk(cx: number, cz: number, force = false): boolean {
    const key = (cx + 512) * 4096 + (cz + 512);
    const existing = this.chunks.get(key);
    if (existing) {
      if (!force) return false;
      this.triangleCount -= (existing.geometry.getIndex()?.count ?? 0) / 3;
      existing.geometry.dispose();
      this.group.remove(existing);
      this.chunks.delete(key);
    }
    this.imported.delete(key);
    const geo = buildChunkMesh(this.field, cx, cz);
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.receiveShadow = true;
    mesh.name = `Chunk_${cx}_${cz}`;
    this.chunks.set(key, mesh);
    this.group.add(mesh);
    this.triangleCount += (geo.getIndex()?.count ?? 0) / 3;
    return true;
  }

  /** Builds every not-yet-built land or shelf chunk in a range. Returns the new meshes. */
  buildRange(field: IslandField, r: { x0: number; x1: number; z0: number; z1: number }): THREE.Mesh[] {
    this.field = field;
    const out: THREE.Mesh[] = [];
    for (let j = r.z0; j <= r.z1; j++) {
      for (let i = r.x0; i <= r.x1; i++) {
        if (this.has(i, j)) continue;
        if (isDeepSea(field, i, j)) continue;
        this.buildChunk(i, j);
        out.push(this.chunks.get((i + 512) * 4096 + (j + 512))!);
      }
    }
    return out;
  }

  /** Force-rebuilds existing chunks in a range (their ground changed). */
  rebuildRange(r: { x0: number; x1: number; z0: number; z1: number }): number {
    let n = 0;
    for (let j = r.z0; j <= r.z1; j++) {
      for (let i = r.x0; i <= r.x1; i++) {
        if (this.has(i, j)) {
          this.buildChunk(i, j, true);
          n++;
        }
      }
    }
    return n;
  }

  disposeAll() {
    for (const m of this.chunks.values()) {
      m.geometry.dispose();
      this.group.remove(m);
    }
    this.chunks.clear();
    this.imported.clear();
    this.triangleCount = 0;
  }

  get count() {
    return this.chunks.size;
  }
}

/** GLB colour attribute -> float rgb (getX() denormalises normalised integers itself). */
function toRgb(src: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const col = src as THREE.BufferAttribute;
  const out = new Float32Array(col.count * 3);
  for (let i = 0; i < col.count; i++) {
    out[i * 3] = col.getX(i);
    out[i * 3 + 1] = col.getY(i);
    out[i * 3 + 2] = col.getZ(i);
  }
  return new THREE.BufferAttribute(out, 3);
}

export function terrainMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0 });
  patchTerrainUnderwaterShader(mat);
  return mat;
}

// --------------------------------------------------------------------------- coastline

export interface CoastLoop {
  /** shoreline points, closed (last === first); walking them keeps the land on the LEFT */
  pts: THREE.Vector2[];
  /** signed area in the (x, z) plane */
  area: number;
  length: number;
  /** 1 where the water side leads to open sea, 0 for lakes, ponds and enclosed straits */
  open: Uint8Array;
}

/**
 * Coastline as closed loops (marching squares on the height field at sea level).
 * Unlike ray casting from an origin this works for any land shape: bays, straits,
 * separate islets and inland lakes.
 */
export function traceCoastLoops(field: IslandField, bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, step = 1): CoastLoop[] {
  const W = Math.ceil((bounds.maxX - bounds.minX) / step) + 1;
  const H = Math.ceil((bounds.maxZ - bounds.minZ) / step) + 1;
  const hs = new Float32Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) hs[j * W + i] = field.height(bounds.minX + i * step, bounds.minZ + j * step);
  }
  const CW = W - 1;
  const CH = H - 1;
  const leftBase = CW * CH;
  const edgeCount = leftBase + W * CH;
  // next[e] = the edge a contour continues to, walking with the land on the left
  const next = new Int32Array(edgeCount).fill(-1);
  const bottom = (i: number, j: number) => j * CW + i;
  const left = (i: number, j: number) => leftBase + j * W + i;

  for (let j = 0; j < CH; j++) {
    for (let i = 0; i < CW; i++) {
      const h00 = hs[j * W + i];
      const h10 = hs[j * W + i + 1];
      const h11 = hs[(j + 1) * W + i + 1];
      const h01 = hs[(j + 1) * W + i];
      const c = (h00 > SEA ? 1 : 0) | (h10 > SEA ? 2 : 0) | (h11 > SEA ? 4 : 0) | (h01 > SEA ? 8 : 0);
      if (c === 0 || c === 15) continue;
      const b = bottom(i, j);
      const t = bottom(i, j + 1);
      const l = left(i, j);
      const r = left(i + 1, j);
      const link = (from: number, to: number) => {
        next[from] = to;
      };
      // Cases (bit = corner is land): a=P00 1, b=P10 2, c=P11 4, d=P01 8. Every link
      // walks the contour with the LAND ON ITS LEFT (x right, z up), so the right-hand
      // normal of a loop always points at the water. Cases 9 / 10 are NOT saddles:
      // 9 = left half land, 10 = the b+d saddle.
      switch (c) {
        case 1: // only a
          link(b, l);
          break;
        case 14: // all but a
          link(l, b);
          break;
        case 8: // only d
          link(l, t);
          break;
        case 7: // all but d
          link(t, l);
          break;
        case 4: // only c
          link(t, r);
          break;
        case 11: // all but c
          link(r, t);
          break;
        case 2: // only b
          link(r, b);
          break;
        case 13: // all but b
          link(b, r);
          break;
        case 3: // a + b: lower half is land
          link(r, l);
          break;
        case 12: // c + d: upper half is land
          link(l, r);
          break;
        case 6: // b + c: right half is land
          link(t, b);
          break;
        case 9: // d + a: left half is land
          link(b, t);
          break;
        case 5: // saddle a + c
          link(b, l);
          link(t, r);
          break;
        case 10: // saddle b + d
          link(r, b);
          link(l, t);
          break;
      }
    }
  }

  const crossing = (e: number, out: THREE.Vector2) => {
    if (e < leftBase) {
      const j = Math.floor(e / CW);
      const i = e - j * CW;
      const h0 = hs[j * W + i];
      const h1 = hs[j * W + i + 1];
      out.set(bounds.minX + (i + clamp01((SEA - h0) / (h1 - h0 || 1e-6))) * step, bounds.minZ + j * step);
    } else {
      const k = e - leftBase;
      const j = Math.floor(k / W);
      const i = k - j * W;
      const h0 = hs[j * W + i];
      const h1 = hs[(j + 1) * W + i];
      out.set(bounds.minX + i * step, bounds.minZ + (j + clamp01((SEA - h0) / (h1 - h0 || 1e-6))) * step);
    }
    return out;
  };

  const seen = new Uint8Array(edgeCount);
  const loops: CoastLoop[] = [];
  const p = new THREE.Vector2();
  const SIMPLIFY = 0.55;
  for (let e0 = 0; e0 < edgeCount; e0++) {
    if (next[e0] < 0 || seen[e0]) continue;
    const pts: THREE.Vector2[] = [];
    let e = e0;
    let guard = 0;
    let area = 0;
    let length = 0;
    let last: THREE.Vector2 | null = null;
    let first: THREE.Vector2 | null = null;
    let prevRaw: THREE.Vector2 | null = null;
    do {
      seen[e] = 1;
      crossing(e, p);
      const cur = p.clone();
      if (first === null) first = cur.clone();
      if (prevRaw) {
        area += prevRaw.x * cur.y - cur.x * prevRaw.y;
        length += prevRaw.distanceTo(cur);
      }
      prevRaw = cur;
      if (!last || last.distanceToSquared(cur) > SIMPLIFY * SIMPLIFY) {
        pts.push(cur);
        last = cur;
      }
      e = next[e];
    } while (e !== e0 && next[e] >= 0 && ++guard < edgeCount);
    if (pts.length >= 3) {
      // close the loop with the true first point
      pts.push(first!);
      const loop: CoastLoop = { pts: smoothLoop(pts, 1.5), area: area * 0.5, length, open: new Uint8Array(0) };
      loop.open = new Uint8Array(loop.pts.length);
      // The table above should already keep land on the left. Trust the ground, not
      // the derivation: probe the water side, and reverse the loop if it is dry.
      const at = Math.floor(pts.length / 2);
      const o = coastOutward(loop, at, new THREE.Vector2());
      const mid = pts[at];
      if (field.height(mid.x + o.x * 2.5, mid.y + o.y * 2.5) > SEA) {
        loop.pts = pts.slice().reverse();
        loop.area = -loop.area;
      }
      loops.push(loop);
    }
  }
  markOpenWater(field, loops);
  return loops;
}

/**
 * A contour traced on a 1 BU grid is a staircase: its point normals swing about
 * 45° from one vertex to the next, which drew the foam as a sawtooth. Smooth the
 * polyline with a few binomial passes, then resample it at an even spacing.
 */
function smoothLoop(raw: THREE.Vector2[], spacing: number): THREE.Vector2[] {
  let pts = raw.slice(0, -1); // drop the closing duplicate while filtering
  const n = pts.length;
  if (n < 4) return raw;
  for (let pass = 0; pass < 3; pass++) {
    pts = pts.map((p, i) => {
      const a = pts[(i - 1 + n) % n];
      const b = pts[(i + 1) % n];
      return new THREE.Vector2((a.x + 2 * p.x + b.x) * 0.25, (a.y + 2 * p.y + b.y) * 0.25);
    });
  }
  const out: THREE.Vector2[] = [pts[0].clone()];
  // resample by arc length: a sample every `spacing` BU along the smoothed line
  let nextAt = spacing;
  let travelled = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    const seg = p.distanceTo(q);
    if (seg < 1e-6) continue;
    while (nextAt <= travelled + seg) {
      const t = (nextAt - travelled) / seg;
      out.push(new THREE.Vector2(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t));
      nextAt += spacing;
    }
    travelled += seg;
  }
  if (out.length > 2 && out[out.length - 1].distanceTo(out[0]) < spacing * 0.5) out.pop();
  out.push(out[0].clone());
  return out;
}

/** Unit vector pointing from the shoreline toward the water side of a loop. */
export function coastOutward(loop: CoastLoop, i: number, out: THREE.Vector2): THREE.Vector2 {
  const pts = loop.pts;
  const n = pts.length - 1;
  const a = pts[(i - 1 + n) % n];
  const b = pts[(i + 1) % n];
  out.set(b.y - a.y, -(b.x - a.x));
  return out.normalize();
}

/**
 * Marks where a shoreline faces open water: march outward from every few points;
 * if the march reaches dry land again the water is enclosed (a lake, a pond, a
 * strait between two known shores) and no cliff skirt or frontier mist goes there.
 */
export function markOpenWater(field: IslandField, loops: CoastLoop[]): void {
  const o = new THREE.Vector2();
  for (const loop of loops) {
    const n = loop.pts.length - 1;
    loop.open.fill(1);
    for (let i = 0; i < n; i += 3) {
      coastOutward(loop, i, o);
      const p = loop.pts[i];
      let enclosed = false;
      for (let d = 3; d <= 64; d += 2.5) {
        if (field.height(p.x + o.x * d, p.y + o.y * d) > 0.3) {
          enclosed = true;
          break;
        }
      }
      if (enclosed) for (let k = -3; k <= 3; k++) loop.open[(i + k + n) % n] = 0;
    }
  }
}

const STRATA = [PAL.sandWet, PAL.sandDeep, 0xa48f6d, 0x8e7c63, 0x7a6d5b, 0x6a6357, 0x5b5f5c, 0x4e5658, 0x454e53, 0x3d454a];

/**
 * Cliff skirt: from the shoreline down and inward in strata, so the island reads as a
 * cut block of earth floating in the sea rather than a sheet of ground on water.
 */
export function buildCliff(loops: CoastLoop[], seed: number, maxSegments = 2600): THREE.Mesh | null {
  if (!loops.length) return null;
  const n = new Perlin2(seed + 71);
  const bands = [
    { drop: 0.3, inset: 0.0 },
    { drop: 0.95, inset: 0.12 },
    { drop: 1.9, inset: 0.4 },
    { drop: 3.1, inset: 0.9 },
    { drop: 4.6, inset: 1.7 },
    { drop: 6.4, inset: 2.7 },
    { drop: 8.6, inset: 4.0 },
    { drop: 11.2, inset: 5.6 },
    { drop: 14.2, inset: 7.6 },
    { drop: 17.4, inset: 10.2 },
  ];
  const pos: number[] = [];
  const col: number[] = [];
  const dir = new THREE.Vector2();
  const shadeA = new THREE.Color();
  const shadeB = new THREE.Color();
  const mix = new THREE.Color();
  let budget = maxSegments;
  for (const loop of loops) {
    if (budget <= 0) break;
    const pts = loop.pts;
    const m = pts.length - 1;
    // step along the loop so long coastlines stay inside the triangle budget,
    // and keep only the stretches that face open water
    const stride = Math.max(1, Math.ceil(m / budget));
    const idx: number[] = [];
    for (let i = 0; i < m; i += stride) if (loop.open[i]) idx.push(i);
    budget -= idx.length;
    if (idx.length < 3) continue;
    const rings: THREE.Vector3[][] = bands.map((b, bi) =>
      idx.map((i) => {
        const p = pts[i];
        coastOutward(loop, i, dir);
        const wob = n.noise(dir.x * 2.2 + bi * 0.7, dir.y * 2.2 - bi * 0.4) * 0.9;
        const r = b.inset * 1 - wob * Math.min(1, b.inset * 0.35 + 0.15);
        const x = p.x - dir.x * r;
        const z = p.y - dir.y * r;
        const ripple = n.noise(x * 0.4, z * 0.4 + bi * 1.7) * 0.28;
        return new THREE.Vector3(x, -b.drop + ripple, z);
      }),
    );
    const L = idx.length;
    for (let b = 0; b < rings.length - 1; b++) {
      shadeA.setHex(STRATA[b]);
      shadeB.setHex(STRATA[b + 1]);
      mix.lerpColors(shadeA, shadeB, 0.5);
      for (let i = 0; i < L; i++) {
        const i2 = (i + 1) % L;
        // never bridge a stretch that was cut out of the mask (a bay, an inlet)
        const gap = i2 === 0 ? m - idx[i] + idx[0] : idx[i2] - idx[i];
        if (gap > stride) continue;
        const a = rings[b][i];
        const bb = rings[b][i2];
        const c = rings[b + 1][i2];
        const d = rings[b + 1][i];
        pos.push(a.x, a.y, a.z, bb.x, bb.y, bb.z, c.x, c.y, c.z);
        pos.push(a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
        for (let k = 0; k < 6; k++) col.push(mix.r, mix.g, mix.b);
      }
    }
  }
  if (!pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'Terrain_Cliff';
  return mesh;
}

/** A disc of molten rock that sits in a volcano crater and glows. */
export function buildLavaPool(pool: { x: number; z: number; y: number; r: number }): THREE.Mesh {
  const geo = new THREE.CircleGeometry(pool.r, 28);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xff5a14,
    emissive: 0xff7a1f,
    emissiveIntensity: 1.6,
    roughness: 0.5,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(pool.x, pool.y, pool.z);
  mesh.name = 'Lava_Pool';
  return mesh;
}

// --------------------------------------------------------------------------- map

export interface MapPainter {
  /** the sheet being painted: what is done so far is already on it */
  canvas: HTMLCanvasElement;
  /** paints up to `rows` more rows (then the line work); true once the whole sheet is done */
  step(rows: number): boolean;
  /** puts the last rows on the canvas; returns the sheet */
  finish(): HTMLCanvasElement;
}

/** height lines every this many BU on land; every fifth is drawn heavier */
const CONTOUR_STEP = 2.5;
const CONTOUR_TOP = 30;
/** clean shallow coastal shelf line only (avoids floating noisy circles in deep ocean) */
const DEPTH_LINES = [-2.5];
/** where the map calls it the shore: aligned directly to 3D water plane SEA = 0 so every beach matches 1:1 */
const MAP_SHORE = 0.02;

/**
 * One height line of the sheet, followed cell by cell (marching squares) and
 * added to the current path as short, exactly placed segments scaled cleanly
 * from sample grid coords to output canvas pixels.
 */
function traceLevel(ctx: CanvasRenderingContext2D, heights: Float32Array, grid: number, level: number, scale: number): void {
  for (let j = 0; j < grid - 1; j++) {
    const r0 = j * grid;
    const r1 = r0 + grid;
    for (let i = 0; i < grid - 1; i++) {
      const a = heights[r0 + i];
      const b = heights[r0 + i + 1];
      const c = heights[r1 + i];
      const d = heights[r1 + i + 1];
      if (a > level && b > level && c > level && d > level) continue;
      if (a < level && b < level && c < level && d < level) continue;
      const code = (a > level ? 1 : 0) | (b > level ? 2 : 0) | (d > level ? 4 : 0) | (c > level ? 8 : 0);
      if (code === 0 || code === 15) continue;
      const top = (i + (level - a) / (b - a || 1e-9)) * scale;
      const right = (j + (level - b) / (d - b || 1e-9)) * scale;
      const bottom = (i + (level - c) / (d - c || 1e-9)) * scale;
      const left = (j + (level - a) / (c - a || 1e-9)) * scale;
      const X0 = i * scale;
      const X1 = (i + 1) * scale;
      const Y0 = j * scale;
      const Y1 = (j + 1) * scale;
      switch (code) {
        case 1:
        case 14:
          ctx.moveTo(X0, left);
          ctx.lineTo(top, Y0);
          break;
        case 2:
        case 13:
          ctx.moveTo(top, Y0);
          ctx.lineTo(X1, right);
          break;
        case 3:
        case 12:
          ctx.moveTo(X0, left);
          ctx.lineTo(X1, right);
          break;
        case 4:
        case 11:
          ctx.moveTo(X1, right);
          ctx.lineTo(bottom, Y1);
          break;
        case 6:
        case 9:
          ctx.moveTo(top, Y0);
          ctx.lineTo(bottom, Y1);
          break;
        case 7:
        case 8:
          ctx.moveTo(X0, left);
          ctx.lineTo(bottom, Y1);
          break;
        case 5:
          if ((a + b + c + d) / 4 > level) {
            ctx.moveTo(X0, left);
            ctx.lineTo(bottom, Y1);
            ctx.moveTo(top, Y0);
            ctx.lineTo(X1, right);
          } else {
            ctx.moveTo(X0, left);
            ctx.lineTo(top, Y0);
            ctx.moveTo(X1, right);
            ctx.lineTo(bottom, Y1);
          }
          break;
        case 10:
          if ((a + b + c + d) / 4 > level) {
            ctx.moveTo(X0, left);
            ctx.lineTo(top, Y0);
            ctx.moveTo(X1, right);
            ctx.lineTo(bottom, Y1);
          } else {
            ctx.moveTo(X0, left);
            ctx.lineTo(bottom, Y1);
            ctx.moveTo(top, Y0);
            ctx.lineTo(X1, right);
          }
          break;
      }
    }
  }
}

/**
 * Paints one world rectangle (centred on cx,cz, `span` BU wide) into a canvas of
 * `size` px. Terrain & shading are sampled onto a crisp <=512px grid (10x faster,
 * matching or finer than 3D mesh density), upscaled smoothly with high-quality
 * filtering, and topped with full-resolution vector shoreline & contour strokes.
 */
export function mapPainter(field: IslandField, size: number, span: number, cx = 0, cz = 0, contours = true): MapPainter {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const grid = Math.min(size, size >= 1024 ? 512 : size);
  const gridScale = size / grid;
  const baseCanvas = grid === size ? canvas : document.createElement('canvas');
  if (baseCanvas !== canvas) {
    baseCanvas.width = grid;
    baseCanvas.height = grid;
  }
  const bctx = baseCanvas.getContext('2d')!;
  const img = bctx.createImageData(grid, grid);
  const data = img.data;
  const heights = new Float32Array(grid * grid);

  const cellBu = span / grid;
  const lin = new Float32Array(3);
  const w: BiomeWeights = { snow: 0, desert: 0, swamp: 0, forest: 0, meadow: 0, volcanic: 0, taiga: 0, jungle: 0, badlands: 0, tundra: 0, highland: 0, glacier: 0 };
  const slopeTone = new THREE.Color(0x9cbf89).clone();
  const toByte = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255;
  const LX = -0.55;
  const LY = 0.62;
  const LZ = -0.55;
  const RELIEF = 1.65;
  let row = 0;
  let composited = false;
  let lined = 0;

  const heightsOf = (py: number) => {
    if (py < 0 || py >= grid) return;
    const base = py * grid;
    const z = cz + ((py + 0.5) / grid - 0.5) * span;
    for (let px = 0; px < grid; px++) heights[base + px] = field.height(cx + ((px + 0.5) / grid - 0.5) * span, z);
  };
  heightsOf(0);

  const lakes = field.specialWaterZones().map((z) => ({
    ...z,
    rgb: new THREE.Color(z.color),
  }));
  const hydrology = field.getHydrology();

  const paintRow = (py: number) => {
    heightsOf(py + 1);
    const z = cz + ((py + 0.5) / grid - 0.5) * span;
    const base = py * grid;
    const up = Math.max(0, py - 1) * grid;
    const down = Math.min(grid - 1, py + 1) * grid;
    const dz = Math.max(1, (down - up) / grid);
    for (let px = 0; px < grid; px++) {
      const x = cx + ((px + 0.5) / grid - 0.5) * span;
      const h = heights[base + px];
      const gx = ((heights[base + Math.min(grid - 1, px + 1)] - heights[base + Math.max(0, px - 1)]) / (px === 0 || px === grid - 1 ? cellBu : 2 * cellBu)) * RELIEF;
      const gz = ((heights[down + px] - heights[up + px]) / (dz * cellBu)) * RELIEF;
      const len = Math.hypot(gx, 1, gz);
      const slope = Math.sqrt(Math.max(0, 1 - 1 / (len * len)));
      field.mapColor(x, z, h, lin);
      let r = lin[0];
      let g = lin[1];
      let b = lin[2];
      // Anti-alias the shore boundary and soften coastal hillshade so steep east edges never sawtooth
      const shadeWater = (hr: number, hg: number, hb: number, hh: number): [number, number, number] => {
        const depth = Math.max(0, -hh);
        const foam = depth < 0.52 ? (1 - depth / 0.52) * 0.20 : 0;
        const m = 1 + field.canopyNoise(x * 0.55 + 31, z * 0.55 - 17) * 0.02;
        const shallowT = Math.max(0, Math.min(1, depth / 4.2));
        let wr = (hr * 0.35 + (0.09 * (1 - shallowT) + 0.02 * shallowT) * 0.65) * m + foam * 0.90;
        let wg = (hg * 0.35 + (0.58 * (1 - shallowT) + 0.22 * shallowT) * 0.65) * m + foam * 0.96;
        let wb = (hb * 0.35 + (0.86 * (1 - shallowT) + 0.68 * shallowT) * 0.65) * m + foam * 0.98;
        for (const lk of lakes) {
          const dist = Math.hypot(x - lk.x, z - lk.z);
          if (dist < lk.r * 1.08) {
            const blend = Math.max(0, Math.min(1, (lk.r * 1.08 - dist) / (lk.r * 0.35)));
            if (lk.style === 'rainbow') {
              const phase = (dist / Math.max(1, lk.r)) * 1.35 + field.canopyNoise(x * 0.25, z * 0.25) * 0.16;
              const pr = 0.54 + 0.46 * Math.cos(6.28318 * (phase + 0.0));
              const pg = 0.54 + 0.46 * Math.cos(6.28318 * (phase + 0.33));
              const pb = 0.54 + 0.46 * Math.cos(6.28318 * (phase + 0.67));
              wr = wr + (pr - wr) * blend * 0.92;
              wg = wg + (pg - wg) * blend * 0.92;
              wb = wb + (pb - wb) * blend * 0.92;
            } else {
              wr = wr + (lk.rgb.r - wr) * blend * 0.85;
              wg = wg + (lk.rgb.g - wg) * blend * 0.85;
              wb = wb + (lk.rgb.b - wb) * blend * 0.85;
            }
          }
        }
        return [wr, wg, wb];
      };
      if (h >= MAP_SHORE - 0.16) {
        let lr = r;
        let lg = g;
        let lb = b;
        if (h < MAP_SHORE) {
          field.mapColor(x, z, MAP_SHORE + 0.02, lin);
          lr = lin[0];
          lg = lin[1];
          lb = lin[2];
        }
        const lit = (-gx * LX + LY - gz * LZ) / len;
        const shoreShade = smoothstep(MAP_SHORE, MAP_SHORE + 1.5, h);
        let m = lerp(0.95, 0.68 + 0.52 * lit, shoreShade);
        const k = Math.max(0, Math.min(0.45, (slope - 0.42) * 1.15)) * 0.30 * shoreShade;
        if (k > 0) {
          lr += (slopeTone.r - lr) * k;
          lg += (slopeTone.g - lg) * k;
          lb += (slopeTone.b - lb) * k;
        }
        field.weights(x, z, w);
        const leafy = Math.min(1, w.forest + w.jungle * 1.15 + w.taiga * 0.85 + w.swamp * 0.7 + w.meadow * 0.36);
        if (leafy > 0.04) m *= 1 + field.canopyNoise(x, z) * (0.03 + 0.09 * leafy) * shoreShade;
        const grain = ((((px * 374761393 + py * 668265263) ^ ((px * 1274126177) >>> 13)) & 255) / 255) - 0.5;
        m *= 1 + grain * 0.022;
        lr *= m;
        lg *= m;
        lb *= m;
        if (h < MAP_SHORE + 0.18) {
          field.mapColor(x, z, Math.min(0, h), lin);
          const [wr, wg, wb] = shadeWater(lin[0], lin[1], lin[2], Math.min(0, h));
          const beachMix = smoothstep(MAP_SHORE - 0.16, MAP_SHORE + 0.18, h);
          r = lerp(wr, lr, beachMix);
          g = lerp(wg, lg, beachMix);
          b = lerp(wb, lb, beachMix);
        } else {
          r = lr;
          g = lg;
          b = lb;
        }
      } else {
        const [wr, wg, wb] = shadeWater(r, g, b, h);
        r = wr;
        g = wg;
        b = wb;
      }
      const o = (base + px) * 4;
      data[o] = toByte(Math.max(0, Math.min(1, r)));
      data[o + 1] = toByte(Math.max(0, Math.min(1, g)));
      data[o + 2] = toByte(Math.max(0, Math.min(1, b)));
      data[o + 3] = 255;
    }
  };

  const compositeBase = () => {
    if (composited) return;
    bctx.putImageData(img, 0, 0);
    if (baseCanvas !== canvas) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(baseCanvas, 0, 0, size, size);
    }
    composited = true;
  };

  const unit = Math.max(1, size / 1024);
  const lines: { level: number; style: string; width: number; dash?: number[] }[] = [
    { level: MAP_SHORE, style: 'rgba(38, 102, 112, 0.52)', width: 1.4 },
  ];
  for (const d of DEPTH_LINES) lines.push({ level: d, style: 'rgba(255, 255, 255, 0.36)', width: 1.0, dash: [8, 8] });
  for (let lv = CONTOUR_STEP; lv <= CONTOUR_TOP; lv += CONTOUR_STEP) {
    const index = Math.abs((lv / CONTOUR_STEP) % 4) < 1e-6;
    lines.push({ level: lv, style: index ? 'rgba(66, 96, 56, 0.38)' : 'rgba(66, 96, 56, 0.20)', width: index ? 1.55 : 0.9 });
  }

  const drawLines = (count: number) => {
    const end = Math.min(lines.length, lined + count);
    for (; lined < end; lined++) {
      const l = lines[lined];
      ctx.beginPath();
      traceLevel(ctx, heights, grid, l.level, gridScale);
      ctx.setLineDash(l.dash ?? []);
      ctx.lineDashOffset = 0;
      ctx.lineWidth = l.width * unit;
      ctx.strokeStyle = l.style;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.setLineDash([]);
  };

  let riversDrawn = false;
  const drawVectorRivers = () => {
    if (riversDrawn || !hydrology?.rivers?.length) return;
    riversDrawn = true;
    const pxScale = size / span;
    const wxToPx = (wx: number) => ((wx - cx) / span + 0.5) * size;
    const wzToPy = (wz: number) => ((wz - cz) / span + 0.5) * size;
    const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

    // Sample Catmull-Rom spline points across full course (including soft estuary dip into shallow sea)
    const sampleSpline = (
      nodes: readonly { readonly x: number; readonly z: number; readonly width: number; readonly rawY: number; readonly waterY: number }[],
      isTributary: boolean,
    ) => {
      const out: { x: number; y: number; w: number; ry: number }[] = [];
      if (nodes.length < 2) return out;
      const subs = 5;
      for (let i = 0; i < nodes.length - 1; i++) {
        const p0 = nodes[Math.max(0, i - 1)];
        const p1 = nodes[i];
        const p2 = nodes[i + 1];
        const p3 = nodes[Math.min(nodes.length - 1, i + 2)];
        const limit = i === nodes.length - 2 ? subs : subs - 1;
        for (let s = 0; s <= limit; s++) {
          const t = s / subs;
          const t2 = t * t;
          const t3 = t2 * t;
          const cr = (a: number, b: number, c: number, d: number) =>
            0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
          const wx = cr(p0.x, p1.x, p2.x, p3.x);
          const wz = cr(p0.z, p1.z, p2.z, p3.z);
          const wd = lerp(p1.width, p2.width, t);
          const ry = lerp(p1.rawY, p2.rawY, t);
          out.push({ x: wxToPx(wx), y: wzToPy(wz), w: Math.max(1.2 * unit, wd * pxScale), ry });
          if (!isTributary && out.length > 4 && ry <= -0.18) {
            return out;
          }
        }
      }
      return out;
    };

    const buildRibbonPath = (
      targetCtx: CanvasRenderingContext2D,
      pts: { x: number; y: number; w: number; ry: number }[],
      widthMul: number,
      springTaper: boolean,
      flareEstuary: boolean,
    ) => {
      if (pts.length < 2) return;
      const left: [number, number][] = [];
      const right: [number, number][] = [];
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(n - 1, i + 1)];
        let tx = next.x - prev.x;
        let ty = next.y - prev.y;
        const len = Math.hypot(tx, ty) || 1;
        tx /= len;
        ty /= len;
        const nx = -ty;
        const ny = tx;
        const f = i / (n - 1);
        const st = springTaper ? lerp(0.32, 1.0, smoothstep(0, 0.16, f)) : 1.0;
        const ef = flareEstuary ? lerp(1.0, 1.48, Math.pow(smoothstep(0.80, 1.0, f), 1.3)) : 1.0;
        const hw = pts[i].w * 0.5 * widthMul * st * ef;
        left.push([pts[i].x + nx * hw, pts[i].y + ny * hw]);
        right.push([pts[i].x - nx * hw, pts[i].y - ny * hw]);
      }
      targetCtx.beginPath();
      targetCtx.moveTo(left[0][0], left[0][1]);
      for (let i = 1; i < n; i++) targetCtx.lineTo(left[i][0], left[i][1]);
      for (let i = n - 1; i >= 0; i--) targetCtx.lineTo(right[i][0], right[i][1]);
      targetCtx.closePath();
    };

    // Paint river water on a clean layer so acute Y-confluences & estuaries fuse seamlessly
    const riverLayer = document.createElement('canvas');
    riverLayer.width = size;
    riverLayer.height = size;
    const rctx = riverLayer.getContext('2d')!;
    rctx.imageSmoothingEnabled = true;
    rctx.imageSmoothingQuality = 'high';

    ctx.save();
    // 1. Subtle damp mossy valley floor wash blending river smoothly into V/U-shaped terrain contours
    for (const rv of hydrology.rivers) {
      const pts = sampleSpline(rv.nodes, !!rv.isTributary);
      if (pts.length < 2) continue;
      const inlandPts = rv.hasEstuary ? pts.filter((p) => p.ry > 0.22) : pts;
      if (inlandPts.length >= 2) {
        buildRibbonPath(ctx, inlandPts, 1.72, true, false);
        ctx.fillStyle = 'rgba(98, 140, 122, 0.12)';
        ctx.fill();
      }
    }

    // 2. Harmonious watercolor river bodies graded seamlessly into exact coastal shallow aqua
    //    (NO lollipop tarn dots, NO LED lightbulb waterfall dots!)
    for (const rv of hydrology.rivers) {
      const pts = sampleSpline(rv.nodes, !!rv.isTributary);
      if (pts.length < 2) continue;
      const head = pts[0];
      const tail = pts[pts.length - 1];
      const wGrad = rctx.createLinearGradient(head.x, head.y, tail.x, tail.y);
      if (rv.isTributary) {
        wGrad.addColorStop(0, 'rgba(118, 184, 206, 0.84)');
        wGrad.addColorStop(1, 'rgba(114, 194, 216, 0.94)');
      } else {
        wGrad.addColorStop(0, 'rgba(116, 182, 206, 0.86)');
        wGrad.addColorStop(0.55, 'rgba(112, 196, 218, 0.94)');
        // Blend smoothly into the exact shallow sea aqua right across the estuary bay shoreline
        wGrad.addColorStop(0.86, 'rgba(104, 204, 224, 0.96)');
        wGrad.addColorStop(1, 'rgba(98, 202, 224, 0.88)');
      }
      buildRibbonPath(rctx, pts, 0.96, true, !!rv.hasEstuary);
      rctx.fillStyle = wGrad;
      rctx.fill();

      // Delicate sunlit glint down mature mid/lower channels only (keeps alpine hairlines clean!)
      if (!rv.isTributary) {
        const glintPts = pts.slice(Math.floor(pts.length * 0.25), Math.max(2, Math.floor(pts.length * 0.88)));
        if (glintPts.length >= 2) {
          buildRibbonPath(rctx, glintPts, 0.20, false, false);
          rctx.fillStyle = 'rgba(226, 248, 255, 0.20)';
          rctx.fill();
        }
      }
    }

    // 3. Soft feathered coastal aqua bay wash seamlessly joining the estuary mouth with shallow sea
    for (const rv of hydrology.rivers) {
      if (!rv.hasEstuary) continue;
      const pts = sampleSpline(rv.nodes, false);
      if (pts.length < 3) continue;
      const endPt = pts[pts.length - 1];
      const fRad = Math.max(4.0 * unit, endPt.w * 1.42);
      const mGrad = rctx.createRadialGradient(endPt.x, endPt.y, fRad * 0.12, endPt.x, endPt.y, fRad);
      mGrad.addColorStop(0, 'rgba(100, 202, 224, 0.82)');
      mGrad.addColorStop(0.55, 'rgba(100, 202, 224, 0.42)');
      mGrad.addColorStop(1, 'rgba(100, 202, 224, 0)');
      rctx.fillStyle = mGrad;
      rctx.beginPath();
      rctx.arc(endPt.x, endPt.y, fRad, 0, Math.PI * 2);
      rctx.fill();
    }

    ctx.globalAlpha = 0.94;
    ctx.drawImage(riverLayer, 0, 0);
    ctx.restore();
    void clamp;
  };

  return {
    canvas,
    step(rows: number) {
      if (row < grid) {
        const end = Math.min(grid, row + rows);
        for (; row < end; row++) paintRow(row);
        if (row >= grid) compositeBase();
      }
      if (row >= grid && contours) drawLines(4);
      const done = row >= grid && (!contours || lined >= lines.length);
      if (done) drawVectorRivers();
      return done;
    },
    finish() {
      if (row < grid) {
        for (; row < grid; row++) paintRow(row);
      }
      compositeBase();
      if (contours) drawLines(lines.length);
      drawVectorRivers();
      (canvas as HTMLCanvasElement & { worldSpan?: number }).worldSpan = span;
      (canvas as HTMLCanvasElement & { worldCx?: number }).worldCx = cx;
      (canvas as HTMLCanvasElement & { worldCz?: number }).worldCz = cz;
      return canvas;
    },
  };
}

/** Paints a world rectangle in one go (the boot minimap; anything small enough not to stall the page). */
export function renderMapRegion(
  field: IslandField,
  size: number,
  span: number,
  cx = 0,
  cz = 0,
  contours = true,
): HTMLCanvasElement {
  const painter = mapPainter(field, size, span, cx, cz, contours);
  painter.step(size);
  return painter.finish();
}

export function renderMinimapCanvas(field: IslandField, size: number, span: number): HTMLCanvasElement {
  return renderMapRegion(field, size, span, 0, 0);
}

export { lerp, smoothstep, mulberry32 };
