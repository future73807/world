/**
 * Layered Region Creation Engine:
 *
 * Layer 1 — Terrain & Landform:
 *   Decides biome, landmass height/extent, peak, roughness, and geological feature
 *   strictly honoring the user's description (even when creating over open ocean!).
 *
 * Layer 2 — Catalog Prefab Composition:
 *   Selects matching trees, rocks, flora, wildlife, and landmarks from the 156-model
 *   prefab library with appropriate density and placement heights.
 *
 * Layer 3 — Custom Missing 3D Model Synthesis:
 *   Whenever the user asks for structures/props absent from the catalog (e.g.,
 *   lighthouse, windmill, castle, shrine/torii, pagoda, house, bridge, pirate ship,
 *   lantern, statue, crystal tower, giant treehouse), generates detailed multi-part
 *   3D recipes and builds real `.glb` files via the self-contained built-in 3D CLI!
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ai from './ai.mjs';
import * as blender from './blender.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PREFABS_JSON = path.join(ROOT, 'app', 'public', 'models', 'prefabs.json');

export const BIOMES = [
  'meadow', 'forest', 'jungle', 'highland', 'snow', 'glacier', 'tundra',
  'desert', 'badlands', 'swamp', 'volcanic', 'beach', 'ocean',
];

const BIOME_LABEL = {
  meadow: '风息草甸',
  forest: '苍郁林地',
  jungle: '藤蔓雨林',
  highland: '裂风高地',
  snow: '霜脊雪原',
  glacier: '裂冰原',
  tundra: '苔原冻土',
  desert: '鸣沙荒漠',
  badlands: '赤色恶地',
  swamp: '沉雾泽地',
  volcanic: '余烬火山',
  beach: '潮白沙岸',
  ocean: '碧礁浅海',
};

export const WATER_STYLES = ['normal', 'rainbow', 'emerald', 'rose', 'celestial', 'amber', 'crystal'];

const BIOME_KEYWORDS = [
  { biome: 'volcanic', re: /火山|岩浆|熔岩|黑曜|余烬|焦土|volcan|lava|magma|obsidian/i, feature: 'volcano', peak: 14, rough: 0.68 },
  { biome: 'glacier', re: /冰川|冰原|极地|寒冰|冰峰|glacier|iceberg|frozen/i, feature: 'peak', peak: 13, rough: 0.62 },
  { biome: 'snow', re: /雪山|雪原|雪地|冬|寒|霜|白雪|snow|winter|alpine/i, feature: 'peak', peak: 14, rough: 0.56 },
  { biome: 'tundra', re: /苔原|冻土|凛风|tundra/i, feature: 'none', peak: 7, rough: 0.42 },
  { biome: 'badlands', re: /恶地|红岩|峡谷|丹霞|赤岩|mesa|badland|canyon/i, feature: 'none', peak: 10, rough: 0.64 },
  { biome: 'desert', re: /沙漠|荒漠|沙丘|绿洲|金字塔|仙人掌|desert|dune|oasis|pyramid/i, feature: 'none', peak: 7, rough: 0.34 },
  { biome: 'swamp', re: /沼泽|湿地|泽地|芦苇|蘑菇|swamp|marsh|bog|mushroom/i, feature: 'pond', peak: 2.8, rough: 0.32 },
  { biome: 'jungle', re: /雨林|丛林|热带|藤蔓|竹林|竹|jungle|rainforest|bamboo|tropical/i, feature: 'none', peak: 10, rough: 0.5 },
  { biome: 'highland', re: /山峰|高山|峭壁|悬崖|高地|峰|峡|山脉|peak|mountain|cliff|highland/i, feature: 'peak', peak: 15, rough: 0.6 },
  { biome: 'beach', re: /沙滩|海滩|椰|海湾|度假|港口|码头|beach|coast|palm|harbor|bay/i, feature: 'none', peak: 3.5, rough: 0.24 },
  { biome: 'ocean', re: /珊瑚礁|浅海|海底|礁石|coral|reef|atoll/i, feature: 'none', peak: 2.0, rough: 0.25, land: 0.28 },
  { biome: 'forest', re: /森林|树林|密林|林地|樱花|枫|松|树|林|forest|woods|sakura|cherry|maple|pine/i, feature: 'none', peak: 8.5, rough: 0.42 },
  { biome: 'meadow', re: /湖泊|大湖|彩虹湖|天池|彩池|温泉|湖|池塘|草原|草甸|花海|花田|牧场|村庄|小镇|农场|田野|lake|lagoon|spring|meadow|plains|flower|village|farm|island|岛/i, feature: 'none', peak: 5.5, rough: 0.3 },
];

/** Recognizes custom architectural/fantasy subjects not in the 156 natural prefabs. */
const CUSTOM_SUBJECTS = [
  {
    id: 'ai_lighthouse',
    name: '海角灯塔',
    re: /灯塔|lighthouse/i,
    n: 1,
    landmark: true,
    parts: [
      { type: 'lighthouse', at: [0, 0, 0], r: 1.7, h: 9.2, color: '#f6f2e8', color2: '#d9483b' },
      { type: 'house', at: [2.8, 0, 0.8], w: 2.6, d: 2.4, h: 2.1, color: '#f2eadc', color2: '#c94c38' },
    ],
  },
  {
    id: 'ai_windmill',
    name: '田园风车',
    re: /风车|磨坊|windmill/i,
    n: 2,
    landmark: true,
    parts: [{ type: 'windmill', at: [0, 0, 0], r: 1.8, h: 6.8, color: '#f3ede0', color2: '#b85337' }],
  },
  {
    id: 'ai_castle',
    name: '古堡要塞',
    re: /城堡|古堡|宫殿|堡垒|要塞|castle|palace|fortress/i,
    n: 1,
    landmark: true,
    parts: [{ type: 'castle', at: [0, 0, 0], r: 3.1, h: 8.6, color: '#d7d5ce', color2: '#3f6294' }],
  },
  {
    id: 'ai_pagoda',
    name: '飞檐古塔',
    re: /宝塔|古塔|亭台|佛塔|塔|pagoda|tower|pavilion/i,
    n: 1,
    landmark: true,
    parts: [{ type: 'pagoda', at: [0, 0, 0], r: 2.5, h: 8.4, color: '#f0e8d8', color2: '#bd3a2e' }],
  },
  {
    id: 'ai_torii',
    name: '朱红鸟居',
    re: /神社|鸟居|神庙|祭坛|神殿|torii|shrine|temple/i,
    n: 2,
    landmark: true,
    parts: [
      { type: 'torii', at: [0, 0, 0], w: 4.4, h: 4.8, color: '#d8382c', color2: '#2d282c' },
      { type: 'lantern', at: [-2.4, 0, 1.2], h: 2.1, color: '#8e8c84', color2: '#ffe285' },
      { type: 'lantern', at: [2.4, 0, 1.2], h: 2.1, color: '#8e8c84', color2: '#ffe285' },
    ],
  },
  {
    id: 'ai_cottage',
    name: '林间木屋',
    re: /小屋|木屋|村庄|村落|小镇|房子|农舍|民宿|house|cottage|cabin|village/i,
    n: 4,
    landmark: false,
    parts: [{ type: 'house', at: [0, 0, 0], w: 3.8, d: 3.2, h: 2.7, color: '#f3ebdc', color2: '#c4523c' }],
  },
  {
    id: 'ai_lantern',
    name: '石灯笼',
    re: /灯笼|路灯|明灯|火炬|lantern|lamp/i,
    n: 6,
    landmark: false,
    parts: [{ type: 'lantern', at: [0, 0, 0], h: 2.3, color: '#8d8c86', color2: '#ffe48a' }],
  },
  {
    id: 'ai_ship',
    name: '帆船',
    re: /海盗船|帆船|沉船|大船|船|ship|galleon|pirate/i,
    n: 1,
    landmark: true,
    parts: [{ type: 'ship', at: [0, 0, 0], w: 6.4, h: 5.4, color: '#6b452c', color2: '#f5efe2' }],
  },
  {
    id: 'ai_statue',
    name: '石像雕塑',
    re: /雕像|石像|巨像|纪念碑|statue|monument/i,
    n: 1,
    landmark: true,
    parts: [{ type: 'statue', at: [0, 0, 0], h: 5.2, color: '#c8cac2' }],
  },
  {
    id: 'ai_bridge',
    name: '拱桥',
    re: /桥|拱桥|石桥|bridge/i,
    n: 1,
    landmark: true,
    parts: [{ type: 'bridge', at: [0, 0, 0], span: 6.0, h: 2.4, thick: 0.72, color: '#b4afa4' }],
  },
  {
    id: 'ai_crystal_tower',
    name: '晶辉尖塔',
    re: /水晶塔|魔法塔|星塔|尖塔|crystal\s*tower|wizard\s*tower|spire/i,
    n: 1,
    landmark: true,
    parts: [
      { type: 'cylinder', at: [0, 0, 0], r0: 2.1, r1: 1.5, h: 1.4, color: '#d4dce6', color2: '#b7c7da' },
      { type: 'crystal', at: [0, 1.3, 0], r: 0.72, h: 7.4, count: 6, color: '#84e4ff', glow: true },
      { type: 'torus', at: [0, 5.2, 0], r: 1.85, tube: 0.14, color: '#e6c878', glow: true },
    ],
  },
  {
    id: 'ai_gazebo',
    name: '观景凉亭',
    re: /凉亭|亭子|茶室|水榭|gazebo/i,
    n: 1,
    landmark: true,
    parts: [
      { type: 'cylinder', at: [0, 0, 0], r0: 2.6, r1: 2.4, h: 0.45, color: '#c4beb2' },
      { type: 'pillar', at: [-1.6, 0.4, -1.6], r: 0.16, h: 3.1, color: '#a83b2e' },
      { type: 'pillar', at: [1.6, 0.4, -1.6], r: 0.16, h: 3.1, color: '#a83b2e' },
      { type: 'pillar', at: [-1.6, 0.4, 1.6], r: 0.16, h: 3.1, color: '#a83b2e' },
      { type: 'pillar', at: [1.6, 0.4, 1.6], r: 0.16, h: 3.1, color: '#a83b2e' },
      { type: 'cone', at: [0, 3.35, 0], r: 3.3, h: 1.8, sides: 6, color: '#395566', color2: '#4d7084' },
      { type: 'lantern', at: [0, 2.3, 0], h: 0.9, color: '#d8b454', color2: '#ffe99a' },
    ],
  },
  {
    id: 'ai_rainbow_arch',
    name: '七彩光虹拱',
    re: /彩虹|七彩|五彩|霓虹|极光|rainbow|prismatic/i,
    n: 1,
    landmark: true,
    target_height: 11.5,
    parts: [
      { type: 'rainbow', at: [0, 0, 0], span: 22.0, h: 11.0, thick: 0.46 },
    ],
  },
  {
    id: 'ai_prism_cluster',
    name: '虹彩晶簇',
    re: /彩虹|七彩|五彩|极光|prism|rainbow/i,
    n: 7,
    landmark: false,
    target_height: 3.6,
    parts: [
      { type: 'prism', at: [0, 0, 0], r: 0.65, h: 3.6 },
    ],
  },
];

/**
 * Pure auto-area-sizing analyzer: determines how many 56m x 56m tiles (1-4)
 * a user's prompt naturally needs so grand lakes, mountain ranges, forests,
 * and villages are never cramped into a tiny single tile.
 */
export function analyzeRegionScale(wish) {
  const text = String(wish || '').trim();
  if (!text) return { extent: 1, why: '单格精致岛屿' };
  if (/连绵|山脉|大陆|广袤|巨型|超大|浩瀚|无尽|王国|群岛|沙漠群|雪山群|大草原|grand|vast|mega|continent|mountain\s*range|archipelago/i.test(text)) {
    return { extent: 4, why: '宏大地貌自动展开 4 格（2×2 板块）' };
  }
  if (/湖泊|大湖|彩虹湖|翡翠湖|玫瑰湖|天池|山谷|峡谷|大森林|原始森林|大雪山|火山岛|城堡|花海|群峰|lake|valley|canyon|castle|volcano|forest/i.test(text)) {
    return { extent: 3, why: '宽阔湖盆与环岸景观自动规划 3 格区域' };
  }
  if (/湖|池|温泉|彩池|村|镇|林|樱花|枫|竹|花园|绿洲|海湾|码头|港口|森林|草原|雪山|沙漠|沼泽|雨林|pond|spring|village|grove|oasis|bay/i.test(text)) {
    return { extent: 2, why: '完整地貌与环绕岸线自动规划 2 格区域' };
  }
  return { extent: 1, why: '精致聚焦景观规划 1 格岛屿' };
}

export function loadCatalog(genDir) {
  const base = JSON.parse(fs.readFileSync(PREFABS_JSON, 'utf8')).models || {};
  const extra = {};
  if (genDir) {
    const p = path.join(genDir, 'models.json');
    if (fs.existsSync(p)) {
      try {
        Object.assign(extra, JSON.parse(fs.readFileSync(p, 'utf8')).models || {});
      } catch { /* ignore */ }
    }
  }
  return { base, extra, all: { ...base, ...extra } };
}

function summarizeCatalog(base) {
  const groups = new Map();
  for (const [id, m] of Object.entries(base)) {
    const k = m.kind || 'other';
    if (!groups.has(k)) groups.set(k, []);
    const label = m.label || m.name || id;
    groups.get(k).push(`${id}(${label})`);
  }
  const lines = [];
  for (const [k, arr] of groups) lines.push(`- ${k}: ${arr.slice(0, 36).join(', ')}`);
  return lines.join('\n');
}

const PART_DOC = `每个自定义 3D 模型由 parts 数组组成，支持以下几何部件（均为真实可生成的 3D 模型部件）：
奇幻与景观奇观：
- rainbow: { type:"rainbow", at:[0,0,0], span:22, h:11, thick:0.46 }（七彩发光彩虹桥/天虹拱，横跨湖面与岸线）
- prism: { type:"prism", at:[0,0,0], r:0.65, h:3.6 }（七彩发光棱镜水晶簇）
建筑与人造物：
- house/cottage: { type:"house", at:[x,y,z], w, d, h, color:"#hex", color2:"#屋顶hex" }
- lighthouse/tower: { type:"lighthouse", at:[x,y,z], r, h, color:"#hex", color2:"#条纹hex" }
- windmill: { type:"windmill", at:[x,y,z], r, h, color:"#墙hex", color2:"#顶hex" }
- castle: { type:"castle", at:[x,y,z], r, h, color:"#石墙hex", color2:"#尖顶hex" }
- pagoda: { type:"pagoda", at:[x,y,z], r, h, color:"#墙hex", color2:"#飞檐hex" }
- torii/shrine: { type:"torii", at:[x,y,z], w, h, color:"#朱红hex", color2:"#黑木hex" }
- lantern: { type:"lantern", at:[x,y,z], h, color:"#石hex", color2:"#光hex" }
- ship: { type:"ship", at:[x,y,z], w, h, color:"#船身hex", color2:"#风帆hex" }
- statue: { type:"statue", at:[x,y,z], h, color:"#石hex" }
- bridge/arch: { type:"bridge", at:[x,y,z], span, h, thick, color:"#hex" }
基础几何与自然物：
- box / cylinder / cone / dome / torus / rock / crystal / tree / pine / palm / mushroom / bush / cactus / coral
字段：at:[x,y,z], r, h, w, d, color:"#hex", color2:"#hex", glow:true(可选发光)`;

/**
 * Layer 1 prompt: Terrain, Landform & Auto Area-Size Analysis.
 */
function terrainPrompt(payload) {
  const wish = (payload.wish || '').trim();
  const c = payload.climate || {};
  return {
    system: `你是奇幻开放世界游戏《浮雾群岛》的【第1层：地形与空间规模规划师】。
你必须严格忠实于玩家的描述词，绝不能忽略关键词，也不能擅自生成空白海洋！
1. 【自动分析区域大小 extent（1~4 格，每格约 56m×56m）】：
   - 1 格：小型孤岛、灯塔礁、单座凉亭/木屋。
   - 2 格：村庄、樱花林、竹林、海湾、小型温泉池。
   - 3 格：宽阔湖泊（如彩虹湖泊/翡翠湖/天池，需宽广湖盆+环湖花岸）、大森林、火山岛、大型古堡、峡谷花海。
   - 4 格：连绵山脉、大型群岛、广袤草原/沙漠、宏大王国板块。
   并在 extent_why 中用一句简短中文说明为何选择该规模。
2. 【湖泊与特殊水体】：
   - 只要玩家提到湖泊/大湖/天池/彩池/温泉，feature 必须设为 "lake"，land 设为 0.88~0.94（确保环湖陆地完整包围湖盆），lake_radius 设为 16~24。
   - 水体特效 water_style 可选："normal" | "rainbow"(彩虹/七彩湖泊流动彩虹水面) | "emerald"(翡翠碧绿湖) | "rose"(粉色玫瑰湖) | "celestial"(星光蓝眼泪湖) | "amber"(金色温泉) | "crystal"(琉璃水晶湖)。
3. 可用生物群系(biome)：${BIOMES.join(', ')}。
   可用地貌特征(feature)："none", "volcano"(火山口熔岩), "peak"(陡峭山峰), "crater"(环形坑), "pond"(小池塘), "lake"(宽阔内陆湖泊)。

输出严格 JSON（不要输出多余文字）：
{
  "name": "2-6字优美中文地名",
  "biome": "上述13个biome之一，严格匹配玩家描述",
  "land": 0.0到1.0的数字（陆地、湖泊、森林、雪山、火山、建筑均须设为 0.82~0.95；仅明确要求珊瑚礁/浅海时设为 0.25~0.35）,
  "peak": 2到18（山峰/火山/雪山设12~18，湖泊设3.5~6.5，森林/草原设5~9）,
  "rough": 0.2到0.85（湖泊设0.24~0.36保持温柔湖岸）,
  "extent": 1到4的整数,
  "extent_why": "简短说明区域大小规划理由",
  "feature": "none"|"volcano"|"peak"|"crater"|"pond"|"lake",
  "water_style": "normal"|"rainbow"|"emerald"|"rose"|"celestial"|"amber"|"crystal",
  "water_color": "#rrggbb 可选湖水主色调",
  "lake_radius": 14到25（仅 feature=="lake" 时填写）,
  "accent": "#rrggbb 主题强调色",
  "plan_summary": "一句话概括地形、水体与规模设计"
}`,
    user: JSON.stringify({
      player_wish: wish || '顺应周围气候自然浮现一座美丽岛屿',
      target_tile: payload.tile,
      natural_climate: c,
      neighbours: (payload.context?.neighbours || []).slice(0, 6).map((n) => ({ rel: n.rel, biome: n.biome, name: n.name })),
    }),
  };
}

/**
 * Layer 2 + Layer 3 prompt: Prop selection from catalog + custom 3D model synthesis for anything missing.
 */
function propsAndModelsPrompt(payload, terrain, catalog) {
  const wish = (payload.wish || '').trim();
  return {
    system: `你是《浮雾群岛》的【第2层布景师 + 第3层 3D 建模师】。
地形已经确定为：${terrain.name}（群系 ${terrain.biome}，规模 ${terrain.extent} 格，陆地 ${terrain.land}，山高 ${terrain.peak}，特征 ${terrain.feature}，水体特效 ${terrain.waterStyle || 'normal'}）。

请严格根据玩家描述词完成两件事：
1. 【第2层：已有模型布景 props】：从下方 156 个现成模型库中挑选 5~10 种最契合描述词的模型（例如彩虹湖泊配 cc0_flower_a、cc0_flower_b、cc0_cherry、cc0_willow_a、cc0_lotus(water:true)、cc0_crystal_a、cc0_crystal_d；雪山配 cc0_pine_snow；火山配 landmark_vent；沙漠配 desert_cactus_a 等），设置合理数量 n（树5-22，石4-15，草花40-150，地标1）。
2. 【第3层：缺失自定义 3D 模型 new_models】：凡是玩家描述中现有模型库里【没有】的核心奇观或建筑（例如彩虹湖泊的七彩发光彩虹拱 type:"rainbow" 与虹彩晶簇 type:"prism"，或灯塔、风车、城堡、木屋、鸟居、宝塔、石灯笼、帆船、拱桥、雕像、水晶塔等），你【必须】在 new_models 中用多部件配方创造 1~3 个专属 3D 模型（系统会调用内置 3D CLI 现场构建真实 GLB），并把它们的 id 放入 props！

已有模型库（只能填准确 id）：
${summarizeCatalog(catalog.base)}

${PART_DOC}

输出严格 JSON：
{
  "props": [
    { "model": "模型id", "n": 数量, "minH": 0.6, "maxH": 35, "maxSlope": 0.65, "spacing": 3.0, "landmark": false, "water": false }
  ],
  "new_models": [
    {
      "id": "ai_english_snake_id",
      "name": "中文名",
      "kind": "landmark"|"tree"|"rock"|"detail",
      "target_height": 6.5,
      "parts": [ { "type": "...", "at": [0,0,0], ... } ]
    }
  ]
}`,
    user: JSON.stringify({
      player_wish: wish || `${terrain.name}的自然生态布景`,
      terrain,
    }),
  };
}

function clamp(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
}

/** Ensures user wish keywords ALWAYS take priority even if the LLM hedged or returned ocean. */
function detectWishHints(wish) {
  const text = String(wish || '').trim();
  const scale = analyzeRegionScale(text);
  if (!text) {
    return { biome: null, preset: null, wantsLand: false, subjects: [], extraModels: [], feature: null, waterStyle: 'normal', waterColor: undefined, scale };
  }
  let biome = null;
  let preset = null;
  for (const row of BIOME_KEYWORDS) {
    if (row.re.test(text)) {
      biome = row.biome;
      preset = row;
      break;
    }
  }
  const wantsLake = /湖泊|大湖|天池|彩池|温泉|湖|lake|lagoon|spring/i.test(text);
  let feature = preset?.feature ?? null;
  if (wantsLake) feature = 'lake';

  let waterStyle = 'normal';
  let waterColor = undefined;
  if (/彩虹|七彩|五彩|霓虹|极光|rainbow|prismatic|iridescent/i.test(text)) {
    waterStyle = 'rainbow';
    waterColor = '#ff72d2';
  } else if (/翡翠|碧绿|翠绿|emerald|jade/i.test(text)) {
    waterStyle = 'emerald';
    waterColor = '#1de6a6';
  } else if (/玫瑰|粉红|桃湖|樱花湖|rose|pink/i.test(text)) {
    waterStyle = 'rose';
    waterColor = '#ff7ab8';
  } else if (/星光|星空|银河|荧光|蓝眼泪|celestial|starlight|bioluminescent/i.test(text)) {
    waterStyle = 'celestial';
    waterColor = '#46a8ff';
  } else if (/琥珀|金湖|黄金|热泉|温泉|amber|golden/i.test(text)) {
    waterStyle = 'amber';
    waterColor = '#ffb446';
  } else if (/水晶湖|琉璃|crystal\s*lake/i.test(text)) {
    waterStyle = 'crystal';
    waterColor = '#42e8ff';
  }

  const subjects = CUSTOM_SUBJECTS.filter((s) => s.re.test(text));
  const wantsOceanOnly = biome === 'ocean' && !wantsLake && subjects.length === 0 && !/岛|山|林|村|屋|塔|堡|城|湖/i.test(text);
  const wantsLand = !wantsOceanOnly;

  // Direct catalog boosts based on specific words in the prompt
  const extraModels = [];
  if (wantsLake) {
    extraModels.push(
      { model: 'cc0_lotus', n: 26, minH: -3.2, maxH: -0.05, maxSlope: 0.7, spacing: 2.2, water: true },
      { model: 'cc0_willow_a', n: 8, minH: 0.5, maxH: 6, maxSlope: 0.5, spacing: 4.5 },
      { model: 'cc0_flower_a', n: 85, minH: 0.5, maxH: 10, maxSlope: 0.55, spacing: 1.2 },
      { model: 'cc0_flower_b', n: 85, minH: 0.5, maxH: 10, maxSlope: 0.55, spacing: 1.2 },
    );
  }
  if (waterStyle === 'rainbow') {
    extraModels.push(
      { model: 'cc0_cherry', n: 12, minH: 0.6, maxH: 12, maxSlope: 0.5, spacing: 4.2 },
      { model: 'cc0_crystal_a', n: 10, minH: 0.5, maxH: 12, maxSlope: 0.7, spacing: 3.4 },
      { model: 'cc0_crystal_d', n: 8, minH: 0.5, maxH: 12, maxSlope: 0.7, spacing: 3.6 },
    );
  }
  if (/樱花|sakura|cherry/i.test(text)) {
    extraModels.push(
      { model: 'cc0_cherry', n: 18, minH: 1.0, maxSlope: 0.45, spacing: 3.8 },
      { model: 'cc0_flower_b', n: 90, minH: 0.9, maxSlope: 0.55, spacing: 1.2 },
    );
  }
  if (/枫|秋|红叶|maple/i.test(text)) {
    extraModels.push(
      { model: 'cc0_maple_a', n: 14, minH: 1.0, maxSlope: 0.45, spacing: 4.0 },
      { model: 'cc0_maple_b', n: 10, minH: 1.0, maxSlope: 0.45, spacing: 4.0 },
      { model: 'cc0_ginkgo_a', n: 8, minH: 1.0, maxSlope: 0.45, spacing: 4.5 },
    );
  }
  if (/竹|bamboo/i.test(text)) {
    extraModels.push(
      { model: 'cc0_bamboo_a', n: 22, minH: 1.0, maxSlope: 0.45, spacing: 2.2 },
      { model: 'cc0_bamboo_b', n: 16, minH: 1.0, maxSlope: 0.45, spacing: 2.2 },
    );
  }
  if (/水晶|晶|宝石|crystal/i.test(text)) {
    extraModels.push(
      { model: 'cc0_crystal_a', n: 12, minH: 0.8, maxSlope: 0.75, spacing: 3.2 },
      { model: 'cc0_crystal_d', n: 8, minH: 0.8, maxSlope: 0.75, spacing: 3.8 },
      { model: 'cc0_crystal_e', n: 1, minH: 1.4, maxSlope: 0.35, spacing: 9, landmark: true },
    );
  }
  if (/蘑菇|菌|mushroom/i.test(text)) {
    extraModels.push(
      { model: 'cc0_giant_mushroom_a', n: 2, minH: 0.7, maxSlope: 0.35, spacing: 8, landmark: true },
      { model: 'swamp_mushroom_a', n: 10, minH: 0.6, maxSlope: 0.5, spacing: 3.2 },
      { model: 'swamp_mushroom_b', n: 28, minH: 0.5, maxSlope: 0.6, spacing: 1.8 },
    );
  }
  if (/花|flower/i.test(text)) {
    extraModels.push(
      { model: 'cc0_flower_a', n: 90, minH: 0.9, maxSlope: 0.55, spacing: 1.1 },
      { model: 'cc0_flower_b', n: 90, minH: 0.9, maxSlope: 0.55, spacing: 1.1 },
    );
  }
  if (/珊瑚|海底|礁|coral/i.test(text)) {
    extraModels.push(
      { model: 'coral_branch', n: 40, minH: -4.5, maxH: -0.1, maxSlope: 0.7, spacing: 1.5 },
      { model: 'coral_brain', n: 22, minH: -4.5, maxH: -0.1, maxSlope: 0.7, spacing: 1.8 },
      { model: 'coral_fan', n: 22, minH: -4.5, maxH: -0.1, maxSlope: 0.7, spacing: 1.8 },
    );
  }

  return { biome, preset, wantsLand, subjects, extraModels, feature, waterStyle, waterColor, scale };
}

function sanitizeProps(rawProps, validIds, newModelIds) {
  if (!Array.isArray(rawProps)) return [];
  const out = [];
  for (const r of rawProps.slice(0, 18)) {
    if (!r || typeof r !== 'object') continue;
    const model = String(r.model || '').trim();
    if (!model || (!validIds.has(model) && !newModelIds.has(model))) continue;
    const landmark = !!r.landmark;
    out.push({
      model,
      n: landmark ? 1 : Math.round(clamp(r.n, 1, 180, 8)),
      minH: clamp(r.minH, -6, 20, r.water ? -2 : 0.6),
      maxH: clamp(r.maxH, -0.05, 45, r.water ? -0.1 : 38),
      maxSlope: clamp(r.maxSlope, 0.15, 0.95, landmark ? 0.35 : 0.65),
      spacing: clamp(r.spacing, 0.7, 14, landmark ? 8 : 2.8),
      ...(r.water ? { water: true } : {}),
      ...(landmark ? { landmark: true } : {}),
    });
  }
  return out;
}

function sanitizeNewModels(rawModels, existingIds) {
  if (!Array.isArray(rawModels)) return [];
  const out = [];
  const seen = new Set();
  for (const m of rawModels.slice(0, 3)) {
    if (!m || typeof m !== 'object' || !Array.isArray(m.parts) || !m.parts.length) continue;
    let id = String(m.id || `ai_prop_${out.length + 1}`).toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!id.startsWith('ai_')) id = `ai_${id}`;
    if (existingIds.has(id) || seen.has(id)) id = `${id}_${Date.now().toString(36).slice(-3)}`;
    seen.add(id);
    out.push({
      id,
      name: String(m.name || id).slice(0, 18),
      kind: ['landmark', 'tree', 'rock', 'detail', 'plant'].includes(m.kind) ? m.kind : 'landmark',
      target_height: clamp(m.target_height, 0.8, 16, 4.8),
      parts: m.parts.slice(0, 16),
    });
  }
  return out;
}

/** Local deterministic fallback when AI is disabled or unreachable — still uses layered terrain + props + built-in 3D CLI! */
export function buildLocalPlan(payload, catalog) {
  const wish = (payload.wish || '').trim();
  const hints = detectWishHints(wish);
  const natural = payload.climate?.biome || 'meadow';
  const biome = hints.biome || (natural === 'ocean' && wish ? 'meadow' : natural);
  const land = hints.feature === 'lake' ? 0.91 : hints.wantsLand ? (hints.preset?.land ?? 0.86) : (hints.preset?.land ?? 0.3);
  const peak = hints.feature === 'lake' ? 4.6 : (hints.preset?.peak ?? (biome === 'highland' || biome === 'snow' || biome === 'volcanic' ? 13 : 6.5));
  const rough = hints.feature === 'lake' ? 0.28 : (hints.preset?.rough ?? 0.42);
  const feature = hints.feature ?? 'none';
  const extent = hints.scale.extent;
  const extentWhy = hints.scale.why;
  const lakeRadius = feature === 'lake' ? (extent >= 3 ? 21 : extent === 2 ? 18 : 15) : undefined;
  const shortWish = wish.replace(/[，。！？,.!?\s]+/g, '').slice(0, 6);
  const name = shortWish.length >= 2 ? shortWish : (BIOME_LABEL[biome] || '浮雾新屿');

  const new_models = hints.subjects.slice(0, 2).map((s) => ({
    id: `${s.id}_${Math.abs(payload.tile.x * 31 + payload.tile.z * 17) % 97}`,
    name: s.name,
    kind: s.landmark ? 'landmark' : 'detail',
    ...(s.target_height ? { target_height: s.target_height } : {}),
    parts: s.parts,
  }));

  const props = [...hints.extraModels];
  for (let i = 0; i < new_models.length; i++) {
    const subj = hints.subjects[i];
    props.push({
      model: new_models[i].id,
      n: subj.n,
      minH: 0.6,
      maxSlope: subj.landmark ? 0.35 : 0.5,
      spacing: subj.landmark ? 9 : 5.5,
      landmark: subj.landmark,
    });
  }

  return {
    terrain: {
      name,
      biome,
      land,
      peak,
      rough,
      extent,
      extentWhy,
      feature,
      waterStyle: hints.waterStyle,
      waterColor: hints.waterColor,
      lakeRadius,
      accent: hints.waterColor,
    },
    props,
    new_models,
  };
}

/**
 * Full 3-layer region generation job.
 */
export async function generateRegion(payload, opts) {
  const { aiConfig, genDir, signal, onStage } = opts;
  const catalog = loadCatalog(genDir);
  const validIds = new Set(Object.keys(catalog.all));
  const wish = (payload.wish || '').trim();
  const hints = detectWishHints(wish);
  const useAi = !!(aiConfig?.enabled && aiConfig?.base_url && aiConfig?.model && aiConfig?.key);

  let terrain = null;
  let props = [];
  let newModels = [];
  let sourceLabel = '本地生态生成';
  const notes = [];

  if (useAi) {
    try {
      // ---- Layer 1: Terrain, Water & Auto Area-Size Planning ----
      onStage?.('terrain_plan', '第 1 层：AI 正在分析区域规模、地形与水体…', 0.14);
      const tPrompt = terrainPrompt(payload);
      const tRes = await ai.chat(aiConfig, {
        system: tPrompt.system,
        user: tPrompt.user,
        maxTokens: 6144,
        temperature: 0.4,
        json: true,
        signal,
      });
      const tRaw = ai.extractJson(tRes.content);
      const aiBiome = BIOMES.includes(tRaw.biome) ? tRaw.biome : (hints.biome || 'meadow');
      const finalBiome = hints.biome && aiBiome === 'ocean' && hints.biome !== 'ocean' ? hints.biome : aiBiome;
      const rawLand = clamp(tRaw.land, 0, 1, 0.86);
      const finalLand = hints.feature === 'lake' ? Math.max(0.88, rawLand) : hints.wantsLand ? Math.max(0.82, rawLand) : rawLand;

      const aiFeature = ['none', 'volcano', 'peak', 'crater', 'pond', 'lake'].includes(tRaw.feature) ? tRaw.feature : 'none';
      const finalFeature = hints.feature === 'lake' ? 'lake' : aiFeature !== 'none' ? aiFeature : (hints.feature ?? 'none');

      const aiWaterStyle = WATER_STYLES.includes(tRaw.water_style) ? tRaw.water_style : 'normal';
      const finalWaterStyle = hints.waterStyle !== 'normal' ? hints.waterStyle : aiWaterStyle;
      const finalWaterColor = /^#[0-9a-f]{6}$/i.test(String(tRaw.water_color || '')) ? tRaw.water_color : hints.waterColor;

      const aiExtent = Math.round(clamp(tRaw.extent, 1, 4, hints.scale.extent));
      const finalExtent = Math.max(aiExtent, hints.scale.extent);
      const finalExtentWhy = String(tRaw.extent_why || '').trim().slice(0, 48) || hints.scale.why;
      const lakeRadius =
        finalFeature === 'lake'
          ? clamp(tRaw.lake_radius, 14, 26, finalExtent >= 3 ? 21.5 : finalExtent === 2 ? 18 : 15)
          : undefined;

      terrain = {
        name: String(tRaw.name || '').trim().slice(0, 12) || BIOME_LABEL[finalBiome] || '浮雾新屿',
        biome: finalBiome,
        land: finalLand,
        peak: finalFeature === 'lake' ? clamp(tRaw.peak, 2.5, 7.5, 4.6) : clamp(tRaw.peak, 1.5, 22, hints.preset?.peak ?? 7.5),
        rough: finalFeature === 'lake' ? clamp(tRaw.rough, 0.18, 0.42, 0.28) : clamp(tRaw.rough, 0.15, 0.9, hints.preset?.rough ?? 0.42),
        extent: finalExtent,
        extentWhy: finalExtentWhy,
        feature: finalFeature,
        waterStyle: finalWaterStyle,
        waterColor: finalWaterColor,
        lakeRadius,
        accent: /^#[0-9a-f]{6}$/i.test(String(tRaw.accent || '')) ? tRaw.accent : finalWaterColor,
      };
      sourceLabel = `AI 分层创作 · ${aiConfig.model}`;
      if (tRaw.plan_summary) notes.push(String(tRaw.plan_summary));
      notes.push(`自动规划规模：${finalExtent} 格（${finalExtentWhy}）`);
      console.log(`[region] Layer 1 (${aiConfig.model}): name=${terrain.name} biome=${terrain.biome} extent=${terrain.extent} feature=${terrain.feature} waterStyle=${terrain.waterStyle} land=${terrain.land}`);

      // ---- Layer 2 & 3: Prefabs + Custom Missing Models ----
      onStage?.('model_plan', `第 2 层：正在为「${terrain.name}」（${terrain.extent} 格）配置生态与专属 3D 模型…`, 0.42);
      const pPrompt = propsAndModelsPrompt(payload, terrain, catalog);
      const pRes = await ai.chat(aiConfig, {
        system: pPrompt.system,
        user: pPrompt.user,
        maxTokens: 12288,
        temperature: 0.45,
        json: true,
        signal,
      });
      const pRaw = ai.extractJson(pRes.content);
      newModels = sanitizeNewModels(pRaw.new_models, validIds);
      const newIds = new Set(newModels.map((m) => m.id));
      props = sanitizeProps(pRaw.props, validIds, newIds);
      console.log(`[region] Layer 2/3 (${aiConfig.model}): props=${props.length} new_models=${newModels.map((m) => m.id).join(',')}`);

      // Guarantee prompt-requested custom landmarks/structures (e.g. Rainbow Arch for 彩虹湖泊) are created if AI missed them
      for (const subj of hints.subjects.slice(0, 2)) {
        const hasMatch = newModels.some((nm) => nm.parts.some((pt) => pt.type === subj.parts[0]?.type));
        if (!hasMatch && newModels.length < 3) {
          const fid = `${subj.id}_${Date.now().toString(36).slice(-3)}`;
          newModels.push({
            id: fid,
            name: subj.name,
            kind: subj.landmark ? 'landmark' : 'detail',
            ...(subj.target_height ? { target_height: subj.target_height } : {}),
            parts: subj.parts,
          });
          props.unshift({
            model: fid,
            n: subj.n,
            minH: 0.6,
            maxSlope: subj.landmark ? 0.45 : 0.55,
            spacing: subj.landmark ? 8 : 5.0,
            landmark: subj.landmark,
          });
        }
      }
      // Guarantee every custom model built is actually placed in props
      for (const nm of newModels) {
        if (!props.some((p) => p.model === nm.id)) {
          props.unshift({
            model: nm.id,
            n: nm.kind === 'landmark' ? 1 : 4,
            minH: 0.6,
            maxSlope: 0.5,
            spacing: nm.kind === 'landmark' ? 8 : 5.0,
            landmark: nm.kind === 'landmark',
          });
        }
      }
      // Boost explicit flora keywords from prompt if absent
      for (const boost of hints.extraModels) {
        if (!props.some((p) => p.model === boost.model)) props.push(boost);
      }
    } catch (e) {
      if (signal?.aborted || String(e?.message).includes('取消')) throw e;
      console.warn('[region] AI fallback:', e?.message || e);
      notes.push(`AI 调用回退：${e?.message || e}`);
      const local = buildLocalPlan(payload, catalog);
      terrain = local.terrain;
      props = local.props;
      newModels = local.new_models;
      sourceLabel = '内置分层生成（AI 暂不可用）';
    }
  } else {
    onStage?.('terrain_plan', '第 1 层：正在分析区域规模并塑造地形…', 0.28);
    const local = buildLocalPlan(payload, catalog);
    terrain = local.terrain;
    props = local.props;
    newModels = local.new_models;
  }

  // ---- Layer 3 Execution: Build custom GLB models with Built-in 3D CLI ----
  let builtModels = [];
  if (newModels.length) {
    onStage?.('blender', `第 3 层：内置 3D CLI 正在铸造 ${newModels.length} 个新模型…`, 0.68);
    try {
      const res = await blender.buildModels({ models: newModels }, genDir, { signal });
      builtModels = res.built || [];
      if (builtModels.length) notes.push(`内置 3D CLI 新建模型：${builtModels.map((m) => m.name || m.label).join('、')}`);
    } catch (e) {
      if (signal?.aborted || String(e?.message).includes('取消')) throw e;
      console.warn('[region] Built-in 3D CLI error:', e?.message || e);
      notes.push(`自定义模型生成失败：${e?.message || e}`);
      const failedIds = new Set(newModels.map((m) => m.id));
      props = props.filter((p) => !failedIds.has(p.model));
    }
  } else {
    onStage?.('assemble', '第 3 层：正在校验生态布景与高度场…', 0.78);
  }

  const spec = {
    x: payload.tile.x,
    z: payload.tile.z,
    name: terrain.name,
    biome: terrain.biome,
    land: terrain.land,
    peak: terrain.peak,
    rough: terrain.rough,
    extent: terrain.extent,
    extentWhy: terrain.extentWhy,
    feature: terrain.feature === 'none' ? undefined : terrain.feature,
    ...(terrain.waterStyle && terrain.waterStyle !== 'normal' ? { waterStyle: terrain.waterStyle } : {}),
    ...(terrain.waterColor ? { waterColor: terrain.waterColor } : {}),
    ...(terrain.lakeRadius ? { lakeRadius: terrain.lakeRadius } : {}),
    accent: terrain.accent,
    source: sourceLabel.startsWith('AI ') ? 'ai' : 'local',
    props,
  };

  return {
    spec,
    models: builtModels,
    summary: {
      name: terrain.name,
      extent: terrain.extent,
      extentWhy: terrain.extentWhy,
      sourceLabel,
      biome: terrain.biome,
      waterStyle: terrain.waterStyle,
      blenderUsed: builtModels.length > 0,
      notes,
    },
  };
}
