/**
 * World model: one continuous land under one continuous climate, opened tile by tile.
 *
 * Nothing about the terrain is laid out per tile. A continent field says where the
 * land is, a climate field (temperature with a northward gradient, moisture,
 * volcanic activity, mountain ranges) says what the land is like, and both run on
 * unbroken across the whole world. Ground colour, relief and vegetation follow the
 * climate with wide gradients, so forest thins into grassland and grassland into
 * desert instead of meeting them at a line.
 *
 * The 40 BU tiles are only the planning lattice: a tile that has not been opened
 * yet is hidden sea, and opening one lets the land that was always there rise from
 * the mist. A region card may steer its tile towards a biome of its own; that
 * steering is strongest at the tile's centre and fades to nothing at its edges.
 *
 * This is the ONLY implementation of the height and ground-colour functions.
 * The browser samples it for collision, the map, the terrain meshes, and the
 * offline Blender terrain export is built from the very same numbers.
 */
import { Perlin2, fbm, smoothstep, lerp, clamp01 } from '../lib/noise';
import { BIOMES, BiomeDef, PropRule, TileFeature, BiomeWeights } from './biomes';
import type { ModelEntry } from './assets';

export type BiomeId =
  | 'meadow' | 'forest' | 'snow' | 'desert' | 'swamp' | 'volcanic' | 'beach' | 'ocean'
  // --- added for a wider spread of terrains, in the spirit of Minecraft's biome list.
  //     Each one is separated by a climate signal the sampler already computes, so no
  //     new noise field had to be introduced.
  | 'jungle'   // hottest + wettest: dense broadleaf, vines, parrots' worth of undergrowth
  | 'badlands' // hot + very dry + terraced: the banded clay buttes
  | 'tundra'   // cold but not frozen: moss, lichen, low shrubs, no tall trees
  | 'highland' // high ground anywhere: grass breaking into rock and scree
  | 'glacier'  // the coldest end: ice is the ground, moraine rubble, nothing green

export const TILE = 40; // world units per tile
export const STAMP_LOCAL_SCALE = 0.78; // maps server [-22,22] local coords cleanly inside a 40 BU tile
export const CHUNK = 10; // terrain chunk edge
export const SUBDIV = 14; // height samples per chunk edge
export const SEA = 0;
/** BU beyond the frontier over which the land that is not opened yet falls away into sea */
const EDGE_BAND = 18;

export interface WorldSettings {
  seed: number;
}

export const DEFAULT_WORLD: WorldSettings = { seed: 20261121 };

export function worldWithSeed(seed: number): WorldSettings {
  return { seed: seed | 0 };
}

export type WaterStyle = 'normal' | 'rainbow' | 'emerald' | 'rose' | 'celestial' | 'amber' | 'crystal';

/** Explicit terrain stamp in tile-local meters (relative to tile center). */
export type TerrainStamp =
  | { type: 'plateau'; x: number; z: number; radius: number; height: number; blend?: number }
  | { type: 'peak'; x: number; z: number; radius: number; height: number }
  | { type: 'basin'; x: number; z: number; radius: number; depth: number }
  | { type: 'path'; points: [number, number][]; width: number }
  | { type: 'river_fall'; from: [number, number]; to: [number, number]; width: number; cliffDrop?: number }
  | { type: 'cave'; x: number; z: number; dir: [number, number]; length: number; radius: number; crystal?: boolean };

/** WorldClaw-style explicit spatial composition operation in tile-local meters. */
export type LayoutPlacement =
  | { op: 'hero_place'; model: string; at: [number, number]; yaw?: number; scale?: number; zone?: 'land' | 'shore' | 'water' | 'peak'; flattenRadius?: number }
  | { op: 'cluster'; model: string; around: [number, number]; count: number; radius: number; spacing?: number; facing?: 'center' | 'outward' | 'random'; flattenRadius?: number }
  | { op: 'line_along'; model: string; from: [number, number]; to: [number, number]; count: number; offset?: number; jitter?: number; facing?: 'along' | 'perpendicular' }
  | { op: 'ring_around'; model: string; center: [number, number]; radius: number; count: number; facing?: 'inward' | 'outward' };

/** Differentiated functional sub-region spec for multi-tile generations (extent 2..4). */
export interface SubTilePlan {
  role?: string;
  name?: string;
  biome?: BiomeId;
  land?: number;
  peak?: number;
  rough?: number;
  feature?: TileFeature;
  stamps?: TerrainStamp[];
  layout?: LayoutPlacement[];
  props?: PropRule[];
}

export interface SpecialWaterZone {
  x: number;
  z: number;
  r: number;
  style: WaterStyle;
  color: string;
}

/** A tile as it is authored: by the birth block, an AI region card, or the local recipe. */
export interface TileSpec {
  x: number;
  z: number;
  /** biome the region is steered towards; absent = the climate here decides */
  biome?: BiomeId;
  name?: string;
  peak?: number;
  rough?: number;
  /** share of the tile that is land, when the card asks for one */
  land?: number;
  feature?: TileFeature;
  /** special water visual effect for lakes/pools (e.g. 'rainbow' prismatic lake) */
  waterStyle?: WaterStyle;
  /** optional hex tint for custom mineral/fantasy lakes */
  waterColor?: string;
  /** custom radius in BU for inland lakes */
  lakeRadius?: number;
  /** width of the causeway, when a bridge is given */
  bridgeWidth?: number;
  /** '#rrggbb' — a gentle hue cast on the ground palette */
  accent?: string;
  /** the tile's whole vegetation, when a card lists it (older saves); absent = the climate decides */
  props?: PropRule[];
  /** what a region's card adds on top of what the climate grows: landmarks, new models, the things a wish asked for */
  extra?: PropRule[];
  source?: 'preset' | 'ai' | 'local';
  provider?: string;
  model?: string;
  mood?: string;
  desc?: string;
  /** the AI asked Blender to build new models for this tile */
  blender?: boolean;
  newModels?: string[];
  /** those models and where they are served from — kept in the save so a reload brings them back */
  built?: ModelEntry[];
  /** a sand causeway from (ax, az) to (bx, bz) that makes an island tile walkable */
  bridge?: { ax: number; az: number; bx: number; bz: number };
  /** how many tiles this region automatically spans (1–4); the browser opens the rest */
  extent?: number;
  /** the AI's explanation for the auto-analyzed area size */
  extentWhy?: string;
  /** explicit terrain stamps (plateaus, peaks, basins, paths, rivers, caves) in tile-local meters */
  stamps?: TerrainStamp[];
  /** explicit Scene Graph spatial layout rules executed before random natural scatter */
  layout?: LayoutPlacement[];
  /** differentiated functional sub-tile plans for multi-tile generations (extent 2..4) */
  subtiles?: SubTilePlan[];
}

export interface Bridge {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  width: number;
}

export interface TileFeatureSpec {
  type: TileFeature;
  x: number;
  z: number;
  r: number;
  h: number;
}

export interface TileState {
  key: number;
  x: number;
  z: number;
  /** the biome the tile is steered towards, else the one its climate gives at its centre */
  biome: BiomeId;
  def: BiomeDef;
  /** the name on its card, else the name of its biome */
  name: string;
  /** typical values over the tile, for the HUD, the map and the AI's context */
  peak: number;
  rough: number;
  land: number;
  feature: TileFeatureSpec | null;
  tint: [number, number, number];
  /** props asked for by the tile's card; null = the species table follows the climate */
  props: PropRule[] | null;
  spec: TileSpec;
  bridge: Bridge | null;
}

export interface FrontierTile {
  key: number;
  x: number;
  z: number;
  /** generated neighbours and the midpoint of the border shared with each */
  touches: { x: number; z: number; midX: number; midZ: number }[];
}

export interface SavedWorld {
  /** 4: cohesive multi-biome continent with underwater seabed and open-water creation. */
  v: 4;
  seed: number;
  tiles: TileSpec[];
}

export const tileKey = (x: number, z: number) => (x + 512) * 4096 + (z + 512);
export const chunkKey = (x: number, z: number) => (x + 512) * 4096 + (z + 512);
/** tile whose centre is nearest to a world position */
export const tileOf = (x: number, z: number): [number, number] => [Math.round(x / TILE), Math.round(z / TILE)];

// --------------------------------------------------------------------------- fields

/**
 * Cohesive land signal: smooth continental curves and broad gentle bays without
 * high-frequency coastal speckle that produced tiny isolated dot islets.
 */
function landSignal(cont: Perlin2, shelf: Perlin2, coast: Perlin2, x: number, z: number): number {
  const c = coast.noise(x * 0.014 + 3.1, z * 0.014 - 1.7) * 0.22;
  return fbm(cont, x * 0.0036 + 11.3, z * 0.0036 - 5.1, 3) * 0.92 + fbm(shelf, x * 0.0095 - 3.7, z * 0.0095 + 8.2, 2) * 0.24 + c + 0.04;
}

/**
 * Where in the world this seed's island lies. Every seed is its own world: the
 * search looks for a spot that is solid land in the middle with sea on most of a
 * ring around it — an island with coasts to walk — and takes the first among equals,
 * so the same seed always gives the same island and a new seed a different one.
 */
function findOrigin(seed: number): { x: number; z: number } {
  const cont = new Perlin2(seed + 911);
  const shelf = new Perlin2(seed + 313);
  const coast = new Perlin2(seed + 401);
  const volcan = new Perlin2(seed + 577);
  const mountN = new Perlin2(seed + 839);
  let bx = 0;
  let bz = 0;
  let best = -Infinity;
  // if no spot has a proper coast, the one with the most sea around it will have to do
  let fx = 0;
  let fz = 0;
  let fallback = -1;
  const STEP = 19.1;
  for (let j = -24; j <= 24; j++) {
    for (let i = -24; i <= 24; i++) {
      const ox = i * STEP;
      const oz = j * STEP;
      // the middle of the island: dry ground all through the core of the birth block
      let lowest = Infinity;
      for (let a = -2; a <= 2; a++) {
        for (let b = -2; b <= 2; b++) {
          const v = landSignal(cont, shelf, coast, ox + a * 9, oz + b * 9);
          if (v < lowest) lowest = v;
        }
      }
      if (lowest < 0.05) continue;
      // a volcano or a mountain range under the spawn is a rough place to wake up on
      const harsh =
        smoothstep(0.3, 0.5, volcan.noise(ox * 0.0105 + 17.2, oz * 0.0105 + 6.4)) +
        smoothstep(0.35, 0.6, fbm(mountN, ox * 0.0055 - 21.5, oz * 0.0055 + 3.3, 2));
      // the coast: sea on most of a ring a little inside the birth block's edge, so
      // the island reads as an island; whatever lies further out is other isles
      let sea = 0;
      let far = 0;
      const N = 72;
      for (let k = 0; k < N; k++) {
        const a = (k / N) * Math.PI * 2;
        if (landSignal(cont, shelf, coast, ox + Math.cos(a) * 41, oz + Math.sin(a) * 41) < 0) sea++;
        if (landSignal(cont, shelf, coast, ox + Math.cos(a) * 76, oz + Math.sin(a) * 76) < 0) far++;
      }
      const seaShare = sea / N;
      if (seaShare > fallback) {
        fallback = seaShare;
        fx = ox;
        fz = oz;
      }
      if (seaShare < 0.42 || harsh > 0.5) continue;
      const score = seaShare * 2 + (far / N) * 0.6 - harsh * 1.5 - lowest * 0.3 - (Math.abs(i) + Math.abs(j)) * 0.003;
      if (score > best) {
        best = score;
        bx = ox;
        bz = oz;
      }
    }
  }
  return best === -Infinity ? { x: fx, z: fz } : { x: bx, z: bz };
}

/** 1 inside a tile's rounded footprint, falling smoothly to 0 over EDGE_BAND beyond its edge. */
function coverage(x: number, z: number, t: TileState): number {
  const corner = 15;
  const half = TILE * 0.5 - corner;
  const qx = Math.abs(x - t.x * TILE) - half;
  const qz = Math.abs(z - t.z * TILE) - half;
  const d = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - corner;
  if (d <= 0) return 1;
  if (d >= EDGE_BAND) return 0;
  return 1 - smoothstep(0, EDGE_BAND, d);
}

/**
 * Smooth C1 bilinear tent weight across neighbouring tiles: reaches 1 at the tile
 * centre and sums to 1.0 seamlessly across shared borders between adjacent tiles,
 * eliminating all square grid seams while keeping biome transitions wide and organic.
 */
function steerWeight(x: number, z: number, t: TileState): number {
  const u = clamp01(1 - Math.abs(x - t.x * TILE) / TILE);
  const v = clamp01(1 - Math.abs(z - t.z * TILE) / TILE);
  return smoothstep(0, 1, u) * smoothstep(0, 1, v);
}

// --------------------------------------------------------------------------- colour helpers

const s2l = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
export function hexLin(hex: number): [number, number, number] {
  return [s2l(((hex >> 16) & 255) / 255), s2l(((hex >> 8) & 255) / 255), s2l((hex & 255) / 255)];
}
function hexStrLin(hex: string): number[] {
  return hexLin(parseInt(hex.replace('#', ''), 16));
}
const mix3 = (a: number[], b: number[], t: number, out: Float64Array) => {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
};
const blend3 = (out: Float64Array, b: number[], t: number) => {
  out[0] += (b[0] - out[0]) * t;
  out[1] += (b[1] - out[1]) * t;
  out[2] += (b[2] - out[2]) * t;
};

interface LinearPalette {
  shore: number[];
  wet: number[];
  low: number[];
  mid: number[];
  high: number[];
  rock: number[];
  deep: number[];
  mapLow: number[];
  mapHigh: number[];
  mapShore: number[];
}

const LIN = new Map<BiomeId, LinearPalette>();
function lin(b: BiomeDef): LinearPalette {
  let p = LIN.get(b.id);
  if (!p) {
    p = {
      shore: hexLin(b.ground.shore), wet: hexLin(b.ground.wet), low: hexLin(b.ground.low), mid: hexLin(b.ground.mid),
      high: hexLin(b.ground.high), rock: hexLin(b.ground.rock), deep: hexLin(b.ground.deep),
      mapLow: hexLin(b.map.low), mapHigh: hexLin(b.map.high), mapShore: hexStrLin(b.map.shore),
    };
    LIN.set(b.id, p);
  }
  return p;
}
const SNOW = hexLin(0xfbfdff);
const PATH_GRAVEL = hexLin(0xd4c8ae);
const PATH_EDGE = hexLin(0xbca98b);
const SEA_FLOOR = hexLin(0xd9cf9f);
const SEA_FLOOR_DEEP = hexLin(0x6f8a86);
/** one water colour for the whole map: water does not change with the biome it touches */
const MAP_SHALLOW = hexLin(0xbdeee6);
const MAP_DEEP = hexLin(0x74bfd2);
const MAP_SHORE = hexLin(0xf3ecdc);

/** '#rrggbb' -> a subtle multiplicative tint (white = no cast) */
function accentTint(hex: string | undefined): [number, number, number] {
  if (!hex) return [1, 1, 1];
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [1, 1, 1];
  const c = hexLin(parseInt(m[1], 16));
  return [1 + (c[0] - 0.6) * 0.3, 1 + (c[1] - 0.6) * 0.3, 1 + (c[2] - 0.6) * 0.3];
}

// --------------------------------------------------------------------------- field

export class IslandField {
  readonly tiles = new Map<number, TileState>();
  readonly settings: WorldSettings;
  /** where in the continent and climate fields this world's island lies */
  readonly origin: { x: number; z: number };
  /** bumps by one every time the tile set changes (terrain, shore and mist must be rebuilt) */
  version = 0;

  private cont: Perlin2;
  private shelf: Perlin2;
  private tempN: Perlin2;
  private moistN: Perlin2;
  private volcanN: Perlin2;
  private mountN: Perlin2;
  private coast: Perlin2;
  private detail: Perlin2;
  private hill: Perlin2;
  private patch: Perlin2;
  /** heights exported from the Blender terrain project (chunk key -> (SUBDIV+1)^2 samples) */
  private overrides = new Map<number, Float32Array>();
  /** sand causeways that keep every generated tile reachable on foot */
  private bridges: Bridge[] = [];
  /** Precomputed continuous land domes (starter + generated) so sampling never clips at 2x2 tile borders */
  private landDomes: { cx: number; cz: number; half: number; peakPot: number; isStarter: boolean; isLake: boolean; rMax: number }[] = [];
  private landDomeBounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  /** world-space terrain height stamps compiled from all tiles' spec.stamps */
  private heightStamps: (
    | { type: 'plateau'; wx: number; wz: number; r: number; h: number; blend: number; outer: number }
    | { type: 'peak'; wx: number; wz: number; r: number; h: number }
    | { type: 'basin'; wx: number; wz: number; r: number; depth: number }
  )[] = [];
  /** world-space walkable gravel paths compiled from tiles' path stamps */
  private pathStamps: { pts: [number, number][]; halfW: number; minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
  private stampBounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  /** optional hydrology field (rivers + waterfalls + alpine tarns) carving riverbeds & coloring wet banks */
  private hydrology: {
    carve(x: number, z: number, rawH: number): number;
    sample(x: number, z: number): { inWater: number; bankWet: number; waterY: number; dist: number };
    isNearWaterfall?(x: number, z: number, pad?: number): boolean;
    readonly rivers?: readonly {
      readonly isTributary?: boolean;
      readonly hasEstuary?: boolean;
      readonly tarn?: {
        readonly x: number;
        readonly z: number;
        readonly radiusX: number;
        readonly radiusZ: number;
        readonly rot: number;
      };
      readonly nodes: readonly {
        readonly x: number;
        readonly z: number;
        readonly rawY: number;
        readonly waterY: number;
        readonly width: number;
      }[];
    }[];
    readonly waterfalls?: readonly {
      readonly topX: number;
      readonly topZ: number;
      readonly botX: number;
      readonly botZ: number;
      readonly poolRadius: number;
    }[];
  } | null = null;
  /** optional 3D cave field used by terrain chunk builder to open walkable mouths & skylights */
  private caves: {
    shouldCutTriangle(cx: number, cz: number): boolean;
    isNearEntrance(x: number, z: number, pad?: number): boolean;
  } | null = null;
  private _frontier: FrontierTile[] | null = null;
  private _col = new Float64Array(3);

  // scratch filled by sample(): everything the height and the colour of one point need
  private _sx = NaN;
  private _sz = NaN;
  private _n = 0;
  private _tiles: (TileState | null)[] = [null, null, null, null];
  private _w = new Float64Array(4);
  private _mask = 0;
  private _pot = 0;
  private _temp = 0;
  private _moist = 0;
  private _peak = 0;
  private _rough = 0;
  private _ridge = 0;
  private _terrace = 0;
  private _dune = 0;
  private _pool = 0;
  private _wB: BiomeWeights = { snow: 0, desert: 0, swamp: 0, forest: 0, meadow: 0, volcanic: 0, taiga: 0, jungle: 0, badlands: 0, tundra: 0, highland: 0, glacier: 0 };

  constructor(settings: WorldSettings, birth = true) {
    this.settings = settings;
    const s = settings.seed;
    this.cont = new Perlin2(s + 911);
    this.shelf = new Perlin2(s + 313);
    this.tempN = new Perlin2(s + 149);
    this.moistN = new Perlin2(s + 233);
    this.volcanN = new Perlin2(s + 577);
    this.mountN = new Perlin2(s + 839);
    this.coast = new Perlin2(s + 401);
    this.detail = new Perlin2(s + 101);
    this.hill = new Perlin2(s + 977);
    this.patch = new Perlin2(s + 71);
    this.origin = findOrigin(s);
    if (birth) {
      // Cohesive multi-biome starter continent (rounded 5x5 footprint, 21 tiles):
      // aligns with rich Minecraft-style biomes — meadow, forest, inland lakes,
      // snow mountains, glacier/snowfield, alpine tundra, rocky peaks, swamp,
      // rainforest jungle, desert, badlands, volcano, and sandy coral bays —
      // with zero stray isolated dot islets.
      const starter: TileSpec[] = [
        // Core heartland
        { x: 0, z: 0, biome: 'meadow', name: '风息草甸', land: 0.94, peak: 5.5, source: 'preset' },
        { x: 0, z: 1, biome: 'meadow', name: '明镜草坡', land: 0.92, peak: 4.5, source: 'preset' },
        { x: -1, z: 0, biome: 'forest', name: '苍郁林地', land: 0.93, peak: 8.5, source: 'preset' },
        { x: 1, z: 0, biome: 'forest', name: '微光林海', land: 0.92, peak: 8.0, source: 'preset' },
        { x: -1, z: 1, biome: 'swamp', name: '沉雾泽地', land: 0.88, peak: 2.6, source: 'preset' },
        { x: 1, z: 1, biome: 'jungle', name: '藤蔓雨林', land: 0.9, peak: 9.0, source: 'preset' },
        // Northern highlands, peaks, snow mountains & glacier
        { x: 0, z: -1, biome: 'highland', name: '裂风高地', land: 0.92, peak: 13.0, feature: 'peak', source: 'preset' },
        { x: -1, z: -1, biome: 'snow', name: '霜脊雪原', land: 0.92, peak: 14.0, feature: 'peak', source: 'preset' },
        { x: 1, z: -1, biome: 'tundra', name: '苔原冻土', land: 0.9, peak: 7.5, source: 'preset' },
        { x: 0, z: -2, biome: 'snow', name: '寒雪之巅', land: 0.88, peak: 16.0, feature: 'peak', source: 'preset' },
        { x: -1, z: -2, biome: 'glacier', name: '裂冰原', land: 0.86, peak: 12.5, source: 'preset' },
        { x: 1, z: -2, biome: 'highland', name: '苍岩山脊', land: 0.86, peak: 13.0, source: 'preset' },
        // Western marsh, taiga edge & beach
        { x: -2, z: -1, biome: 'forest', name: '冷杉针林', land: 0.88, peak: 8.5, source: 'preset' },
        { x: -2, z: 0, biome: 'swamp', name: '幽莲沼泽', land: 0.86, peak: 2.6, source: 'preset' },
        { x: -2, z: 1, biome: 'beach', name: '白浪浅滩', land: 0.84, peak: 2.8, source: 'preset' },
        // Eastern desert, volcano & terracotta badlands
        { x: 2, z: -1, biome: 'volcanic', name: '余烬火山', land: 0.88, peak: 13.0, feature: 'volcano', source: 'preset' },
        { x: 2, z: 0, biome: 'desert', name: '鸣沙荒漠', land: 0.9, peak: 7.0, source: 'preset' },
        { x: 2, z: 1, biome: 'badlands', name: '赤色恶地', land: 0.88, peak: 8.5, source: 'preset' },
        // Southern coral bays & golden coast opening to seabed
        { x: -1, z: 2, biome: 'beach', name: '潮白沙岸', land: 0.84, peak: 2.6, source: 'preset' },
        { x: 0, z: 2, biome: 'beach', name: '珊瑚海湾', land: 0.82, peak: 2.5, source: 'preset' },
        { x: 1, z: 2, biome: 'desert', name: '日落沙丘', land: 0.86, peak: 6.0, source: 'preset' },
      ];
      for (const spec of starter) this.addTile(spec, false);
      this.touch();
    }
  }

  /** bumps the version: terrain, shore and mist must be rebuilt */
  touch() {
    this.version++;
    this._frontier = null;
  }

  /** Registers a tile. Re-adding the same key replaces it. */
  addTile(spec: TileSpec, bump = true): TileState {
    const steer = spec.biome && spec.biome in BIOMES ? spec.biome : null;
    const def = BIOMES[steer ?? 'meadow'];
    const key = tileKey(spec.x, spec.z);
    let feature: TileFeatureSpec | null = null;
    const rawFeature = spec.feature as TileFeature | { type?: TileFeature } | undefined;
    const parsedFeature: TileFeature | undefined =
      typeof rawFeature === 'string' ? rawFeature : rawFeature && typeof rawFeature === 'object' ? rawFeature.type : undefined;
    const type = parsedFeature ?? (steer ? def.feature : 'none');
    if (type !== 'none') {
      const rnd = ((key * 2654435761) >>> 0) / 4294967296;
      const a = rnd * Math.PI * 2;
      const off = type === 'lake' ? 1.5 : 4.5;
      const cx = spec.x * TILE + Math.cos(a) * off;
      const cz = spec.z * TILE + Math.sin(a) * off;
      if (type === 'volcano') feature = { type, x: cx, z: cz, r: 16.5, h: 15 + (spec.peak ?? def.peak) * 0.5 };
      else if (type === 'peak') feature = { type, x: cx, z: cz, r: 9.5, h: 12 + (spec.peak ?? def.peak) * 0.4 };
      else if (type === 'crater') feature = { type, x: cx, z: cz, r: 9, h: 4.5 };
      else if (type === 'lake') {
        const ext = Math.max(1, Math.min(4, Math.round(spec.extent ?? 1)));
        const rawR = Number(spec.lakeRadius);
        const scaledR = rawR > 0 ? (rawR > 16 ? rawR * 0.72 : rawR) : (ext >= 3 ? 13.5 : ext === 2 ? 12 : 10.5);
        const lakeR = Math.max(10, Math.min(14.8, scaledR));
        feature = { type, x: cx, z: cz, r: lakeR, h: 3.4 };
      } else feature = { type, x: cx, z: cz, r: 9.5, h: 2.8 };
    }
    const t: TileState = {
      key,
      x: spec.x,
      z: spec.z,
      biome: steer ?? 'meadow',
      def,
      name: spec.name?.trim() || def.label,
      peak: spec.peak ?? def.peak,
      rough: spec.rough ?? def.rough,
      land: spec.land ?? def.land,
      feature,
      tint: accentTint(spec.accent),
      props: spec.props && spec.props.length ? spec.props : null,
      spec,
      bridge: null,
    };
    const br = spec.bridge;
    if (br) t.bridge = { ax: br.ax, az: br.az, bx: br.bx, bz: br.bz, width: spec.bridgeWidth ?? 9 };
    this.tiles.set(key, t);
    this.bridges = [...this.tiles.values()].filter((x) => x.bridge).map((x) => x.bridge as Bridge);
    this.rebuildStampsIndex();
    this.summarize(t, steer);
    if (bump) this.touch();
    return t;
  }

  /** Appends a terrain stamp (e.g. an auto-flattened building plateau from SpatialReferee) to an existing tile. */
  appendTileStamp(tx: number, tz: number, stamp: TerrainStamp): boolean {
    const t = this.tiles.get(tileKey(tx, tz));
    if (!t) return false;
    const list = t.spec.stamps ? [...t.spec.stamps, stamp] : [stamp];
    t.spec = { ...t.spec, stamps: list };
    this.rebuildStampsIndex();
    this._sx = NaN;
    this.touch();
    return true;
  }

  private rebuildStampsIndex(): void {
    this.landDomes.length = 0;
    let ldMinX = Infinity, ldMaxX = -Infinity, ldMinZ = Infinity, ldMaxZ = -Infinity;
    this.heightStamps.length = 0;
    this.pathStamps.length = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const t of this.tiles.values()) {
      if ((t.spec.land ?? 0) >= 0.45) {
        const isLake = t.feature?.type === 'lake';
        const isStarter = t.spec.source === 'preset';
        // Give each starter tile a slightly varied organic lobe offset & radius so the
        // continent silhouette breaks free from the symmetric 5x5 cross grid completely.
        let jx = 0;
        let jz = 0;
        let scaleMul = 1.0;
        if (isStarter) {
          const h1 = Math.sin(t.x * 12.9898 + t.z * 78.233) * 43758.5453;
          const h2 = Math.sin(t.x * 39.3467 + t.z * 11.135) * 24634.6345;
          const r1 = h1 - Math.floor(h1);
          const r2 = h2 - Math.floor(h2);
          const isOuter = Math.abs(t.x) >= 2 || Math.abs(t.z) >= 2;
          jx = (r1 - 0.5) * (isOuter ? 18 : 6);
          jz = (r2 - 0.5) * (isOuter ? 18 : 6);
          scaleMul = isOuter ? 0.88 + r1 * 0.24 : 1.05;
          // Sculpt iconic asymmetric silhouette: sweeping northern snow massif, prominent
          // eastern volcanic cape, tucked NE/SW bays, broad curved southern beach peninsula.
          if (t.x === 2 && t.z === -1) { jx += 12; jz -= 5; scaleMul = 1.12; }
          if (t.x === 2 && t.z === 1) { jx -= 8; jz += 6; scaleMul = 0.96; }
          if (t.x === -2 && t.z === -1) { jx += 6; jz -= 8; scaleMul = 0.90; }
          if (t.x === -2 && t.z === 1) { jx -= 9; jz += 4; scaleMul = 1.08; }
          if (t.x === 0 && t.z === -2) { jx -= 5; jz -= 9; scaleMul = 1.14; }
          if (t.x === 1 && t.z === -2) { jx -= 4; jz += 7; scaleMul = 0.86; }
          if (t.x === -1 && t.z === 2) { jx -= 8; jz += 8; scaleMul = 1.04; }
          if (t.x === 1 && t.z === 2) { jx += 5; jz -= 6; scaleMul = 0.92; }
        }
        const half = TILE * (isLake ? 1.15 : isStarter ? 1.38 * scaleMul : 1.18);
        const cx = (isLake && t.feature ? t.feature.x : t.x * TILE) + jx;
        const cz = (isLake && t.feature ? t.feature.z : t.z * TILE) + jz;
        const peakPot = Math.max(0.72, (t.spec.land ?? 0.85) * 1.42);
        const rMax = half * 1.32;
        this.landDomes.push({ cx, cz, half, peakPot, isStarter, isLake, rMax });
        ldMinX = Math.min(ldMinX, cx - rMax);
        ldMaxX = Math.max(ldMaxX, cx + rMax);
        ldMinZ = Math.min(ldMinZ, cz - rMax);
        ldMaxZ = Math.max(ldMaxZ, cz + rMax);
      }
      const stamps = t.spec.stamps;
      if (!stamps || !stamps.length) continue;
      const cx = t.x * TILE;
      const cz = t.z * TILE;
      // Scale server-authored [-22, 22] local coords cleanly into TILE=40 footprint (factor 0.78 -> [-17.2, 17.2])
      for (const s of stamps) {
        if (s.type === 'plateau') {
          const wx = cx + s.x * STAMP_LOCAL_SCALE;
          const wz = cz + s.z * STAMP_LOCAL_SCALE;
          const r = Math.max(2.5, Math.min(16, s.radius));
          const blend = Math.max(1.5, Math.min(9, s.blend ?? 4.0));
          const outer = r + blend;
          this.heightStamps.push({ type: 'plateau', wx, wz, r, h: s.height, blend, outer });
          minX = Math.min(minX, wx - outer);
          maxX = Math.max(maxX, wx + outer);
          minZ = Math.min(minZ, wz - outer);
          maxZ = Math.max(maxZ, wz + outer);
        } else if (s.type === 'peak') {
          const wx = cx + s.x * STAMP_LOCAL_SCALE;
          const wz = cz + s.z * STAMP_LOCAL_SCALE;
          const r = Math.max(4, Math.min(20, s.radius));
          this.heightStamps.push({ type: 'peak', wx, wz, r, h: s.height });
          minX = Math.min(minX, wx - r);
          maxX = Math.max(maxX, wx + r);
          minZ = Math.min(minZ, wz - r);
          maxZ = Math.max(maxZ, wz + r);
        } else if (s.type === 'basin') {
          const wx = cx + s.x * STAMP_LOCAL_SCALE;
          const wz = cz + s.z * STAMP_LOCAL_SCALE;
          const r = Math.max(3, Math.min(16, s.radius));
          this.heightStamps.push({ type: 'basin', wx, wz, r, depth: s.depth });
          minX = Math.min(minX, wx - r);
          maxX = Math.max(maxX, wx + r);
          minZ = Math.min(minZ, wz - r);
          maxZ = Math.max(maxZ, wz + r);
        } else if (s.type === 'path' && Array.isArray(s.points) && s.points.length >= 2) {
          const pts: [number, number][] = s.points.map(([px, pz]) => [cx + px * STAMP_LOCAL_SCALE, cz + pz * STAMP_LOCAL_SCALE]);
          const halfW = Math.max(0.9, Math.min(3.2, (s.width || 2.6) * 0.5));
          let pMinX = Infinity, pMaxX = -Infinity, pMinZ = Infinity, pMaxZ = -Infinity;
          for (const [px, pz] of pts) {
            pMinX = Math.min(pMinX, px - halfW - 2.2);
            pMaxX = Math.max(pMaxX, px + halfW + 2.2);
            pMinZ = Math.min(pMinZ, pz - halfW - 2.2);
            pMaxZ = Math.max(pMaxZ, pz + halfW + 2.2);
          }
          this.pathStamps.push({ pts, halfW, minX: pMinX, maxX: pMaxX, minZ: pMinZ, maxZ: pMaxZ });
          minX = Math.min(minX, pMinX);
          maxX = Math.max(maxX, pMaxX);
          minZ = Math.min(minZ, pMinZ);
          maxZ = Math.max(maxZ, pMaxZ);
        }
      }
    }
    this.landDomeBounds = { minX: ldMinX, maxX: ldMaxX, minZ: ldMinZ, maxZ: ldMaxZ };
    this.stampBounds = { minX, maxX, minZ, maxZ };
  }

  /** Returns 0..1 blend weight for gravel walking paths authored by `path` terrain stamps. */
  pathFactor(x: number, z: number): number {
    if (!this.pathStamps.length) return 0;
    if (x < this.stampBounds.minX || x > this.stampBounds.maxX || z < this.stampBounds.minZ || z > this.stampBounds.maxZ) return 0;
    let best = 0;
    for (let i = 0; i < this.pathStamps.length; i++) {
      const ps = this.pathStamps[i];
      if (x < ps.minX || x > ps.maxX || z < ps.minZ || z > ps.maxZ) continue;
      let d2 = Infinity;
      const pts = ps.pts;
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k][0], az = pts[k][1];
        const vx = pts[k + 1][0] - ax, vz = pts[k + 1][1] - az;
        const l2 = vx * vx + vz * vz;
        const t = l2 > 1e-6 ? clamp01(((x - ax) * vx + (z - az) * vz) / l2) : 0;
        const dx = x - (ax + vx * t);
        const dz = z - (az + vz * t);
        const cur = dx * dx + dz * dz;
        if (cur < d2) d2 = cur;
      }
      const outer = ps.halfW + 0.9;
      if (d2 < outer * outer) {
        const d = Math.sqrt(d2);
        const f = 1 - smoothstep(ps.halfW * 0.55, outer, d);
        if (f > best) best = f;
      }
    }
    return best;
  }

  /** True when `(x, z)` lies inside a stamped path corridor (trees & rocks must keep clear). */
  isOnPath(x: number, z: number, pad = 0.75): boolean {
    if (!this.pathStamps.length) return false;
    if (x < this.stampBounds.minX - pad || x > this.stampBounds.maxX + pad || z < this.stampBounds.minZ - pad || z > this.stampBounds.maxZ + pad) return false;
    for (let i = 0; i < this.pathStamps.length; i++) {
      const ps = this.pathStamps[i];
      if (x < ps.minX - pad || x > ps.maxX + pad || z < ps.minZ - pad || z > ps.maxZ + pad) continue;
      const pts = ps.pts;
      const lim = ps.halfW + pad;
      const lim2 = lim * lim;
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k][0], az = pts[k][1];
        const vx = pts[k + 1][0] - ax, vz = pts[k + 1][1] - az;
        const l2 = vx * vx + vz * vz;
        const t = l2 > 1e-6 ? clamp01(((x - ax) * vx + (z - az) * vz) / l2) : 0;
        const dx = x - (ax + vx * t);
        const dz = z - (az + vz * t);
        if (dx * dx + dz * dz < lim2) return true;
      }
    }
    return false;
  }

  /**
   * Takes the tile's measure: the biome its climate gives (unless a card steered
   * it), and typical relief, roughness and land share for the HUD and the AI.
   */
  private summarize(t: TileState, steer: BiomeId | null): void {
    const N = 7;
    let peak = 0;
    let rough = 0;
    let land = 0;
    const votes = new Map<BiomeId, number>();
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = t.x * TILE + ((i + 0.5) / N - 0.5) * TILE;
        const z = t.z * TILE + ((j + 0.5) / N - 0.5) * TILE;
        const h = this.height(x, z);
        peak += this._peak;
        rough += this._rough;
        if (h >= 0.3) land++;
        const b = h < 0.3 ? 'ocean' : this.biomeOf(this._wB);
        votes.set(b, (votes.get(b) ?? 0) + 1);
      }
    }
    const n = N * N;
    t.peak = peak / n;
    t.rough = rough / n;
    t.land = land / n;
    if (!steer) {
      let best: BiomeId = 'meadow';
      let bn = -1;
      for (const [b, k] of votes) {
        if (k > bn) {
          bn = k;
          best = b;
        }
      }
      t.biome = best;
      t.def = BIOMES[best];
      t.name = t.spec.name?.trim() || t.def.label;
    }
  }

  /** The biome a set of weights adds up to. */
  biomeOf(w: BiomeWeights): BiomeId {
    if (w.volcanic > 0.55) return 'volcanic';
    // the added terrains are checked before the originals, because each of them is a
    // narrower band carved out of an original: jungle out of forest, badlands out of
    // desert, tundra out of snow/taiga. Comparing them at the same priority would leave
    // them permanently losing to the broader biome they were split from.
    if (w.glacier > 0.22) return 'glacier';
    if (w.badlands > 0.24 && w.badlands >= w.desert * 0.85) return 'badlands';
    if (w.jungle > 0.28 && w.jungle >= w.forest * 0.9) return 'jungle';
    if (w.tundra > 0.28) return 'tundra';
    if (w.highland > 0.20) return 'highland';
    let best: BiomeId = 'meadow';
    let bn = w.meadow;
    if (w.forest > bn) (best = 'forest'), (bn = w.forest);
    if (w.snow > bn) (best = 'snow'), (bn = w.snow);
    if (w.desert > bn) (best = 'desert'), (bn = w.desert);
    if (w.swamp > bn) (best = 'swamp');
    return best;
  }

  clear() {
    this.tiles.clear();
    this.bridges = [];
    this.landDomes.length = 0;
    this.landDomeBounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    this.heightStamps.length = 0;
    this.pathStamps.length = 0;
    this.stampBounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    this.overrides.clear();
    this.touch();
  }

  get(tile: number, z: number): TileState | undefined {
    return this.tiles.get(tileKey(tile, z));
  }

  list(): TileState[] {
    return [...this.tiles.values()];
  }

  /** Special tinted/prismatic water zones (e.g. Rainbow Lake, Emerald Spring) for the water shader & map. */
  specialWaterZones(): SpecialWaterZone[] {
    const out: SpecialWaterZone[] = [];
    for (const t of this.tiles.values()) {
      const style = t.spec.waterStyle;
      if (!style || style === 'normal') continue;
      const ft = t.feature;
      const cx = ft ? ft.x : t.x * TILE;
      const cz = ft ? ft.z : t.z * TILE;
      const r = ft && (ft.type === 'lake' || ft.type === 'pond') ? ft.r * 1.12 : TILE * 0.48;
      out.push({
        x: cx,
        z: cz,
        r,
        style,
        color: t.spec.waterColor || t.spec.accent || '#38e4ff',
      });
    }
    return out;
  }

  /** Lava pool in a volcano crater: where the crater floor dips below the melt line. */
  lavaPool(t: TileState): { x: number; z: number; y: number; r: number } | null {
    const f = t.feature;
    if (!f || f.type !== 'volcano') return null;
    const rim = this.height(f.x + f.r * 0.3, f.z);
    return { x: f.x, z: f.z, y: rim - f.h * 0.27, r: f.r * 0.2 };
  }

  /** Heights exported from the Blender terrain project take over the analytic field. */
  setHeights(cx: number, cz: number, grid: Float32Array) {
    this.overrides.set(chunkKey(cx, cz), grid);
  }

  clearOverrides() {
    this.overrides.clear();
  }

  /** Drops the exported heights of one chunk (its ground has since changed). */
  clearHeights(cx: number, cz: number) {
    this.overrides.delete(chunkKey(cx, cz));
  }

  // ------------------------------------------------------------------ sampling

  /**
   * Fills the scratch fields for one point: which steered tiles reach it, the land
   * signal, and the climate with everything derived from it. A repeated call for
   * the same point is free, so height() and groundColor() share one pass.
   */
  private sample(x: number, z: number, opened = true): void {
    if (opened && x === this._sx && z === this._sz) return;
    if (opened) {
      this._sx = x;
      this._sz = z;
    } else {
      this._sx = NaN; // a look past the mist must not be mistaken for the place itself
    }

    // Gentle low-frequency organic domain warp bends coastlines & biome transitions
    // smoothly with zero boxy grid alignment or pinched notches.
    const wx = x + this.coast.noise(x * 0.0088 + 3.1, z * 0.0088 - 1.7) * 11.5;
    const wz = z + this.coast.noise(x * 0.0088 - 11.4, z * 0.0088 + 7.9) * 11.5;

    const fx = wx / TILE;
    const fz = wz / TILE;
    const tx = Math.round(fx);
    const tz = Math.round(fz);
    const bx = fx - tx >= 0 ? tx + 1 : tx - 1;
    const bz = fz - tz >= 0 ? tz + 1 : tz - 1;
    let n = 0;
    let mask = 0;
    const take = (cx: number, cz: number) => {
      const t = this.tiles.get(tileKey(cx, cz));
      if (!t) return;
      const m = coverage(wx, wz, t);
      if (m > 0) mask = 1 - (1 - mask) * (1 - m);
      // only a tile that asks for something of its own has to be blended in
      if (t.spec.biome !== undefined || t.spec.peak !== undefined || t.spec.rough !== undefined || t.spec.land !== undefined) {
        const w = steerWeight(wx, wz, t);
        if (w > 1e-4) {
          this._tiles[n] = t;
          this._w[n] = w;
          n++;
        }
      }
    };
    take(tx, tz);
    take(bx, tz);
    take(tx, bz);
    take(bx, bz);
    this._n = n;

    // the island's spot in the fields: world (0, 0) is the place findOrigin() chose
    const gx = x + this.origin.x;
    const gz = z + this.origin.z;
    // land that is not opened yet is sea: the signal drops steeply past the frontier
    let pot = landSignal(this.cont, this.shelf, this.coast, gx, gz) - (opened ? (1 - mask) * 3 : 0);
    // the fields change slowly: steepen their edges, so a coast is a beach a few
    // paces wide, the relief starts within sight of it, and the floor drops away
    // into water you can swim in instead of lying as a wet sand flat for 30 BU
    pot *= 2.3;

    // colder to the north: the gradient is measured from the spawn, in world space
    let temp = clamp01(0.5 + 0.46 * fbm(this.tempN, gx * 0.0056 + 31.7, gz * 0.0056 - 12.9, 2) + z * 0.0023);
    let moist = clamp01(0.47 + 0.62 * fbm(this.moistN, gx * 0.005 - 8.3, gz * 0.005 + 44.1, 2));
    let volc = smoothstep(0.44, 0.62, this.volcanN.noise(gx * 0.0105 + 17.2, gz * 0.0105 + 6.4));
    const mount = smoothstep(0.22, 0.52, fbm(this.mountN, gx * 0.0055 - 21.5, gz * 0.0055 + 3.3, 2));
    let biomeW = 0;
    let sumTemp = 0;
    let sumMoist = 0;
    let sumVolc = 0;
    let landW = 0;
    let sumLand = 0;
    let authoredMass = 0;
    let authoredPeakSum = 0;
    let authoredBlend = 0;
    for (let i = 0; i < n; i++) {
      const t = this._tiles[i]!;
      const w = this._w[i];
      if (t.spec.biome !== undefined) {
        biomeW += w;
        sumTemp += t.def.temp * w;
        sumMoist += t.def.moist * w;
        sumVolc += (t.spec.biome === 'volcanic' ? 1 : 0) * w;
      }
      if (t.spec.land !== undefined) {
        landW += w;
        sumLand += (t.spec.land - 0.56) * w;
      }
    }
    // Evaluate continuous C2-smooth metaball continent union over ALL nearby land domes
    // (never truncated by the 2x2 tile lookup set — zero border steps, zero slit creases!)
    if (
      this.landDomes.length > 0 &&
      wx >= this.landDomeBounds.minX &&
      wx <= this.landDomeBounds.maxX &&
      wz >= this.landDomeBounds.minZ &&
      wz <= this.landDomeBounds.maxZ
    ) {
      const starterWarp =
        this.coast.noise(gx * 0.0072 - 3.7, gz * 0.0072 + 5.1) * 0.16 +
        this.coast.noise(gx * 0.013 + 8.2, gz * 0.013 - 2.3) * 0.065;
      const aiWarp = this.coast.noise(gx * 0.016 - 3.7, gz * 0.016 + 5.1) * 0.09;
      for (let i = 0; i < this.landDomes.length; i++) {
        const d = this.landDomes[i];
        const rx = (d.isLake ? x : wx) - d.cx;
        const rz = (d.isLake ? z : wz) - d.cz;
        const dist2 = rx * rx + rz * rz;
        if (dist2 >= d.rMax * d.rMax) continue;
        const dr = Math.sqrt(dist2) / d.half;
        const warp = d.isStarter ? starterWarp : d.isLake ? aiWarp * 0.6 : aiWarp;
        const dd = Math.max(0, dr + warp);
        if (dd < 1.0) {
          const s = 1 - dd * dd;
          const dome = s * s * s; // C2-continuous polynomial kernel: exact 0 and 0-slope at dd=1
          authoredMass += dome;
          authoredPeakSum += d.peakPot * dome;
        }
        const blend = smoothstep(1.22, 0.72, dd);
        if (blend > authoredBlend) authoredBlend = blend;
        if (dd < 1.12) {
          const m = smoothstep(1.12, 0.56, dd);
          if (m > mask) mask = m;
        }
      }
    }
    if (biomeW > 1e-4) {
      const k = Math.min(1, biomeW);
      temp = lerp(temp, sumTemp / biomeW, k);
      moist = lerp(moist, sumMoist / biomeW, k);
      volc = lerp(volc, sumVolc / biomeW, k * 0.9);
    }
    if (landW > 1e-4) {
      const edgeOrganic = this.coast.noise(gx * 0.012 + 4.3, gz * 0.012 - 2.9) * 0.14 * (1 - Math.min(1, landW));
      pot += (sumLand / Math.max(1, landW)) * 2.35 * Math.min(1, landW) + edgeOrganic;
    }
    if (authoredBlend > 1e-4) {
      // Smooth wide sandy coastal ramp: eliminates cliff walls and scalloped grid bubbles
      const avgPeak = authoredMass > 1e-4 ? authoredPeakSum / authoredMass : 0.85;
      // Carve 2 gentle sweeping coastal coves (east-northeast & south-southwest) for an iconic island curve
      const cove1 = Math.hypot((wx - 78) / 42, (wz + 68) / 36);
      const cove2 = Math.hypot((wx + 68) / 40, (wz - 88) / 36);
      const bayCut =
        (cove1 < 1.0 ? Math.pow(1 - cove1 * cove1, 2) * 0.56 : 0) +
        (cove2 < 1.0 ? Math.pow(1 - cove2 * cove2, 2) * 0.48 : 0);
      const mass = Math.max(0, authoredMass - bayCut);
      const iso = smoothstep(0.14, 1.38, mass);
      const authoredPot = lerp(-0.72, avgPeak * 0.90, iso);
      pot = lerp(pot, authoredPot, Math.min(1, authoredBlend * 0.96));
    }

    // Smoothly sink any stray outer-edge micro-bumps so open water stays clean (zero dot islets)
    if (opened && mask < 0.72) {
      const edgeSuppress = smoothstep(0.72, 0.10, mask);
      pot -= edgeSuppress * 1.15;
    }

    // the climate's parts: each share is taken out of what the colder or drier ones left
    const wB = this._wB;
    const cold = smoothstep(0.42, 0.2, temp);
    const dry = smoothstep(0.4, 0.2, moist) * smoothstep(0.55, 0.75, temp);
    const lowland = 1 - smoothstep(0.14, 0.5, Math.max(0, pot));
    const fen = smoothstep(0.7, 0.9, moist) * smoothstep(0.38, 0.58, temp) * lowland;
    const wooded = smoothstep(0.5, 0.66, moist);
    wB.snow = cold;
    wB.desert = (1 - cold) * dry;
    wB.swamp = (1 - cold) * (1 - dry) * fen;
    wB.forest = (1 - cold) * (1 - dry) * (1 - fen) * wooded;
    wB.meadow = (1 - cold) * (1 - dry) * (1 - fen) * (1 - wooded);
    wB.volcanic = volc;
    wB.taiga = smoothstep(0.5, 0.3, temp) * (1 - dry * 0.75);

    const humid = smoothstep(0.54, 0.84, moist) * smoothstep(0.54, 0.76, temp);
    const baked = smoothstep(0.34, 0.12, moist) * smoothstep(0.50, 0.72, temp);
    const alpine = smoothstep(0.44, 0.32, temp) * (1 - smoothstep(0.28, 0.18, temp));
    const upland = smoothstep(0.42, 0.72, mount) * (1 - wB.snow * 0.6) * (1 - wB.desert * 0.5);
    wB.jungle = Math.min(1, (1 - wB.volcanic) * humid * 1.6);
    wB.badlands = Math.min(1, (1 - wB.volcanic) * baked * 1.25);
    wB.tundra = Math.min(1, (1 - wB.volcanic) * alpine * 0.62);
    const ice = (1 - smoothstep(0.02, 0.34, temp)) * smoothstep(0.30, 0.74, mount);
    wB.glacier = Math.min(1, (1 - wB.volcanic) * ice);
    wB.highland = (1 - wB.volcanic) * upland * 0.66;

    // Symmetrically blend explicit tile biomes using order-independent weighted averages
    // so tile boundaries are C1-continuous with zero cliff or color seams.
    let expW = 0;
    let expMeadow = 0;
    let expForest = 0;
    let expSnow = 0;
    let expDesert = 0;
    let expSwamp = 0;
    let expVolcanic = 0;
    let expJungle = 0;
    let expBadlands = 0;
    let expTundra = 0;
    let expHighland = 0;
    let expGlacier = 0;
    let expTaiga = 0;
    let taigaW = 0;
    for (let i = 0; i < n; i++) {
      const t = this._tiles[i]!;
      const b = t.spec.biome;
      if (!b || b === 'beach' || b === 'ocean') continue;
      const w = this._w[i];
      expW += w;
      if (b === 'snow') {
        expSnow += w;
        expTaiga += 0.85 * w;
        taigaW += w;
      } else if (b === 'glacier') {
        expGlacier += w * 0.88;
        expSnow += w * 0.12;
      } else if (b === 'tundra') {
        expTundra += w;
        expTaiga += 0.55 * w;
        taigaW += w;
      } else if (b === 'highland') {
        expHighland += w;
      } else if (b === 'jungle') {
        expJungle += w;
      } else if (b === 'badlands') {
        expBadlands += w;
      } else if (b === 'volcanic') {
        expVolcanic += w;
      } else if (b === 'desert') {
        expDesert += w;
      } else if (b === 'swamp') {
        expSwamp += w;
      } else if (b === 'forest') {
        expForest += w;
      } else if (b === 'meadow') {
        expMeadow += w;
      }
    }
    if (expW > 1e-4) {
      const k = Math.min(1, expW) * 0.88;
      const inv = k / expW;
      const keep = 1 - k;
      wB.meadow = wB.meadow * keep + expMeadow * inv;
      wB.forest = wB.forest * keep + expForest * inv;
      wB.snow = wB.snow * keep + expSnow * inv;
      wB.desert = wB.desert * keep + expDesert * inv;
      wB.swamp = wB.swamp * keep + expSwamp * inv;
      wB.volcanic = wB.volcanic * keep + expVolcanic * inv;
      wB.jungle = wB.jungle * keep + expJungle * inv;
      wB.badlands = wB.badlands * keep + expBadlands * inv;
      wB.tundra = wB.tundra * keep + expTundra * inv;
      wB.highland = wB.highland * keep + expHighland * inv;
      wB.glacier = wB.glacier * keep + expGlacier * inv;
      if (taigaW > 1e-4) wB.taiga = lerp(wB.taiga, expTaiga / taigaW, Math.min(1, taigaW));
    }

    // take their share out of the base weights so the sum stays ~1
    const extra = wB.jungle + wB.badlands + wB.tundra + wB.highland + wB.glacier;
    if (extra > 0) {
      const keep = Math.max(0, 1 - Math.min(1, extra));
      const baseSum = wB.forest + wB.meadow + wB.swamp + wB.desert + wB.snow;
      if (baseSum > 1e-6) {
        const k = keep / baseSum;
        wB.forest *= k; wB.meadow *= k; wB.swamp *= k;
        wB.desert *= k; wB.snow *= k;
      }
    }

    let peak =
      6 * wB.meadow + 9 * wB.forest + 14 * wB.snow + 13 * wB.glacier + 12 * wB.highland +
      7.5 * wB.tundra + 10 * wB.jungle + 8.5 * wB.badlands + 6.5 * wB.desert + 2.4 * wB.swamp + 9.5 * wB.volcanic +
      mount * (6 + 5 * (1 - wB.swamp) * (1 - wB.desert));
    let rough =
      0.3 * wB.meadow + 0.42 * wB.forest + 0.55 * wB.snow + 0.62 * wB.glacier + 0.56 * wB.highland +
      0.4 * wB.tundra + 0.48 * wB.jungle + 0.6 * wB.badlands + 0.3 * wB.desert + 0.3 * wB.swamp + 0.65 * wB.volcanic + mount * 0.12;
    let peakW = 0;
    let sumPeak = 0;
    let roughW = 0;
    let sumRough = 0;
    for (let i = 0; i < n; i++) {
      const t = this._tiles[i]!;
      const w = this._w[i];
      if (t.spec.peak !== undefined) {
        peakW += w;
        sumPeak += t.spec.peak * w;
      }
      if (t.spec.rough !== undefined) {
        roughW += w;
        sumRough += t.spec.rough * w;
      }
    }
    if (peakW > 1e-4) peak = lerp(peak, sumPeak / peakW, Math.min(1, peakW));
    if (roughW > 1e-4) rough = lerp(rough, sumRough / roughW, Math.min(1, roughW));

    this._mask = mask;
    this._pot = pot;
    this._temp = temp;
    this._moist = moist;
    this._peak = peak;
    this._rough = rough;
    this._ridge = clamp01(wB.snow * 0.72 + wB.highland * 0.65 + wB.glacier * 0.65 + mount * 0.6);
    this._terrace = clamp01(wB.desert * 0.45 + wB.badlands * 0.85 + volc * 0.45);
    this._dune = wB.desert;
    this._pool = wB.swamp;
  }

  /** Low-frequency patch noise (-1..1): where drifts of ground cover grow. */
  patchNoise(x: number, z: number): number {
    return this.patch.noise(x * 0.05 + 9.1, z * 0.05 - 4.4);
  }

  /**
   * Three octaves of noise (-1..1) from clump to leaf: on the map, ground that
   * carries plants is mottled with it so it reads as canopy at any zoom.
   */
  canopyNoise(x: number, z: number): number {
    return this.detail.noise(x * 0.21 + 5.3, z * 0.21 - 8.8) * 0.5 + this.detail.noise(x * 0.63 - 2.1, z * 0.63 + 4.4) * 0.3 + (1 - 2 * Math.abs(this.detail.noise(x * 1.7 + 7.7, z * 1.7 + 1.2))) * 0.2;
  }

  /** Two octaves of noise (-1..1) at the scale of a few paces: the ragged edge of the map's fog follows it. */
  edgeNoise(x: number, z: number): number {
    return this.patch.noise(x * 0.083 + 13.7, z * 0.083 - 6.1) * 0.65 + this.patch.noise(x * 0.237 - 4.4, z * 0.237 + 9.3) * 0.35;
  }

  /**
   * What a place will be like once its tile is opened — the mist hides it, but the
   * land and the climate are already decided. Used for the frontier tiles the AI
   * is asked to design.
   */
  outlook(x: number, z: number): { temp: number; moist: number; biome: BiomeId; land: boolean; peak: number } {
    this.sample(x, z, false);
    const land = this._pot > 0;
    // the sea is the sea, whatever the climate over it would grow on land
    return { temp: this._temp, moist: this._moist, biome: land ? this.biomeOf(this._wB) : 'ocean', land, peak: this._peak };
  }

  /** Temperature and moisture at a point (each 0..1), after whatever a steered tile adds. */
  climate(x: number, z: number, out: [number, number]): [number, number] {
    this.sample(x, z);
    out[0] = this._temp;
    out[1] = this._moist;
    return out;
  }

  /** The biome weights at a point, for a species niche. */
  weights(x: number, z: number, out: BiomeWeights): BiomeWeights {
    this.sample(x, z);
    const w = this._wB;
    out.snow = w.snow;
    out.desert = w.desert;
    out.swamp = w.swamp;
    out.forest = w.forest;
    out.meadow = w.meadow;
    out.volcanic = w.volcanic;
    out.taiga = w.taiga;
    out.jungle = w.jungle;
    out.badlands = w.badlands;
    out.tundra = w.tundra;
    out.highland = w.highland;
    out.glacier = w.glacier;
    return out;
  }

  /** Biome at a point: climate on land, the sea's own names in the water. */
  biomeAt(x: number, z: number): BiomeId {
    const h = this.height(x, z);
    this.sample(x, z); // a Blender height returns before the climate is sampled
    if (h < 0.3) return h > -1.2 ? 'beach' : 'ocean';
    return this.biomeOf(this._wB);
  }

  // ------------------------------------------------------------------ height

  setHydrology(
    h: {
      carve(x: number, z: number, rawH: number): number;
      sample(x: number, z: number): { inWater: number; bankWet: number; waterY: number; dist: number };
      isNearWaterfall?(x: number, z: number, pad?: number): boolean;
      readonly rivers?: readonly {
        readonly isTributary?: boolean;
        readonly hasEstuary?: boolean;
        readonly tarn?: {
          readonly x: number;
          readonly z: number;
          readonly radiusX: number;
          readonly radiusZ: number;
          readonly rot: number;
        };
        readonly nodes: readonly {
          readonly x: number;
          readonly z: number;
          readonly rawY: number;
          readonly waterY: number;
          readonly width: number;
        }[];
      }[];
      readonly waterfalls?: readonly {
        readonly topX: number;
        readonly topZ: number;
        readonly botX: number;
        readonly botZ: number;
        readonly poolRadius: number;
      }[];
    } | null,
  ) {
    this.hydrology = h;
  }

  getHydrology() {
    return this.hydrology;
  }

  setCaves(
    c: {
      shouldCutTriangle(cx: number, cz: number): boolean;
      isNearEntrance(x: number, z: number, pad?: number): boolean;
    } | null,
  ) {
    this.caves = c;
  }

  getCaves() {
    return this.caves;
  }

  /** Base height without river carving — used by `HydrologyField.plan()` to trace rivers cleanly. */
  rawHeight(x: number, z: number): number {
    return this.computeHeight(x, z, false);
  }

  /** Height in BU. Sea level is 0. */
  height(x: number, z: number): number {
    return this.computeHeight(x, z, true);
  }

  private computeHeight(x: number, z: number, applyHydrology: boolean): number {
    if (this.overrides.size) {
      const cx = Math.floor(x / CHUNK);
      const cz = Math.floor(z / CHUNK);
      const g = this.overrides.get(chunkKey(cx, cz));
      if (g) {
        const step = CHUNK / SUBDIV;
        const gx = (x - cx * CHUNK) / step;
        const gz = (z - cz * CHUNK) / step;
        const ix = Math.max(0, Math.min(SUBDIV - 1, Math.floor(gx)));
        const iz = Math.max(0, Math.min(SUBDIV - 1, Math.floor(gz)));
        const fx = Math.min(1, Math.max(0, gx - ix));
        const fz = Math.min(1, Math.max(0, gz - iz));
        const n = SUBDIV + 1;
        const h00 = g[iz * n + ix];
        const h10 = g[iz * n + ix + 1];
        const h01 = g[(iz + 1) * n + ix];
        const h11 = g[(iz + 1) * n + ix + 1];
        return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz);
      }
    }

    this.sample(x, z);
    const pot = this._pot;
    const n = this._n;
    const n2 = this.detail.noise(x * 0.042, z * 0.042) * 0.44 + this.detail.noise(x * 0.084, z * 0.084) * 0.16;
    // Sculpted smooth underwater seabed: sunlit coral shelf sloping gently into deep water
    // without random ocean bumps poking near sea level
    const reefShelf = this.hill.noise(x * 0.024 + 7.1, z * 0.024 - 4.3);
    const sandWaves = this.detail.noise(x * 0.07 - 2.4, z * 0.07 + 6.7) * 0.22;
    const seaD = smoothstep(0, 2.2, -pot);
    const shelfPlateau = -0.22 - 3.6 * smoothstep(0, 0.72, seaD) - 5.1 * smoothstep(0.45, 1.0, seaD);
    // Fade seabed noise cleanly to zero approaching the waterline so no bumps or sandbars ever poke above SEA
    const reefAmp = smoothstep(0.08, 0.50, seaD);
    const seaNoise = (reefShelf * (0.45 + 0.4 * seaD) + n2 * 0.24 + sandWaves) * reefAmp;
    const seaH = Math.min(-0.10, shelfPlateau + seaNoise);
    if (pot < -2.4) return -8.8 + reefShelf * 0.7 + n2 * 0.22 + sandWaves;

    const n1 = fbm(this.hill, x * 0.016 + 4.4, z * 0.016 - 2.8, 4);
    let h01 = n1 * 0.5 + 0.5;
    // knife-edge crests instead of round hills
    if (this._ridge > 0) {
      const r = Math.pow(clamp01((1 - Math.abs(n1)) * 1.3 - 0.14), 1.7);
      h01 = lerp(h01, r, this._ridge);
    }
    // stepped mesas: the hill is snapped onto a few wide terraces
    if (this._terrace > 0) {
      const k = 3.2;
      const q = h01 * k;
      const tq = (Math.floor(q) + smoothstep(0.55, 0.9, q - Math.floor(q))) / k;
      h01 = lerp(h01, tq, this._terrace);
    }
    // wind ripples across the dunes, warped so they are never parallel stripes
    let extra = 0;
    if (this._dune > 0) {
      const ph = (x * 0.82 + z * 0.57) * 0.6 + this.detail.noise(x * 0.03, z * 0.03) * 2.6;
      extra += this._dune * (0.5 + 0.5 * Math.sin(ph)) * 1.25;
    }
    let relief = this._peak * Math.pow(h01, 1.25) * 1.12 + n2 * (0.48 + this._rough * 1.25) + extra;
    // a fen sits peacefully just above tide line without sharp pinhole mud pits
    if (this._pool > 0) relief = lerp(relief, 1.05 + n1 * 0.85 + n2 * 0.35, this._pool);
    // volcanic ground heaps itself up into cones
    const v = this._wB.volcanic;
    if (v > 0.02) relief += v * v * (4.5 + 5 * Math.pow(h01, 2.2));
    // features of a steered tile (a volcano cone, a peak, a crater, a pond), faded in by its reach
    for (let i = 0; i < n; i++) {
      const t = this._tiles[i]!;
      const ft = t.feature;
      if (!ft) continue;
      const d = Math.hypot(x - ft.x, z - ft.z) / ft.r;
      if (d >= (ft.type === 'pond' ? 1.65 : 1.25)) continue;
      const w = this._w[i];
      if (ft.type === 'volcano') {
        const flank = Math.pow(smoothstep(1.25, 0.3, d), 1.15);
        const bowl = smoothstep(0.3, 0.1, d) * smoothstep(0.3, 0.24, d);
        relief += w * ft.h * (flank - 0.42 * bowl);
      } else if (ft.type === 'peak') {
        relief += w * ft.h * Math.pow(smoothstep(1.25, 0, d), 1.6);
      } else if (ft.type === 'crater') {
        relief += w * ft.h * (smoothstep(1.25, 0.55, d) - 1.35 * smoothstep(0.5, 0.15, d));
      } else if (ft.type === 'lake') {
        // Gentle terraced scenic rim surrounding the inland lake
        const rim = smoothstep(1.45, 1.02, d) * smoothstep(0.76, 1.02, d);
        relief += w * 2.2 * rim;
      } else {
        // Gentle scenic shallow pond with softly sloped grassy banks (never a dark crater pit)
        const ang = (t.key % 7) * 0.45 + 0.35;
        const cs = Math.cos(ang);
        const sn = Math.sin(ang);
        const lx = ((x - ft.x) * cs - (z - ft.z) * sn) / (ft.r * 1.35);
        const lz = ((x - ft.x) * sn + (z - ft.z) * cs) / (ft.r * 1.05);
        const organic = this.coast.noise(x * 0.045 + 2.3, z * 0.045 - 3.1) * 0.12;
        const dp = Math.hypot(lx, lz) + organic;
        if (dp < 1.2) {
          const bowl = smoothstep(1.15, 0.25, dp);
          relief -= w * (ft.h * 0.72 + 1.8) * bowl;
        }
      }
    }

    // the shore zone stays low and flat; the relief only climbs inland. The land
    // starts at the waterline with no step, so a beach runs smoothly into the water
    const landT = smoothstep(0, 0.38, pot);
    const inland = smoothstep(0.18, 1.02, pot);
    const shoreFine = smoothstep(0.14, 0.58, pot);
    const landH = 1.3 * landT + relief * inland + this.detail.noise(x * 0.09, z * 0.09) * 0.06 * shoreFine;
    let out = lerp(seaH, landH, smoothstep(-0.025, 0.04, pot));

    // Carve grand inland lakes cleanly below SEA with organic curved bays & walkable terraced banks
    for (let i = 0; i < n; i++) {
      const t = this._tiles[i]!;
      const ft = t.feature;
      if (!ft || ft.type !== 'lake') continue;
      const organic = this.coast.noise(x * 0.055 + 1.9, z * 0.055 - 4.3) * 0.12;
      const d = Math.hypot(x - ft.x, z - ft.z) / ft.r + organic;
      if (d >= 1.38) continue;
      if (d < 1.0) {
        // Smooth bowl dipping to -3.6m in center, rising gently to shoreline at d=0.96
        const basin = Math.pow(smoothstep(0.98, 0.12, d), 1.15);
        const lakeFloor = lerp(0.65, -ft.h, basin);
        const blend = smoothstep(1.02, 0.72, d);
        out = lerp(out, Math.min(out, lakeFloor), blend);
      } else {
        // Ensure a welcoming dry enclosing lakeside meadow rim around the entire basin
        const rimLift = smoothstep(1.38, 1.06, d) * smoothstep(0.95, 1.08, d);
        out = Math.max(out, lerp(out, 1.45 + rimLift * 1.15, Math.min(1, rimLift * 0.92 + 0.18)));
      }
    }

    // sand causeways: a low bank just above the tide, with a shallow shelf around
    // it, joining an otherwise unreachable tile to the walked one
    for (const br of this.bridges) {
      const dx = br.bx - br.ax;
      const dz = br.bz - br.az;
      const l2 = dx * dx + dz * dz || 1;
      let u = ((x - br.ax) * dx + (z - br.az) * dz) / l2;
      if (u < -0.12 || u > 1.12) continue;
      u = Math.max(0, Math.min(1, u));
      const d = Math.hypot(x - (br.ax + dx * u), z - (br.az + dz * u));
      const half = br.width * 0.5 * (1 + 0.22 * Math.sin(u * 7 + br.ax * 0.37));
      const reach = half + 4;
      if (d >= reach) continue;
      const across = 1 - smoothstep(half * 0.4, reach, d);
      out = smoothMax(out, lerp(-0.6, 1.2, across), 1.2);
    }

    // Explicit WorldClaw-style Terrain Stamps (peaks, basins, flattened plateaus, graded paths)
    if (
      (this.heightStamps.length || this.pathStamps.length) &&
      x >= this.stampBounds.minX &&
      x <= this.stampBounds.maxX &&
      z >= this.stampBounds.minZ &&
      z <= this.stampBounds.maxZ
    ) {
      let platW = 0;
      let platH = 0;
      let platMaxK = 0;
      for (let i = 0; i < this.heightStamps.length; i++) {
        const s = this.heightStamps[i];
        if (s.type === 'peak') {
          const d = Math.hypot(x - s.wx, z - s.wz);
          if (d < s.r) {
            const k = Math.pow(smoothstep(s.r, 0, d), 1.45);
            out = Math.max(out, lerp(out, s.h, k));
          }
        } else if (s.type === 'basin') {
          const d = Math.hypot(x - s.wx, z - s.wz);
          if (d < s.r) {
            const k = smoothstep(s.r, s.r * 0.22, d);
            const floor = SEA - s.depth * 0.65;
            out = lerp(out, Math.min(out, floor), k);
          }
        } else if (s.type === 'plateau') {
          const d = Math.hypot(x - s.wx, z - s.wz);
          if (d < s.outer) {
            const k = d <= s.r * 0.72 ? 1 : 1 - smoothstep(s.r * 0.72, s.outer, d);
            // Order-independent priority weighting: flat inner pad cores dominate over neighbor skirts
            const pw = k >= 0.999 ? 24 : k * k * k;
            platW += pw;
            platH += s.h * pw;
            if (k > platMaxK) platMaxK = k;
          }
        }
      }
      if (platW > 1e-6) {
        out = lerp(out, platH / platW, platMaxK);
      }
      if (this.pathStamps.length && out > 0.35) {
        const pf = this.pathFactor(x, z);
        if (pf > 0.01) {
          // Gently grade road crown to reduce jagged bumps along walkways
          out = lerp(out, Math.max(0.85, out - 0.14), pf * 0.55);
        }
      }
    }

    if (applyHydrology && this.hydrology && out > -1.5) {
      out = this.hydrology.carve(x, z, out);
    }
    return out;
  }

  /** Approximate slope 0..1 from finite differences — used for shading & placement. */
  slope(x: number, z: number): number {
    const d = 0.9;
    const hx = this.height(x + d, z) - this.height(x - d, z);
    const hz = this.height(x, z + d) - this.height(x, z - d);
    return Math.min(1, (Math.hypot(hx, hz) / (2 * d)) * 0.9);
  }

  normal(x: number, z: number, out?: [number, number, number]): [number, number, number] {
    const d = 0.7;
    const hx = this.height(x + d, z) - this.height(x - d, z);
    const hz = this.height(x, z + d) - this.height(x, z - d);
    const nx = -hx;
    const nz = -hz;
    const ny = 2 * d;
    const len = Math.hypot(nx, ny, nz) || 1;
    const o = out ?? [0, 0, 0];
    o[0] = nx / len;
    o[1] = ny / len;
    o[2] = nz / len;
    return o;
  }

  /** True when a position is walkable land above the tide line. */
  isLand(x: number, z: number, minH = 0.35): boolean {
    return this.height(x, z) >= minH;
  }

  // ------------------------------------------------------------------ colour

  private biomeColor(def: BiomeDef, h: number, slope: number, pn: number, fine: number, out: Float64Array) {
    const p = lin(def);
    if (h < 0.03) {
      mix3(p.shore, p.deep, clamp01(-h / 3.2), out);
    } else {
      const beachH = def.beachH;
      const band = h + pn * 0.9 + fine * 0.12;
      mix3(p.shore, p.low, smoothstep(beachH * 0.5, beachH * 1.5, band), out);
      const t1 = smoothstep(2.4, 5.2, band);
      if (t1 > 0) blend3(out, p.mid, t1);
      const t2 = smoothstep(6.4, 10.6, band);
      if (t2 > 0) blend3(out, p.high, t2);
      if (def.snowline < 50) {
        const ts = smoothstep(def.snowline - 0.5, def.snowline + 1.2, band);
        if (ts > 0) blend3(out, SNOW, ts);
      }
      const wet = 1 - smoothstep(0.06, 0.5, h);
      if (wet > 0) blend3(out, p.wet, wet * 0.8);
    }
    const rockT = smoothstep(0.5, 0.74, slope);
    if (rockT > 0) blend3(out, p.rock, rockT * 0.92);
  }

  /** Linear rgb of the ground surface at a point. */
  groundColor(x: number, z: number, h: number, ny: number, out: Float32Array): Float32Array {
    this.sample(x, z);
    const n = this._n;
    if (this._mask < 0.004) {
      // past every opened tile: bare sea floor
      const t = clamp01(-h / 5);
      out[0] = SEA_FLOOR[0] + (SEA_FLOOR_DEEP[0] - SEA_FLOOR[0]) * t;
      out[1] = SEA_FLOOR[1] + (SEA_FLOOR_DEEP[1] - SEA_FLOOR[1]) * t;
      out[2] = SEA_FLOOR[2] + (SEA_FLOOR_DEEP[2] - SEA_FLOOR[2]) * t;
      return out;
    }
    const slope = Math.sqrt(Math.max(0, 1 - ny * ny));
    const pn = this.patch.noise(x * 0.045 + 2.2, z * 0.045 - 1.3);
    const fine = this.patch.noise(x * 0.19 - 5.1, z * 0.19 + 3.7);
    const c = this._col;
    // each climate paints the ground its own way; the shares blend the results
    const w = this._wB;
    let r = 0;
    let g = 0;
    let b = 0;
    let ws = 0;
    const add = (def: BiomeDef, k: number) => {
      if (k <= 1e-4) return;
      this.biomeColor(def, h, slope, pn, fine, c);
      r += c[0] * k;
      g += c[1] * k;
      b += c[2] * k;
      ws += k;
    };
    // on the cold side the ground keeps the green of the pine country and whitens slowly
    const cold = w.snow;
    const white = cold * cold * (0.5 + 0.5 * cold);
    const green = 1 - cold;
    add(BIOMES.snow, white);
    add(BIOMES.glacier, w.glacier);
    add(BIOMES.tundra, w.tundra);
    add(BIOMES.highland, w.highland);
    add(BIOMES.jungle, w.jungle);
    add(BIOMES.badlands, w.badlands);
    add(BIOMES.desert, w.desert);
    add(BIOMES.swamp, w.swamp);
    add(BIOMES.forest, w.forest + cold * green * 0.62);
    add(BIOMES.meadow, w.meadow + cold * green * 0.38);
    if (ws > 1e-9) {
      r /= ws;
      g /= ws;
      b /= ws;
    }
    if (w.volcanic > 0.004) {
      this.biomeColor(BIOMES.volcanic, h, slope, pn, fine, c);
      r = lerp(r, c[0], w.volcanic);
      g = lerp(g, c[1], w.volcanic);
      b = lerp(b, c[2], w.volcanic);
    }
    // Underwater seabed palette: luminous turquoise sand ripples in shallows, rich oceanic stone deeper down
    if (h < -0.1) {
      const subT = clamp01(-h / 7.5);
      const ripple = 0.5 + 0.5 * Math.sin(x * 0.48 + z * 0.32 + pn * 3.1);
      const sr = lerp(SEA_FLOOR[0], SEA_FLOOR_DEEP[0], subT) * (0.94 + ripple * 0.14);
      const sg = lerp(SEA_FLOOR[1], SEA_FLOOR_DEEP[1], subT) * (0.95 + ripple * 0.14);
      const sb = lerp(SEA_FLOOR[2], SEA_FLOOR_DEEP[2], subT) * (0.96 + ripple * 0.12);
      const mixSea = smoothstep(-0.1, -1.8, h);
      r = lerp(r, sr, mixSea);
      g = lerp(g, sg, mixSea);
      b = lerp(b, sb, mixSea);
    }
    // snow caps: high ground stays white wherever the year is cool
    const cap = smoothstep(0.66, 0.4, this._temp);
    if (cap > 0.01) {
      const ts = smoothstep(11.5, 14.5, h + pn * 0.8) * cap;
      if (ts > 0) {
        r = lerp(r, SNOW[0], ts);
        g = lerp(g, SNOW[1], ts);
        b = lerp(b, SNOW[2], ts);
      }
    }
    // the hue a card asked for, over the core of its tile
    for (let i = 0; i < n; i++) {
      const t = this._tiles[i]!;
      const k = this._w[i] * 0.5;
      if (k < 0.01) continue;
      r *= lerp(1, t.tint[0], k);
      g *= lerp(1, t.tint[1], k);
      b *= lerp(1, t.tint[2], k);
    }
    if (this.hydrology && h > -1.0) {
      const hs = this.hydrology.sample(x, z);
      if (hs.bankWet > 0.02) {
        // Warm damp mossy-sand bank rim grading into a natural pebbled river sandbed beneath clear water
        const rimK = hs.bankWet * (1 - hs.inWater * 0.85) * 0.48;
        const pebbleTone = 0.90 + fine * 0.14;
        r = lerp(r, 0.24 * pebbleTone, rimK);
        g = lerp(g, 0.30 * pebbleTone, rimK);
        b = lerp(b, 0.20 * pebbleTone, rimK);
        if (hs.inWater > 0.04) {
          const bedK = smoothstep(0.04, 0.72, hs.inWater) * 0.86;
          // Sun-dappled river sand & smooth cool slate gravel visible through translucent water
          const gravelMix = clamp01(0.5 + this.detail.noise(x * 0.55 + 3.1, z * 0.55 - 2.7) * 0.65);
          const br = lerp(0.19, 0.34, gravelMix) * pebbleTone;
          const bg = lerp(0.22, 0.33, gravelMix) * pebbleTone;
          const bb = lerp(0.24, 0.28, gravelMix) * pebbleTone;
          r = lerp(r, br, bedK);
          g = lerp(g, bg, bedK);
          b = lerp(b, bb, bedK);
        }
      }
    }
    if (this.pathStamps.length && h > 0.25) {
      const pf = this.pathFactor(x, z);
      if (pf > 0.02) {
        const pebble = 0.94 + fine * 0.1;
        const edgeMix = smoothstep(0.1, 0.72, pf);
        const pr = lerp(PATH_EDGE[0], PATH_GRAVEL[0], edgeMix) * pebble;
        const pg = lerp(PATH_EDGE[1], PATH_GRAVEL[1], edgeMix) * pebble;
        const pb = lerp(PATH_EDGE[2], PATH_GRAVEL[2], edgeMix) * pebble;
        r = lerp(r, pr, pf * 0.88);
        g = lerp(g, pg, pf * 0.88);
        b = lerp(b, pb, pf * 0.88);
      }
    }
    const k = 1 + fine * 0.045;
    out[0] = r * k;
    out[1] = g * k;
    out[2] = b * k;
    return out;
  }

  /** Linear rgb for the map: full 13-biome climate blend matching the 3D terrain, plus depth-graded water. */
  mapColor(x: number, z: number, h: number, out: Float32Array): Float32Array {
    this.sample(x, z);
    const c = this._col;
    if (h < 0.02) {
      const shallow = clamp01(1 + h / 1.8);
      mix3(MAP_SHORE, MAP_SHALLOW, smoothstep(0, 1, shallow), c);
      const deep = h < 0 ? clamp01(Math.pow(-h / 7.5, 0.72)) : 0;
      c[0] = lerp(c[0], MAP_DEEP[0], deep);
      c[1] = lerp(c[1], MAP_DEEP[1], deep);
      c[2] = lerp(c[2], MAP_DEEP[2], deep);
      out[0] = c[0];
      out[1] = c[1];
      out[2] = c[2];
      return out;
    }
    const w = this._wB;
    let r = 0;
    let g = 0;
    let b = 0;
    let ws = 0;
    const hi = clamp01((h - 1) / 10);
    const shoreT = smoothstep(0.2, 1.0, h);
    const add = (id: BiomeId, k: number) => {
      if (k <= 1e-4) return;
      const def = BIOMES[id];
      const p = lin(def);
      mix3(p.mapLow, p.mapHigh, hi, c);
      if (def.snowline < 50) {
        const ts = smoothstep(def.snowline - 0.5, def.snowline + 1.2, h);
        if (ts > 0) blend3(c, SNOW, ts);
      }
      const sr = lerp(p.mapShore[0], c[0], shoreT);
      const sg = lerp(p.mapShore[1], c[1], shoreT);
      const sb = lerp(p.mapShore[2], c[2], shoreT);
      r += sr * k;
      g += sg * k;
      b += sb * k;
      ws += k;
    };
    const cold = w.snow;
    const white = cold * cold * (0.5 + 0.5 * cold);
    add('snow', white);
    add('glacier', w.glacier);
    add('tundra', w.tundra);
    add('highland', w.highland);
    add('jungle', w.jungle);
    add('badlands', w.badlands);
    add('desert', w.desert);
    add('swamp', w.swamp);
    add('forest', w.forest + cold * (1 - cold) * 0.62);
    add('meadow', w.meadow + cold * (1 - cold) * 0.38);
    if (ws > 1e-9) {
      r /= ws;
      g /= ws;
      b /= ws;
    }
    if (w.volcanic > 0.004) {
      const p = lin(BIOMES.volcanic);
      mix3(p.mapLow, p.mapHigh, hi, c);
      r = lerp(r, c[0], w.volcanic);
      g = lerp(g, c[1], w.volcanic);
      b = lerp(b, c[2], w.volcanic);
    }
    const cap = smoothstep(0.66, 0.4, this._temp);
    if (cap > 0.01) {
      const ts = smoothstep(11.5, 14.5, h) * cap;
      r = lerp(r, SNOW[0], ts);
      g = lerp(g, SNOW[1], ts);
      b = lerp(b, SNOW[2], ts);
    }
    if (this.pathStamps.length && h > 0.25) {
      const pf = this.pathFactor(x, z);
      if (pf > 0.18) {
        const pk = smoothstep(0.18, 0.74, pf) * 0.44;
        r = lerp(r, PATH_GRAVEL[0], pk);
        g = lerp(g, PATH_GRAVEL[1], pk);
        b = lerp(b, PATH_GRAVEL[2], pk);
      }
    }
    out[0] = r;
    out[1] = g;
    out[2] = b;
    return out;
  }

  /** HUD region name at a position: a card's name inside its tile, else the climate's. */
  regionName(x: number, z: number): string {
    const h = this.height(x, z);
    if (h < 0.3) {
      this.sample(x, z);
      return this._temp > 0.45 ? '碧礁浅海' : '寒雾海';
    }
    for (let i = 0; i < this._n; i++) {
      const t = this._tiles[i]!;
      if (this._w[i] > 0.5 && t.spec.name?.trim()) return t.spec.name.trim();
    }
    return BIOMES[this.biomeOf(this._wB)].label;
  }

  // ------------------------------------------------------------------ frontier

  /** Ungenerated tiles that share an edge with a generated one. */
  frontier(): FrontierTile[] {
    if (this._frontier) return this._frontier;
    const map = new Map<number, FrontierTile>();
    for (const t of this.tiles.values()) {
      const sides: [number, number][] = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dz] of sides) {
        const nx = t.x + dx;
        const nz = t.z + dz;
        const k = tileKey(nx, nz);
        if (this.tiles.has(k)) continue;
        let f = map.get(k);
        if (!f) {
          f = { key: k, x: nx, z: nz, touches: [] };
          map.set(k, f);
        }
        f.touches.push({ x: t.x, z: t.z, midX: (t.x + nx) * 0.5 * TILE, midZ: (t.z + nz) * 0.5 * TILE });
      }
    }
    this._frontier = [...map.values()];
    return this._frontier;
  }

  // ------------------------------------------------------------------ persistence

  toJSON(): SavedWorld {
    return { v: 4, seed: this.settings.seed, tiles: this.list().map((t) => t.spec) };
  }

  load(saved: SavedWorld | null | undefined): number {
    if (!saved || saved.v !== 4 || saved.seed !== this.settings.seed || !Array.isArray(saved.tiles)) return 0;
    this.clear();
    let n = 0;
    for (const s of saved.tiles) {
      if (!s || typeof s.x !== 'number' || typeof s.z !== 'number') continue;
      this.addTile(s, false);
      n++;
    }
    this.touch();
    return n;
  }
}

/** Soft maximum: like max() away from a tie, but rounds the crest where two landmasses meet. */
function smoothMax(a: number, b: number, k: number): number {
  const d = Math.abs(a - b);
  const h = Math.max(0, 1 - d / k);
  return Math.max(a, b) + (h * h * k) / 4;
}

/** Rectangle (in BU) covered by the generated tiles, plus a margin. */
export function tileBounds(tiles: TileState[], margin = 0): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const t of tiles) {
    minX = Math.min(minX, t.x);
    maxX = Math.max(maxX, t.x);
    minZ = Math.min(minZ, t.z);
    maxZ = Math.max(maxZ, t.z);
  }
  if (!tiles.length) return { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
  const h = TILE * 0.5 + margin;
  return { minX: minX * TILE - h, maxX: maxX * TILE + h, minZ: minZ * TILE - h, maxZ: maxZ * TILE + h };
}

// --------------------------------------------------------------------------- reachability

/**
 * Flood-fills walkable ground (above the tide line) from a start point on a 2 BU
 * grid and reports which tiles contain reached cells. Cheap enough to run after
 * every generated region.
 */
export function reachableTiles(field: IslandField, sx: number, sz: number): { tiles: Set<number>; cells: Float32Array } {
  const b = tileBounds(field.list(), 4);
  const step = 2;
  const W = Math.ceil((b.maxX - b.minX) / step) + 1;
  const H = Math.ceil((b.maxZ - b.minZ) / step) + 1;
  const h = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) h[j * W + i] = field.height(b.minX + i * step, b.minZ + j * step);
  const seen = new Uint8Array(W * H);
  const cells: number[] = [];
  const i0 = Math.max(0, Math.min(W - 1, Math.round((sx - b.minX) / step)));
  const j0 = Math.max(0, Math.min(H - 1, Math.round((sz - b.minZ) / step)));
  // start from the nearest dry cell to the player
  let start = -1;
  for (let r = 0; r < 8 && start < 0; r++) {
    for (let dj = -r; dj <= r && start < 0; dj++) {
      for (let di = -r; di <= r && start < 0; di++) {
        const i = i0 + di;
        const j = j0 + dj;
        if (i < 0 || j < 0 || i >= W || j >= H) continue;
        if (h[j * W + i] > 0.34) start = j * W + i;
      }
    }
  }
  const tiles = new Set<number>();
  const stack = start >= 0 ? [start] : [];
  while (stack.length) {
    const c = stack.pop() as number;
    if (seen[c]) continue;
    seen[c] = 1;
    const i = c % W;
    const j = (c - i) / W;
    const x = b.minX + i * step;
    const z = b.minZ + j * step;
    cells.push(x, z);
    const t = field.get(...tileOf(x, z));
    if (t) tiles.add(t.key);
    for (const [di, dj] of NEIGHBOURS) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const n = nj * W + ni;
      if (!seen[n] && h[n] > 0.34) stack.push(n);
    }
  }
  return { tiles, cells: new Float32Array(cells) };
}

const NEIGHBOURS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/**
 * Makes sure every generated tile can be entered on foot from the start point:
 * any tile the flood fill never reaches is joined to the nearest reached ground
 * with a sand causeway. Returns how many causeways were added.
 */
export function connectTiles(field: IslandField, sx: number, sz: number): number {
  let added = 0;
  for (let pass = 0; pass < 3; pass++) {
    const reach = reachableTiles(field, sx, sz);
    const missing = field.list().filter((t) => !reach.tiles.has(t.key));
    if (!missing.length) break;
    for (const t of missing) {
      const cx = t.x * TILE;
      const cz = t.z * TILE;
      // the reached cell closest to the tile centre is where the causeway starts
      let bx = sx;
      let bz = sz;
      let best = Infinity;
      for (let k = 0; k + 1 < reach.cells.length; k += 2) {
        const d = Math.hypot(reach.cells[k] - cx, reach.cells[k + 1] - cz);
        if (d < best) {
          best = d;
          bx = reach.cells[k];
          bz = reach.cells[k + 1];
        }
      }
      // Only auto-bridge adjacent tiles; remote open-sea islands created over water
      // remain authentic islands reachable by swimming!
      if (best > TILE * 1.15) continue;
      const dx = cx - bx;
      const dz = cz - bz;
      const len = Math.hypot(dx, dz) || 1;
      // run from the shore the player can already stand on into the middle of the tile
      const ex = cx - (dx / len) * 9;
      const ez = cz - (dz / len) * 9;
      field.addTile({ ...t.spec, bridge: { ax: bx - (dx / len) * 3, az: bz - (dz / len) * 3, bx: ex, bz: ez } });
      added++;
    }
    field.touch();
  }
  return added;
}
