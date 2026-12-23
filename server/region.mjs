/**
 * WorldClaw-Inspired Layered Spatial Region Creation Engine:
 *
 * Layer 1 — Spatial Terrain & Multi-Tile Zoning:
 *   Decides biome, landmass, scale (1–4 tiles), water style, explicit Terrain Stamps
 *   (`plateau`, `peak`, `basin`, `path`, `river_fall`, `cave`), and functional `subtiles[]`
 *   so multi-tile creations have distinct landmarks/zones instead of copying tile 0.
 *
 * Layer 2 — Explicit Scene Graph Composition (`layout[]` + background `props[]`):
 *   Places hero landmarks (`hero_place`), coherent villages/groves (`cluster`),
 *   avenues/lantern lines (`line_along`), and plazas/lakeside rings (`ring_around`)
 *   before background natural scatter fills the rest of the island.
 *
 * Layer 3 — Dual-Engine Custom 3D Model Synthesis:
 *   Builds custom `.glb` models via genuine headless Blender CLI (`blender -b --python server/blender-real.py`)
 *   when installed or project-embedded in `tools/blender/`, or cleanly falls back to
 *   `server/blender-builtin.mjs` while reporting the exact active engine honestly.
 *
 * Layer 4 — Optional VLM Vision-in-the-Loop Critique (`critiqueRegion`):
 *   Inspects 2 lightweight client-rendered screenshots of the generated island and emits
 *   at most 1 conservative JSON `layoutPatch` when obvious composition issues exist.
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
    placement: { op: 'hero_place', at: [14, -10], zone: 'land', flattenRadius: 5.4, plateauH: 5.2 },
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
    placement: { op: 'cluster', around: [-11, -7], count: 2, radius: 6.5, spacing: 6.8, facing: 'outward', flattenRadius: 4.5, plateauH: 4.8 },
    parts: [{ type: 'windmill', at: [0, 0, 0], r: 1.8, h: 6.8, color: '#f3ede0', color2: '#b85337' }],
  },
  {
    id: 'ai_castle',
    name: '古堡要塞',
    re: /城堡|古堡|宫殿|堡垒|要塞|castle|palace|fortress/i,
    n: 1,
    landmark: true,
    placement: { op: 'hero_place', at: [0, -10], zone: 'peak', flattenRadius: 7.5, plateauH: 7.2 },
    parts: [{ type: 'castle', at: [0, 0, 0], r: 3.1, h: 8.6, color: '#d7d5ce', color2: '#3f6294' }],
  },
  {
    id: 'ai_pagoda',
    name: '飞檐古塔',
    re: /宝塔|古塔|亭台|佛塔|五重塔|木塔|石塔|高塔|pagoda|pavilion/i,
    n: 1,
    landmark: true,
    placement: { op: 'hero_place', at: [2, -10], zone: 'land', flattenRadius: 5.8, plateauH: 6.2 },
    parts: [{ type: 'pagoda', at: [0, 0, 0], r: 2.5, h: 8.4, color: '#f0e8d8', color2: '#bd3a2e' }],
  },
  {
    id: 'ai_torii',
    name: '朱红鸟居',
    re: /神社|鸟居|神庙|祭坛|神殿|torii|shrine|temple/i,
    n: 2,
    landmark: true,
    placement: { op: 'line_along', from: [-8, 12], to: [0, -6], count: 2, offset: 0, facing: 'perpendicular' },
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
    placement: { op: 'cluster', around: [-8, 6], count: 4, radius: 9.2, spacing: 5.4, facing: 'center', flattenRadius: 3.8, plateauH: 3.2 },
    parts: [{ type: 'house', at: [0, 0, 0], w: 3.8, d: 3.2, h: 2.7, color: '#f3ebdc', color2: '#c4523c' }],
  },
  {
    id: 'ai_lantern',
    name: '石灯笼',
    re: /灯笼|路灯|明灯|火炬|lantern|lamp/i,
    n: 6,
    landmark: false,
    placement: { op: 'line_along', from: [-10, 8], to: [12, -8], count: 6, offset: 2.6, facing: 'along' },
    parts: [{ type: 'lantern', at: [0, 0, 0], h: 2.3, color: '#8d8c86', color2: '#ffe48a' }],
  },
  {
    id: 'ai_ship',
    name: '帆船',
    re: /海盗船|帆船|沉船|大船|船|ship|galleon|pirate/i,
    n: 1,
    landmark: true,
    placement: { op: 'hero_place', at: [16, 15], zone: 'shore' },
    parts: [{ type: 'ship', at: [0, 0, 0], w: 6.4, h: 5.4, color: '#6b452c', color2: '#f5efe2' }],
  },
  {
    id: 'ai_statue',
    name: '石像雕塑',
    re: /雕像|石像|巨像|纪念碑|statue|monument/i,
    n: 1,
    landmark: true,
    placement: { op: 'hero_place', at: [0, 0], zone: 'land', flattenRadius: 4.5, plateauH: 3.8 },
    parts: [{ type: 'statue', at: [0, 0, 0], h: 5.2, color: '#c8cac2' }],
  },
  {
    id: 'ai_bridge',
    name: '拱桥',
    re: /桥|拱桥|石桥|bridge/i,
    n: 1,
    landmark: true,
    placement: { op: 'hero_place', at: [3, 4], zone: 'land', flattenRadius: 4.0 },
    parts: [{ type: 'bridge', at: [0, 0, 0], span: 6.0, h: 2.4, thick: 0.72, color: '#b4afa4' }],
  },
  {
    id: 'ai_crystal_tower',
    name: '晶辉尖塔',
    re: /水晶塔|魔法塔|星塔|尖塔|crystal\s*tower|wizard\s*tower|spire/i,
    n: 1,
    landmark: true,
    placement: { op: 'hero_place', at: [0, -8], zone: 'peak', flattenRadius: 5.2, plateauH: 6.5 },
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
    placement: { op: 'hero_place', at: [8, 8], zone: 'land', flattenRadius: 4.6, plateauH: 3.6 },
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
    placement: { op: 'hero_place', at: [0, 0], zone: 'water' },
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
    placement: { op: 'ring_around', center: [0, 0], radius: 19.5, count: 6, facing: 'inward' },
    parts: [
      { type: 'prism', at: [0, 0, 0], r: 0.65, h: 3.6 },
    ],
  },
];

/**
 * Pure auto-area-sizing analyzer: determines how many 56m x 56m tiles (1–4)
 * a user's prompt naturally needs so grand lakes, mountain ranges, forests,
 * villages, and multi-element compositions are never cramped.
 */
export function analyzeRegionScale(wish) {
  const text = String(wish || '').trim();
  if (!text) return { extent: 1, why: '单格精致岛屿' };
  if (/连绵|山脉|大陆|广袤|巨型|超大|浩瀚|无尽|王国|群岛|沙漠群|雪山群|大草原|grand|vast|mega|continent|mountain\s*range|archipelago/i.test(text)) {
    return { extent: 4, why: '宏大地貌自动展开 4 格（2×2 功能分区）' };
  }
  // Multi-landmark composite prompt (e.g. lighthouse + village + waterfall + cave) deserves 3 tiles
  let featureHits = 0;
  for (const re of [/灯塔|城堡|宝塔|神社|风车|凉亭/i, /村庄|小镇|木屋|集市/i, /瀑布|河流|溪流|湖/i, /洞穴|洞窟|溶洞|晶洞/i, /森林|樱花|竹林|花海|雪山/i]) {
    if (re.test(text)) featureHits++;
  }
  if (featureHits >= 3) {
    return { extent: 3, why: '多元素复合景观自动规划 3 格功能分区' };
  }
  if (/湖泊|大湖|彩虹湖|翡翠湖|玫瑰湖|天池|山谷|峡谷|大森林|原始森林|大雪山|火山岛|城堡|花海|群峰|lake|valley|canyon|castle|volcano|forest/i.test(text)) {
    return { extent: 3, why: '宽阔地貌与环岸景观自动规划 3 格区域' };
  }
  if (/湖|池|温泉|彩池|村|镇|林|樱花|枫|竹|花园|绿洲|海湾|码头|港口|森林|草原|雪山|沙漠|沼泽|雨林|瀑布|洞窟|洞穴|pond|spring|village|grove|oasis|bay|waterfall|cave/i.test(text)) {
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
- castle: { type:"castle", at:[x,y,z], r, h, color:"#石墙hex", color2:"#尖顶hex", rainbow:true(可选，梦幻七彩城堡专用) }
- pagoda: { type:"pagoda", at:[x,y,z], r, h, color:"#墙hex", color2:"#飞檐hex" }
- torii/shrine: { type:"torii", at:[x,y,z], w, h, color:"#朱红hex", color2:"#黑木hex" }
- lantern: { type:"lantern", at:[x,y,z], h, color:"#石hex", color2:"#光hex" }
- ship: { type:"ship", at:[x,y,z], w, h, color:"#船身hex", color2:"#风帆hex" }
- statue: { type:"statue", at:[x,y,z], h, color:"#石hex" }
- bridge/arch: { type:"bridge", at:[x,y,z], span, h, thick, color:"#hex" }
基础几何与自然物：
- box / cylinder / cone / dome / torus / rock / crystal / tree / pine / palm / mushroom / bush / cactus / coral
字段：at:[x,y,z], r, h, w, d, color:"#hex", color2:"#hex", glow:true(可选发光)`;

const STAMP_DOC = `地形图章 stamps（坐标为相对本 tile 中心的局部米制坐标 x,z ∈ [-22, 22]）：
- { "type":"plateau", "x":0, "z":-10, "radius":8, "height":5.5, "blend":4 }  // 为城堡/灯塔/村落平整高台地基
- { "type":"peak", "x":-12, "z":-12, "radius":11, "height":14 }               // 指定方位隆起山峰
- { "type":"basin", "x":6, "z":8, "radius":9, "depth":3.2 }                   // 局部低洼水池/海湾凹地
- { "type":"path", "points":[[-10,10],[0,2],[12,-8]], "width":2.6 }           // 碎石步行小路（自动压平并清障）
- { "type":"river_fall", "from":[-12,-14], "to":[12,14], "width":2.6, "cliffDrop":5.5 } // 真实流淌的河流与瀑布
- { "type":"cave", "x":-10, "z":-8, "dir":[0.6,0.8], "length":18, "radius":2.9, "crystal":true } // 可进入的 3D 山体洞穴`;

const LAYOUT_DOC = `显式空间构图 layout（坐标为局部 x,z ∈ [-22, 22]，先于随机植被撒点执行，确保村落成群、灯笼沿路、地标落位精准）：
- { "op":"hero_place", "model":"模型id", "at":[x,z], "yaw":0, "scale":1.0, "zone":"land"|"shore"|"water"|"peak", "flattenRadius":5.5 }
- { "op":"cluster", "model":"模型id", "around":[x,z], "count":4, "radius":9, "spacing":5.2, "facing":"center"|"outward"|"random", "flattenRadius":3.8 }
- { "op":"line_along", "model":"模型id", "from":[x0,z0], "to":[x1,z1], "count":6, "offset":2.6, "facing":"along"|"perpendicular" }
- { "op":"ring_around", "model":"模型id", "center":[x,z], "radius":12, "count":6, "facing":"inward"|"outward" }`;

/**
 * Layer 1 prompt: Terrain, Terrain Stamps, Multi-Tile Functional Zoning & Area Size.
 */
function terrainPrompt(payload) {
  const wish = (payload.wish || '').trim();
  const c = payload.climate || {};
  return {
    system: `你是奇幻开放世界游戏《浮雾群岛》的【第1层：空间地形与功能分区规划师】（借鉴 WorldClaw 显式空间场景图架构）。
你必须严格忠实于玩家的描述词，把每个空间要素（山峰方位、村落平台、小路、瀑布、洞穴、湖泊、海湾、灯塔岬角）落到显式坐标上，绝不能忽略关键词，也不能擅自生成空白海洋！

1. 【自动分析区域大小 extent（1~4 格，每格约 56m×56m）】：
   - 1 格：小型孤岛、灯塔礁、单座凉亭/木屋。
   - 2 格：村庄、樱花林、竹林、海湾、温泉池、带瀑布/洞穴的中型岛。
   - 3 格：宽阔湖泊、多元素复合海湾（如村落+灯塔+瀑布+洞窟）、大森林、火山岛、大型古堡。
   - 4 格：连绵山脉、大型群岛、广袤草原/沙漠、宏大王国板块。
2. 【湖泊与特殊水体】：
   - 提到湖泊/大湖/天池/彩池/温泉时，feature="lake"，land=0.88~0.94，lake_radius=16~24。
   - water_style 可选：normal | rainbow | emerald | rose | celestial | amber | crystal。
3. 【显式地形图章 stamps（主 tile 至少 1~5 个）】：
${STAMP_DOC}
   - 只要提到瀑布/河流/溪流，必须添加 river_fall 图章！
   - 只要提到洞穴/溶洞/晶洞/山洞，必须添加 cave 图章（并在洞口附近配一个 peak 确保山体厚度）！
   - 只要提到小路/步道/村庄+地标，添加 path 图章连接核心区，并为建筑区配 plateau 平台！
4. 【多格功能分区 subtiles】：当 extent >= 2 时，为另外 extent-1 个相邻板块分别规划不同角色（如“岬角灯塔礁”“瀑洞山崖”“花岸林坡”），每个 subtile 可独立指定 role、name、biome、land、peak、rough、feature 和 stamps，绝不要简单复制主格！
5. 可用群系 biome：${BIOMES.join(', ')}。
   可用主地貌 feature："none", "volcano", "peak", "crater", "pond", "lake"。

输出严格 JSON（不要输出多余文字）：
{
  "name": "2-6字优美中文地名",
  "biome": "13个biome之一",
  "land": 0.0到1.0,
  "peak": 2到18,
  "rough": 0.2到0.85,
  "extent": 1到4的整数,
  "extent_why": "简短说明区域大小规划理由",
  "feature": "none"|"volcano"|"peak"|"crater"|"pond"|"lake",
  "water_style": "normal"|"rainbow"|"emerald"|"rose"|"celestial"|"amber"|"crystal",
  "water_color": "#rrggbb 可选",
  "lake_radius": 14到25（仅 feature=="lake" 时填写）,
  "accent": "#rrggbb 主题强调色",
  "stamps": [ ... ],
  "subtiles": [
    { "role": "功能定位", "name": "副区名", "biome": "...", "land": 0.85, "peak": 10, "rough": 0.45, "feature": "none", "stamps": [] }
  ],
  "plan_summary": "一句话概括地形、图章与分区设计"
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
 * Layer 2 + Layer 3 prompt: Explicit Scene Graph layout + catalog props + custom 3D model synthesis.
 */
function propsAndModelsPrompt(payload, terrain, catalog, realBlender) {
  const wish = (payload.wish || '').trim();
  const bpyHint = realBlender
    ? '\n（Blender 4.x 已默认内置就绪：由你自主判断是否需要调用 Blender 生成新模型——如果现有 156 项预制自然模型已足够表达玩家愿望，请直接返回 `"new_models": []`；若需创造独特建筑或主题奇观，除 parts 外还可为复杂核心地标提供简洁安全的 `bpy_code` 字段，仅使用 bpy/bmesh/math/mathutils/random 构建到 `bm`，同时保留 `parts` 作为保底配方。切忌把主题词拆成不相关的零碎物体，例如「彩虹城堡」应直接建造一座七彩尖塔梦幻城堡 `castle` 并设 `rainbow:true`，不要造灰城堡再硬塞大彩虹圈。）'
    : '';
  return {
    system: `你是《浮雾群岛》的【第2层空间场景图布景师 + 第3层 3D 建模师】。
主地形已确定为：${terrain.name}（群系 ${terrain.biome}，规模 ${terrain.extent} 格，陆地 ${terrain.land}，山高 ${terrain.peak}，特征 ${terrain.feature}，水体 ${terrain.waterStyle || 'normal'}）。
主地形图章 stamps：${JSON.stringify(terrain.stamps || [])}。

请严格根据玩家描述词完成三件事：
1. 【按需决定是否调用 Blender 创建自定义 3D 模型 new_models（0~3 个）】：仅当玩家描述中包含 156 项预制模型库里【没有】的核心建筑或奇观（如城堡、灯塔、风车、木屋、鸟居、宝塔、石灯笼、帆船、拱桥、雕像、水晶塔、凉亭、彩虹桥等）时，才在 new_models 中建模；纯自然生态岛屿请直接留空 []。${bpyHint}
2. 【显式空间构图 layout（2~8 条）】：把地标、村落、石灯笼小路、环湖晶簇/花环、岸边帆船等【核心构图关系】写成 layout 动作，并与 stamps 坐标精准呼应（例如木屋 cluster 放在 plateau 上、灯笼 line_along 放在 path 两侧、帆船 hero_place 设 zone:"shore"、彩虹拱 hero_place 放在湖心 zone:"water"）：
${LAYOUT_DOC}
3. 【背景生态散落 props（4~9 条）】：从下方 156 个现成模型库中挑选树木、花草、岩石、荷花、珊瑚等自然生态填满其余自然区域（已在 layout 中摆放的地标不要重复放进 props）。

已有模型库（只能填准确 id）：
${summarizeCatalog(catalog.base)}

${PART_DOC}

输出严格 JSON：
{
  "new_models": [
    {
      "id": "ai_english_snake_id",
      "name": "中文名",
      "kind": "landmark"|"tree"|"rock"|"detail",
      "target_height": 6.5,
      "parts": [ { "type": "...", "at": [0,0,0], ... } ]
    }
  ],
  "layout": [
    { "op": "hero_place"|"cluster"|"line_along"|"ring_around", "model": "模型id", ... }
  ],
  "props": [
    { "model": "模型id", "n": 数量, "minH": 0.6, "maxH": 35, "maxSlope": 0.65, "spacing": 3.0, "landmark": false, "water": false }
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

function clampVec2(pair, lo = -22, hi = 22, fallback = [0, 0]) {
  if (!Array.isArray(pair) || pair.length < 2) return fallback;
  return [clamp(pair[0], lo, hi, fallback[0]), clamp(pair[1], lo, hi, fallback[1])];
}

export function sanitizeStamps(rawStamps) {
  if (!Array.isArray(rawStamps)) return [];
  const out = [];
  for (const s of rawStamps.slice(0, 8)) {
    if (!s || typeof s !== 'object') continue;
    const type = String(s.type || '').toLowerCase();
    if (type === 'plateau') {
      out.push({
        type: 'plateau',
        x: clamp(s.x, -22, 22, 0),
        z: clamp(s.z, -22, 22, 0),
        radius: clamp(s.radius, 3, 18, 7),
        height: clamp(s.height, 1.0, 16, 4.2),
        blend: clamp(s.blend, 1.5, 10, 4.0),
      });
    } else if (type === 'peak') {
      out.push({
        type: 'peak',
        x: clamp(s.x, -22, 22, 0),
        z: clamp(s.z, -22, 22, -8),
        radius: clamp(s.radius, 4, 22, 11),
        height: clamp(s.height, 4, 22, 12),
      });
    } else if (type === 'basin') {
      out.push({
        type: 'basin',
        x: clamp(s.x, -22, 22, 0),
        z: clamp(s.z, -22, 22, 0),
        radius: clamp(s.radius, 3, 18, 8),
        depth: clamp(s.depth, 0.8, 7, 3.0),
      });
    } else if (type === 'path') {
      const pts = Array.isArray(s.points)
        ? s.points.slice(0, 8).map((p) => clampVec2(p, -23, 23, [0, 0]))
        : [];
      if (pts.length >= 2) {
        out.push({
          type: 'path',
          points: pts,
          width: clamp(s.width, 1.6, 5.5, 2.6),
        });
      }
    } else if (type === 'river_fall') {
      const from = clampVec2(s.from, -22, 22, [-12, -14]);
      const to = clampVec2(s.to, -22, 22, [14, 14]);
      if (Math.hypot(to[0] - from[0], to[1] - from[1]) >= 8) {
        out.push({
          type: 'river_fall',
          from,
          to,
          width: clamp(s.width, 1.6, 4.8, 2.5),
          cliffDrop: clamp(s.cliffDrop, 2.5, 10, 5.2),
        });
      }
    } else if (type === 'cave') {
      const dx = clamp(Array.isArray(s.dir) ? s.dir[0] : 0.6, -1, 1, 0.6);
      const dz = clamp(Array.isArray(s.dir) ? s.dir[1] : 0.8, -1, 1, 0.8);
      const len = Math.hypot(dx, dz) || 1;
      out.push({
        type: 'cave',
        x: clamp(s.x, -20, 20, -10),
        z: clamp(s.z, -20, 20, -10),
        dir: [Number((dx / len).toFixed(3)), Number((dz / len).toFixed(3))],
        length: clamp(s.length, 12, 28, 18),
        radius: clamp(s.radius, 2.1, 4.2, 2.9),
        ...(s.crystal ? { crystal: true } : {}),
      });
    }
  }
  return out;
}

export function sanitizeLayout(rawLayout, validIds, newModelIds) {
  if (!Array.isArray(rawLayout)) return [];
  const out = [];
  for (const item of rawLayout.slice(0, 14)) {
    if (!item || typeof item !== 'object') continue;
    const op = String(item.op || '').toLowerCase();
    const model = String(item.model || '').trim();
    if (!model || (!validIds.has(model) && !newModelIds.has(model))) continue;

    if (op === 'hero_place') {
      const zone = ['land', 'shore', 'water', 'peak'].includes(item.zone) ? item.zone : 'land';
      out.push({
        op: 'hero_place',
        model,
        at: clampVec2(item.at, -22, 22, [0, 0]),
        ...(Number.isFinite(Number(item.yaw)) ? { yaw: Number(item.yaw) } : {}),
        ...(Number.isFinite(Number(item.scale)) ? { scale: clamp(item.scale, 0.55, 1.8, 1) } : {}),
        zone,
        ...(Number.isFinite(Number(item.flattenRadius)) ? { flattenRadius: clamp(item.flattenRadius, 2, 10, 4.5) } : {}),
      });
    } else if (op === 'cluster') {
      const facing = ['center', 'outward', 'random'].includes(item.facing) ? item.facing : 'center';
      out.push({
        op: 'cluster',
        model,
        around: clampVec2(item.around, -21, 21, [0, 0]),
        count: Math.round(clamp(item.count, 2, 12, 4)),
        radius: clamp(item.radius, 3.5, 18, 8.5),
        spacing: clamp(item.spacing, 2.0, 10, 4.8),
        facing,
        ...(Number.isFinite(Number(item.flattenRadius)) ? { flattenRadius: clamp(item.flattenRadius, 2, 8, 3.6) } : {}),
      });
    } else if (op === 'line_along') {
      const from = clampVec2(item.from, -22, 22, [-10, 8]);
      const to = clampVec2(item.to, -22, 22, [10, -8]);
      if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 3) continue;
      const facing = ['along', 'perpendicular'].includes(item.facing) ? item.facing : 'along';
      out.push({
        op: 'line_along',
        model,
        from,
        to,
        count: Math.round(clamp(item.count, 2, 14, 5)),
        offset: clamp(item.offset, -6, 6, 0),
        jitter: clamp(item.jitter, 0, 2.5, 0.35),
        facing,
      });
    } else if (op === 'ring_around') {
      const facing = ['inward', 'outward'].includes(item.facing) ? item.facing : 'inward';
      out.push({
        op: 'ring_around',
        model,
        center: clampVec2(item.center, -18, 18, [0, 0]),
        radius: clamp(item.radius, 4, 22, 11),
        count: Math.round(clamp(item.count, 3, 16, 6)),
        facing,
      });
    }
  }
  return out;
}

export function sanitizeSubtiles(rawSubtiles, extent, fallbackBiome, validIds, newModelIds) {
  const want = Math.max(0, Math.min(3, Math.round(extent) - 1));
  if (want <= 0 || !Array.isArray(rawSubtiles)) return [];
  const out = [];
  for (const st of rawSubtiles.slice(0, want)) {
    if (!st || typeof st !== 'object') continue;
    const biome = BIOMES.includes(st.biome) ? st.biome : fallbackBiome;
    const feature = ['none', 'volcano', 'peak', 'crater', 'pond', 'lake'].includes(st.feature) ? st.feature : 'none';
    out.push({
      role: String(st.role || '延展生态区').slice(0, 20),
      ...(st.name ? { name: String(st.name).trim().slice(0, 12) } : {}),
      biome,
      land: clamp(st.land, 0.25, 0.96, 0.84),
      peak: clamp(st.peak, 1.8, 22, 7.5),
      rough: clamp(st.rough, 0.16, 0.9, 0.42),
      ...(feature !== 'none' ? { feature } : {}),
      stamps: sanitizeStamps(st.stamps),
      layout: sanitizeLayout(st.layout, validIds, newModelIds),
      props: sanitizeProps(st.props, validIds, newModelIds),
    });
  }
  return out;
}

/** Ensures user wish keywords ALWAYS take priority even if the LLM hedged or returned ocean. */
function detectWishHints(wish) {
  const text = String(wish || '').trim();
  const scale = analyzeRegionScale(text);
  if (!text) {
    return {
      biome: null, preset: null, wantsLand: false, subjects: [], extraModels: [],
      feature: null, waterStyle: 'normal', waterColor: undefined, scale,
      wantsWaterfall: false, wantsCave: false, wantsCrystalCave: false, wantsPath: false,
    };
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
  const wantsWaterfall = /瀑布|溪流|河流|小河|溪谷|山泉|waterfall|river|stream|cascade/i.test(text);
  const wantsCave = /洞穴|洞窟|山洞|溶洞|晶洞|矿洞|地洞|cave|grotto|cavern/i.test(text);
  const wantsCrystalCave = wantsCave && /水晶|晶洞|宝石|魔法|彩虹|荧光|crystal|gem|glow/i.test(text);
  const wantsPath = /小路|石路|步道|小径|街道|石阶|山路|path|road|trail|walkway/i.test(text);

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

  const rawSubjects = CUSTOM_SUBJECTS.filter((s) => s.re.test(text));
  const isRainbowTheme = waterStyle === 'rainbow';
  const hasArchitecturalSubject = rawSubjects.some((s) => !['ai_rainbow_arch', 'ai_prism_cluster'].includes(s.id));
  const wantsStandaloneRainbowArch = /彩虹桥|彩虹拱|天虹|虹桥|rainbow\s*(arch|bridge)/i.test(text) || wantsLake || !hasArchitecturalSubject;

  const subjects = [];
  for (const s of rawSubjects) {
    // When "彩虹" modifies a building (e.g. "彩虹城堡"), theme the building itself instead of spawning an unrelated water arch & prism ring
    if ((s.id === 'ai_rainbow_arch' || s.id === 'ai_prism_cluster') && !wantsStandaloneRainbowArch) {
      continue;
    }
    if (s.id === 'ai_castle' && isRainbowTheme) {
      subjects.push({
        ...s,
        id: 'ai_rainbow_castle',
        name: '梦幻彩虹城堡',
        target_height: 11.2,
        placement: { op: 'hero_place', at: [0, -6], zone: 'land', flattenRadius: 8.5, plateauH: 5.5 },
        parts: [{ type: 'castle', at: [0, 0, 0], r: 3.6, h: 10.4, color: '#fff8f2', color2: '#ff6b8b', rainbow: true }],
      });
    } else {
      subjects.push(s);
    }
  }
  const wantsOceanOnly =
    biome === 'ocean' &&
    !wantsLake &&
    !wantsWaterfall &&
    !wantsCave &&
    subjects.length === 0 &&
    !/岛|山|林|村|屋|塔|堡|城|湖/i.test(text);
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

  return {
    biome, preset, wantsLand, subjects, extraModels, feature, waterStyle, waterColor, scale,
    wantsWaterfall, wantsCave, wantsCrystalCave, wantsPath,
  };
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
    const bpyCode = typeof m.bpy_code === 'string' && m.bpy_code.trim().length > 10
      ? m.bpy_code.trim().slice(0, 4000)
      : undefined;
    out.push({
      id,
      name: String(m.name || id).slice(0, 18),
      kind: ['landmark', 'tree', 'rock', 'detail', 'plant'].includes(m.kind) ? m.kind : 'landmark',
      target_height: clamp(m.target_height, 0.8, 16, 4.8),
      parts: m.parts.slice(0, 16),
      ...(bpyCode ? { bpy_code: bpyCode } : {}),
    });
  }
  return out;
}

/**
 * Builds deterministic WorldClaw-style stamps, explicit layout placements, and differentiated
 * multi-tile subtiles from wish hints + custom models. Used both for offline generation and
 * to guarantee prompt-requested spatial features are never dropped by an LLM.
 */
function buildDeterministicSceneGraph(hints, terrain, newModels, subjectPairs) {
  const stamps = [];
  const layout = [];
  const anchors = [];

  for (const { subj, modelId } of subjectPairs) {
    const p = subj.placement;
    if (!p) continue;
    if (p.op === 'hero_place') {
      if (p.plateauH && terrain.feature !== 'lake') {
        stamps.push({
          type: 'plateau',
          x: p.at[0],
          z: p.at[1],
          radius: Math.max(5.5, (p.flattenRadius || 4.8) + 1.8),
          height: p.plateauH,
          blend: 4.5,
        });
      }
      layout.push({
        op: 'hero_place',
        model: modelId,
        at: [...p.at],
        zone: p.zone || 'land',
        ...(p.flattenRadius ? { flattenRadius: p.flattenRadius } : {}),
      });
      if (p.zone !== 'water' && p.zone !== 'shore') anchors.push([...p.at]);
    } else if (p.op === 'cluster') {
      if (p.plateauH && terrain.feature !== 'lake') {
        stamps.push({
          type: 'plateau',
          x: p.around[0],
          z: p.around[1],
          radius: Math.min(15, p.radius + 3.2),
          height: p.plateauH,
          blend: 4.8,
        });
      }
      layout.push({
        op: 'cluster',
        model: modelId,
        around: [...p.around],
        count: p.count,
        radius: p.radius,
        spacing: p.spacing || 5.0,
        facing: p.facing || 'center',
        ...(p.flattenRadius ? { flattenRadius: p.flattenRadius } : {}),
      });
      anchors.push([...p.around]);
    } else if (p.op === 'line_along') {
      layout.push({
        op: 'line_along',
        model: modelId,
        from: [...p.from],
        to: [...p.to],
        count: p.count,
        offset: p.offset ?? 0,
        jitter: 0.3,
        facing: p.facing || 'along',
      });
    } else if (p.op === 'ring_around') {
      layout.push({
        op: 'ring_around',
        model: modelId,
        center: [...p.center],
        radius: p.radius,
        count: p.count,
        facing: p.facing || 'inward',
      });
    }
  }

  // Connect key landmarks or honor explicit path wishes with a gravel path stamp
  if (hints.wantsPath || anchors.length >= 2) {
    const pts = anchors.length >= 2
      ? [anchors[0], [(anchors[0][0] + anchors[1][0]) * 0.5, (anchors[0][1] + anchors[1][1]) * 0.5 + 2.5], anchors[1]]
      : [[-12, 10], [-2, 3], [11, -8]];
    stamps.push({ type: 'path', points: pts, width: 2.8 });
    // If the player asked for lanterns AND we have a path, align lanterns along that exact path
    const lanternLayout = layout.find((l) => l.op === 'line_along' && l.model.includes('lantern'));
    if (lanternLayout && pts.length >= 2) {
      lanternLayout.from = [...pts[0]];
      lanternLayout.to = [...pts[pts.length - 1]];
    }
  }

  // Waterfall / river stamp on main tile (unless moved to a dedicated mountain subtile when extent >= 3)
  const mainHasWaterfall = hints.wantsWaterfall && terrain.extent < 3;
  const mainHasCave = hints.wantsCave && terrain.extent < 3;
  if (mainHasWaterfall) {
    stamps.push({ type: 'peak', x: -13, z: -13, radius: 11, height: Math.max(10.5, terrain.peak) });
    stamps.push({ type: 'river_fall', from: [-13, -13], to: [12, 15], width: 2.6, cliffDrop: 5.5 });
  }
  if (mainHasCave) {
    stamps.push({ type: 'peak', x: 11, z: -12, radius: 10.5, height: Math.max(10, terrain.peak) });
    stamps.push({
      type: 'cave',
      x: 11,
      z: -6,
      dir: [0.18, -0.98],
      length: 17,
      radius: 2.9,
      ...(hints.wantsCrystalCave ? { crystal: true } : {}),
    });
  }

  // For lakes, add a scenic flower/willow ring around the shore
  if (terrain.feature === 'lake') {
    const ringR = Math.min(22, (terrain.lakeRadius || 18) + 2.5);
    layout.push({
      op: 'ring_around',
      model: hints.waterStyle === 'rainbow' ? 'cc0_cherry' : 'cc0_willow_a',
      center: [0, 0],
      radius: ringR,
      count: 7,
      facing: 'inward',
    });
  }

  // Differentiated multi-tile functional zones (extent 2..4)
  const subtiles = [];
  if (terrain.extent >= 2) {
    // Subtile 1: Complementary flank (e.g. waterfall/cave cliff, lakeside blossom bank, or coastal headland)
    const st1Stamps = [];
    const st1Layout = [];
    const st1Props = [];
    if (hints.wantsWaterfall && !mainHasWaterfall) {
      st1Stamps.push({ type: 'peak', x: -8, z: -12, radius: 13, height: Math.max(13, terrain.peak + 3) });
      st1Stamps.push({ type: 'river_fall', from: [-8, -12], to: [12, 16], width: 2.8, cliffDrop: 6.2 });
    }
    if (hints.wantsCave && !mainHasCave) {
      st1Stamps.push({ type: 'peak', x: 10, z: -8, radius: 11.5, height: Math.max(11.5, terrain.peak + 2) });
      st1Stamps.push({
        type: 'cave',
        x: 9,
        z: 1,
        dir: [0.15, -0.99],
        length: 19,
        radius: 3.0,
        ...(hints.wantsCrystalCave ? { crystal: true } : {}),
      });
    }
    if (st1Stamps.length === 0) {
      st1Stamps.push({ type: 'peak', x: 6, z: -6, radius: 11, height: Math.max(8.5, terrain.peak * 1.15) });
      st1Stamps.push({ type: 'path', points: [[-18, 4], [0, 2], [12, -4]], width: 2.4 });
    }
    if (hints.extraModels.some((m) => m.model === 'cc0_cherry')) {
      st1Layout.push({ op: 'cluster', model: 'cc0_cherry', around: [-4, 6], count: 6, radius: 11, spacing: 4.2, facing: 'random' });
    } else if (terrain.biome === 'snow' || terrain.biome === 'glacier') {
      st1Layout.push({ op: 'cluster', model: 'cc0_pine_snow', around: [-4, 6], count: 7, radius: 12, spacing: 4.0, facing: 'random' });
    }
    subtiles.push({
      role: hints.wantsWaterfall || hints.wantsCave ? '瀑洞山崖区' : '高地林坡区',
      name: hints.wantsWaterfall || hints.wantsCave ? `${terrain.name.slice(0, 3)}瀑崖` : `${terrain.name.slice(0, 3)}林坡`,
      biome: hints.wantsWaterfall || hints.wantsCave ? (terrain.biome === 'beach' ? 'highland' : terrain.biome) : terrain.biome,
      land: Math.max(0.82, terrain.land - 0.04),
      peak: Math.min(18, Math.max(9.5, terrain.peak + 2.5)),
      rough: Math.min(0.75, terrain.rough + 0.1),
      stamps: st1Stamps,
      layout: st1Layout,
      props: st1Props,
    });
  }

  if (terrain.extent >= 3) {
    // Subtile 2: Scenic blossom meadow / quiet cove / coastal grove flank
    const isLake = terrain.feature === 'lake';
    const st2Stamps = isLake
      ? [{ type: 'plateau', x: 0, z: 0, radius: 11, height: 3.4, blend: 5 }]
      : [{ type: 'basin', x: 8, z: 8, radius: 9, depth: 2.2 }, { type: 'path', points: [[-14, -4], [0, 2], [10, 8]], width: 2.4 }];
    const st2Layout = [
      {
        op: 'ring_around',
        model: hints.extraModels.some((m) => m.model === 'cc0_cherry') ? 'cc0_cherry' : 'cc0_flower_b',
        center: [0, 0],
        radius: 10,
        count: 8,
        facing: 'inward',
      },
    ];
    subtiles.push({
      role: isLake ? '环湖花岸区' : '静谧海湾林苑',
      name: isLake ? `${terrain.name.slice(0, 3)}花岸` : `${terrain.name.slice(0, 3)}静湾`,
      biome: terrain.biome === 'highland' || terrain.biome === 'volcanic' ? terrain.biome : 'meadow',
      land: Math.max(0.78, terrain.land - 0.08),
      peak: Math.max(3.5, terrain.peak * 0.65),
      rough: Math.max(0.24, terrain.rough - 0.08),
      stamps: st2Stamps,
      layout: st2Layout,
      props: [
        { model: 'cc0_flower_a', n: 70, minH: 0.7, maxH: 12, maxSlope: 0.55, spacing: 1.2 },
        { model: 'cc0_flower_b', n: 70, minH: 0.7, maxH: 12, maxSlope: 0.55, spacing: 1.2 },
      ],
    });
  }

  if (terrain.extent >= 4) {
    // Subtile 3: Distant ridge / sentinel peak completing the 2x2 macro block
    subtiles.push({
      role: '远望山脊区',
      name: `${terrain.name.slice(0, 3)}远脊`,
      biome: terrain.biome === 'meadow' ? 'highland' : terrain.biome,
      land: Math.max(0.76, terrain.land - 0.06),
      peak: Math.min(20, terrain.peak + 4),
      rough: Math.min(0.8, terrain.rough + 0.14),
      feature: 'peak',
      stamps: [{ type: 'peak', x: 4, z: -4, radius: 14, height: Math.min(20, terrain.peak + 5) }],
      layout: [],
      props: [],
    });
  }

  return { stamps, layout, subtiles };
}

/** Local deterministic fallback when AI is disabled or unreachable — builds full Scene Graph + real/built-in 3D GLB! */
let _fusionRouterPromise = null;
async function routeWishWithLocalModel(wish) {
  if (!wish || !wish.trim()) return null;
  try {
    if (!_fusionRouterPromise) {
      _fusionRouterPromise = import('../training/fusion_router.mjs')
        .then((mod) => new mod.MistIslesFusionRouter().init())
        .catch((err) => {
          console.warn('[region] fusion router init failed:', err?.message || err);
          return null;
        });
    }
    const router = await _fusionRouterPromise;
    if (!router) return null;
    return await router.predict(wish);
  } catch {
    return null;
  }
}

export function buildLocalPlan(payload, catalog, mlHint = null) {
  const wish = (payload.wish || '').trim();
  const hints = detectWishHints(wish);
  if (mlHint?.flags?.length) {
    const fl = new Set(mlHint.flags);
    if (fl.has('waterfall')) hints.wantsWaterfall = true;
    if (fl.has('cave')) hints.wantsCave = true;
    if (fl.has('path')) hints.wantsPath = true;
    if (fl.has('crystal_magic') && hints.wantsCave) hints.wantsCrystalCave = true;
    const ensureSubject = (ids) => {
      if (!hints.subjects.some((s) => ids.includes(s.id))) {
        const found = CUSTOM_SUBJECTS.find((s) => ids.includes(s.id));
        if (found) hints.subjects.push(found);
      }
    };
    if (fl.has('village')) ensureSubject(['ai_cottage']);
    if (fl.has('tower_castle')) ensureSubject(['ai_rainbow_castle', 'ai_castle', 'ai_lighthouse', 'ai_windmill']);
    if (fl.has('shrine_pagoda')) ensureSubject(['ai_torii', 'ai_pagoda']);
    if (fl.has('boat_harbor')) ensureSubject(['ai_ship']);
    if (fl.has('crystal_magic') && !hints.subjects.some((s) => s.id === 'ai_rainbow_castle')) {
      ensureSubject(['ai_crystal_tower', 'ai_prism_cluster', 'ai_rainbow_arch']);
    }
  }
  const natural = payload.climate?.biome || 'meadow';
  const biome = (mlHint?.biome && BIOMES.includes(mlHint.biome))
    ? mlHint.biome
    : (hints.biome || (natural === 'ocean' && wish ? 'meadow' : natural));
  const feature = (mlHint?.feature && mlHint.feature !== 'none' && ['volcano', 'peak', 'crater', 'pond', 'lake'].includes(mlHint.feature))
    ? mlHint.feature
    : (hints.feature ?? 'none');
  const extent = (mlHint?.extent >= 1 && mlHint?.extent <= 4) ? mlHint.extent : hints.scale.extent;
  const extentWhy = mlHint
    ? `本地三路融合小模型判定 ${extent} 格（${BIOME_LABEL[biome] || biome}）`
    : hints.scale.why;
  const land = biome === 'ocean'
    ? 0.28
    : feature === 'lake'
      ? 0.91
      : Math.max(0.84, hints.preset?.land ?? 0.86);
  const peak = feature === 'lake' ? 4.6 : (hints.preset?.peak ?? (biome === 'highland' || biome === 'snow' || biome === 'volcanic' ? 12.5 : 6.5));
  const rough = feature === 'lake' ? 0.28 : Math.min(0.55, hints.preset?.rough ?? 0.40);
  const lakeRadius = feature === 'lake' ? (extent >= 3 ? 21 : extent === 2 ? 18 : 15) : undefined;
  const cleanedWish = wish
    .replace(/^(?:一座|一个|一片|一条|建有|拥有|带有|充满|有)+/g, '')
    .replace(/[，。！？、,.!?\s]+/g, '');
  const shortWish =
    cleanedWish.length <= 6
      ? cleanedWish
      : `${cleanedWish.slice(0, 2)}${cleanedWish.slice(-2)}`;
  const name = shortWish.length >= 2 ? shortWish : (BIOME_LABEL[biome] || '浮雾新屿');

  const chosenSubjects = hints.subjects.slice(0, 3);
  const new_models = chosenSubjects.map((s) => ({
    id: `${s.id}_${Math.abs(payload.tile.x * 31 + payload.tile.z * 17) % 97}`,
    name: s.name,
    kind: s.landmark ? 'landmark' : 'detail',
    ...(s.target_height ? { target_height: s.target_height } : {}),
    parts: s.parts,
  }));

  const terrain = {
    name,
    biome,
    land,
    peak,
    rough,
    extent,
    extentWhy,
    feature,
    waterStyle: (mlHint?.water && WATER_STYLES.includes(mlHint.water) && mlHint.water !== 'normal') ? mlHint.water : hints.waterStyle,
    waterColor: hints.waterColor ?? ({ rainbow: '#ff72d2', emerald: '#1de6a6', rose: '#ff7ab8', celestial: '#46a8ff', amber: '#ffb446', crystal: '#42e8ff' }[mlHint?.water] || undefined),
    lakeRadius,
    accent: hints.waterColor ?? ({ rainbow: '#ff72d2', emerald: '#1de6a6', rose: '#ff7ab8', celestial: '#46a8ff', amber: '#ffb446', crystal: '#42e8ff' }[mlHint?.water] || undefined),
  };

  const subjectPairs = chosenSubjects.map((subj, idx) => ({ subj, modelId: new_models[idx].id }));
  const sg = buildDeterministicSceneGraph(hints, terrain, new_models, subjectPairs);
  const placedInLayout = new Set(sg.layout.map((l) => l.model));

  const props = [...hints.extraModels];
  for (let i = 0; i < new_models.length; i++) {
    if (placedInLayout.has(new_models[i].id)) continue;
    const subj = chosenSubjects[i];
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
    terrain: { ...terrain, stamps: sg.stamps, subtiles: sg.subtiles },
    layout: sg.layout,
    props,
    new_models,
  };
}

/**
 * Full 3-layer spatial Scene Graph region generation job.
 */
export async function generateRegion(payload, opts) {
  const { aiConfig, blenderConfig = {}, genDir, signal, onStage } = opts;
  const catalog = loadCatalog(genDir);
  const validIds = new Set(Object.keys(catalog.all));
  const wish = (payload.wish || '').trim();
  const hints = detectWishHints(wish);
  const useAi = !!(aiConfig?.enabled && aiConfig?.base_url && aiConfig?.model && aiConfig?.key);
  const blenderInfo = blender.status(blenderConfig.path || '');
  const useRealBlender = blenderInfo.realBlender && blenderConfig.preferReal !== false;

  let terrain = null;
  let props = [];
  let layout = [];
  let newModels = [];
  let sourceLabel = '本地空间场景图生成';
  const notes = [];

  if (useAi) {
    try {
      // ---- Layer 1: Terrain, Terrain Stamps, Multi-Tile Zoning & Scale ----
      onStage?.('terrain_plan', '第 1 层：AI 正在规划区域规模、地形图章与功能分区…', 0.14);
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
      const finalLand = finalBiome === 'ocean' ? Math.min(0.42, rawLand) : hints.feature === 'lake' ? Math.max(0.88, rawLand) : Math.max(0.84, rawLand);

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

      const aiStamps = sanitizeStamps(tRaw.stamps);

      terrain = {
        name: String(tRaw.name || '').trim().slice(0, 12) || BIOME_LABEL[finalBiome] || '浮雾新屿',
        biome: finalBiome,
        land: finalLand,
        peak: finalFeature === 'lake' ? clamp(tRaw.peak, 2.5, 7.5, 4.6) : clamp(tRaw.peak, 1.5, 22, hints.preset?.peak ?? 7.5),
        rough: finalFeature === 'lake' ? clamp(tRaw.rough, 0.18, 0.42, 0.28) : clamp(tRaw.rough, 0.15, 0.55, Math.min(0.55, hints.preset?.rough ?? 0.42)),
        extent: finalExtent,
        extentWhy: finalExtentWhy,
        feature: finalFeature,
        waterStyle: finalWaterStyle,
        waterColor: finalWaterColor,
        lakeRadius,
        accent: /^#[0-9a-f]{6}$/i.test(String(tRaw.accent || '')) ? tRaw.accent : finalWaterColor,
        stamps: aiStamps,
        rawSubtiles: Array.isArray(tRaw.subtiles) ? tRaw.subtiles : [],
      };
      sourceLabel = `AI 场景图创作 · ${aiConfig.model}`;
      if (tRaw.plan_summary) notes.push(String(tRaw.plan_summary));
      notes.push(`自动规划规模：${finalExtent} 格（${finalExtentWhy}）`);
      console.log(`[region] Layer 1 (${aiConfig.model}): name=${terrain.name} biome=${terrain.biome} extent=${terrain.extent} stamps=${aiStamps.length}`);

      // ---- Layer 2 & 3: Explicit Scene Graph Layout + Prefabs + Custom Missing Models ----
      onStage?.('model_plan', `第 2 层：正在为「${terrain.name}」编排空间构图与专属 3D 模型…`, 0.42);
      const pPrompt = propsAndModelsPrompt(payload, terrain, catalog, useRealBlender);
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
      layout = sanitizeLayout(pRaw.layout, validIds, newIds);
      props = sanitizeProps(pRaw.props, validIds, newIds);

      // Respect the LLM's decision on whether/how to invoke Blender:
      // only backfill a custom model when the LLM returned zero new_models despite an explicit architectural landmark wish.
      const guaranteedPairs = [];
      if (newModels.length === 0) {
        for (const subj of hints.subjects.slice(0, 3)) {
          const fid = `${subj.id}_${Date.now().toString(36).slice(-3)}`;
          newModels.push({
            id: fid,
            name: subj.name,
            kind: subj.landmark ? 'landmark' : 'detail',
            ...(subj.target_height ? { target_height: subj.target_height } : {}),
            parts: subj.parts,
          });
          newIds.add(fid);
          guaranteedPairs.push({ subj, modelId: fid });
        }
      }

      // Merge guaranteed Scene Graph stamps/layout/subtiles for explicitly requested features
      const detSG = buildDeterministicSceneGraph(hints, terrain, newModels, guaranteedPairs);
      const allStamps = [...terrain.stamps];
      for (const ds of detSG.stamps) {
        if (ds.type === 'river_fall' && !allStamps.some((s) => s.type === 'river_fall') && !terrain.rawSubtiles.some((st) => st?.stamps?.some?.((s) => s.type === 'river_fall'))) {
          allStamps.push(ds);
        } else if (ds.type === 'cave' && !allStamps.some((s) => s.type === 'cave') && !terrain.rawSubtiles.some((st) => st?.stamps?.some?.((s) => s.type === 'cave'))) {
          allStamps.push(ds);
        } else if (ds.type === 'path' && hints.wantsPath && !allStamps.some((s) => s.type === 'path')) {
          allStamps.push(ds);
        } else if (ds.type === 'plateau' && !allStamps.some((s) => s.type === 'plateau' && Math.hypot(s.x - ds.x, s.z - ds.z) < 8)) {
          allStamps.push(ds);
        }
      }
      terrain.stamps = allStamps.slice(0, 8);

      for (const dl of detSG.layout) {
        if (!layout.some((l) => l.model === dl.model)) {
          layout.push(dl);
        }
      }

      // Guarantee every custom model built is placed either in layout or in props
      for (const nm of newModels) {
        if (!layout.some((l) => l.model === nm.id) && !props.some((p) => p.model === nm.id)) {
          layout.push({
            op: 'hero_place',
            model: nm.id,
            at: [0, -4],
            zone: 'land',
            flattenRadius: 4.5,
          });
        }
      }

      // Sanitize AI subtiles or backfill deterministic functional zones for extent >= 2
      const aiSubtiles = sanitizeSubtiles(terrain.rawSubtiles, terrain.extent, terrain.biome, validIds, newIds);
      const mergedSubtiles = [...aiSubtiles];
      for (let i = mergedSubtiles.length; i < detSG.subtiles.length; i++) {
        mergedSubtiles.push(detSG.subtiles[i]);
      }
      terrain.subtiles = mergedSubtiles;
      delete terrain.rawSubtiles;

      // Boost explicit flora keywords from prompt if absent
      for (const boost of hints.extraModels) {
        if (!props.some((p) => p.model === boost.model)) props.push(boost);
      }
      console.log(`[region] Layer 2/3 (${aiConfig.model}): layout=${layout.length} props=${props.length} subtiles=${terrain.subtiles.length} new_models=${newModels.map((m) => m.id).join(',')}`);
    } catch (e) {
      if (signal?.aborted || String(e?.message).includes('取消')) throw e;
      console.warn('[region] AI fallback:', e?.message || e);
      notes.push(`AI 调用回退：${e?.message || e}`);
      const mlHint = await routeWishWithLocalModel(wish);
      const local = buildLocalPlan(payload, catalog, mlHint);
      terrain = local.terrain;
      layout = local.layout;
      props = local.props;
      newModels = local.new_models;
      sourceLabel = mlHint ? '本地三路融合小模型（AI 回退）' : '内置空间场景图（AI 暂不可用）';
    }
  } else {
    onStage?.('terrain_plan', '第 1 层：本地三路融合小模型正在解析意象、地形与生态分区…', 0.28);
    const mlHint = await routeWishWithLocalModel(wish);
    const local = buildLocalPlan(payload, catalog, mlHint);
    terrain = local.terrain;
    layout = local.layout;
    props = local.props;
    newModels = local.new_models;
    if (mlHint) {
      sourceLabel = '本地三路融合小模型（BGE-ONNX）';
      notes.push(`本地语义路由：地貌=${mlHint.biome} · 尺度=${mlHint.extent}格 · 水体=${mlHint.water} · 地标=${mlHint.feature}${mlHint.flags?.length ? ` · 要素=${mlHint.flags.join('/')}` : ''}`);
    }
  }

  // ---- Layer 3 Execution: Build custom GLB models with Real Blender CLI or Built-in Node Fallback ----
  let builtModels = [];
  let activeEngine = useRealBlender ? 'blender-cli' : 'builtin-node';
  let activeRealBlender = useRealBlender;
  let activeEngineLabel = useRealBlender ? blenderInfo.engineLabel : '内置 Node 3D 兜底';

  if (newModels.length) {
    onStage?.(
      'blender',
      `第 3 层：${useRealBlender ? 'Blender CLI' : '内置 Node 3D 兜底'} 正在铸造 ${newModels.length} 个新模型…`,
      0.68,
    );
    try {
      const res = await blender.buildModels(
        { models: newModels },
        genDir,
        { signal, customPath: blenderConfig.path || '', preferReal: blenderConfig.preferReal !== false },
      );
      builtModels = res.built || [];
      activeEngine = res.engine || activeEngine;
      activeRealBlender = !!res.realBlender;
      activeEngineLabel = res.engineLabel || activeEngineLabel;
      if (builtModels.length) {
        notes.push(`${activeEngineLabel} 新建模型：${builtModels.map((m) => m.name || m.label).join('、')}`);
      }
    } catch (e) {
      if (signal?.aborted || String(e?.message).includes('取消')) throw e;
      console.warn('[region] 3D model build error:', e?.message || e);
      notes.push(`自定义模型生成失败：${e?.message || e}`);
      const failedIds = new Set(newModels.map((m) => m.id));
      props = props.filter((p) => !failedIds.has(p.model));
      layout = layout.filter((l) => !failedIds.has(l.model));
    }
  } else {
    onStage?.('assemble', '第 3 层：正在校验空间场景图与地形图章…', 0.78);
  }

  const stampCount = (terrain.stamps?.length || 0) + (terrain.subtiles || []).reduce((s, st) => s + (st.stamps?.length || 0), 0);
  const layoutCount = layout.length + (terrain.subtiles || []).reduce((s, st) => s + (st.layout?.length || 0), 0);
  if (stampCount > 0 || layoutCount > 0) {
    notes.push(`场景图：${stampCount} 个地形图章 · ${layoutCount} 条显式构图${terrain.subtiles?.length ? ` · ${terrain.subtiles.length + 1} 个功能分区` : ''}`);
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
    ...(terrain.stamps?.length ? { stamps: terrain.stamps } : {}),
    ...(layout.length ? { layout } : {}),
    ...(terrain.subtiles?.length ? { subtiles: terrain.subtiles } : {}),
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
      engine: activeEngine,
      realBlender: activeRealBlender,
      engineLabel: activeEngineLabel,
      sceneGraph: {
        stamps: stampCount,
        layout: layoutCount,
        subtiles: (terrain.subtiles?.length || 0) + 1,
      },
      notes,
    },
  };
}

/**
 * Layer 4 (Optional): VLM Vision-in-the-Loop Critique.
 * Inspects 2 lightweight screenshots of the newly rendered region against the player's wish
 * and emits at most 1 conservative JSON patch (`addStamps`, `addLayout`, `moveLayout`, `removeLayoutIndices`).
 * Automatically and silently skips when AI is disabled or the configured model doesn't support vision.
 */
export async function critiqueRegion(payload, opts) {
  const { aiConfig, genDir, signal } = opts;
  const images = Array.isArray(payload?.images) ? payload.images.filter((s) => typeof s === 'string' && s.length > 64).slice(0, 2) : [];
  if (!aiConfig?.enabled || !aiConfig?.base_url || !aiConfig?.model || !aiConfig?.key) {
    return { ok: true, skipped: true, reason: '未配置外部 AI，跳过 VLM 视觉自检' };
  }
  if (!images.length) {
    return { ok: true, skipped: true, reason: '未收到视觉截图' };
  }

  const catalog = loadCatalog(genDir);
  const validIds = new Set(Object.keys(catalog.all));
  const spec = payload.spec || {};
  const wish = String(payload.wish || spec.name || '').trim();
  const currentLayout = Array.isArray(spec.layout) ? spec.layout : [];

  const system = `你是《浮雾群岛》的【视觉质检裁判（VLM Critic）】。
你会看到刚生成的 3D 岛屿的 2 张实机视角截图（高空俯视 + 地面近景），以及玩家原始提示词和当前空间布局 JSON。
请仔细检查：
1. 核心地标/建筑是否悬空、沉水、严重遮挡或遗漏了提示词中的重要景观？
2. 构图层次与可读性是否清晰？
如果整体已经良好且贴合提示词，请直接设 "pass": true 且 "patch": null（不要无意义瞎改！）。
只有发现明显视觉问题时，才设 "pass": false 并给出极简保守的 JSON 修补指令（最多移动 2 个布局、增加 2 个图章或 2 条构图）。

输出严格 JSON：
{
  "score": 1到10的整数,
  "pass": true或false,
  "feedback": "25字以内中文质检评语",
  "patch": null 或 {
    "addStamps": [ { "type":"plateau"|"path"|"peak"|"basin", ... } ],
    "moveLayout": [ { "index": 0, "at": [x, z] } ],
    "addLayout": [ { "op":"hero_place"|"cluster"|"line_along"|"ring_around", "model":"已有或本次模型id", ... } ],
    "removeLayoutIndices": [ 0 ]
  }
}`;

  const user = JSON.stringify({
    player_wish: wish,
    biome: spec.biome,
    feature: spec.feature || 'none',
    stamps: (spec.stamps || []).slice(0, 8),
    layout: currentLayout.slice(0, 12).map((l, idx) => ({ index: idx, ...l })),
    referee_report: payload.refereeReport || null,
  });

  try {
    const res = await ai.chat(aiConfig, {
      system,
      user,
      images,
      maxTokens: 2048,
      temperature: 0.2,
      json: true,
      signal,
      timeoutMs: 45_000,
    });
    const raw = ai.extractJson(res.content);
    const score = Math.round(clamp(raw.score, 1, 10, 8));
    const pass = raw.pass !== false;
    const feedback = String(raw.feedback || (pass ? '视觉构图通过检验' : '已提出轻量构图微调建议')).slice(0, 64);

    let patch = null;
    if (!pass && raw.patch && typeof raw.patch === 'object') {
      const addStamps = sanitizeStamps(raw.patch.addStamps).slice(0, 2);
      const addLayout = sanitizeLayout(raw.patch.addLayout, validIds, new Set()).slice(0, 2);
      const moveLayout = Array.isArray(raw.patch.moveLayout)
        ? raw.patch.moveLayout
            .slice(0, 3)
            .filter((m) => Number.isInteger(m?.index) && m.index >= 0 && m.index < currentLayout.length && Array.isArray(m.at))
            .map((m) => ({ index: m.index, at: clampVec2(m.at, -22, 22, [0, 0]) }))
        : [];
      const removeLayoutIndices = Array.isArray(raw.patch.removeLayoutIndices)
        ? raw.patch.removeLayoutIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < currentLayout.length).slice(0, 2)
        : [];
      if (addStamps.length || addLayout.length || moveLayout.length || removeLayoutIndices.length) {
        patch = { addStamps, addLayout, moveLayout, removeLayoutIndices };
      }
    }

    return { ok: true, skipped: false, score, pass, feedback, patch };
  } catch (e) {
    if (signal?.aborted || String(e?.message).includes('取消')) throw e;
    const msg = String(e?.message || e);
    // Gracefully skip if the user's model doesn't support multimodal image inputs
    const unsupported = /vision|image|multimodal|media|content.*string|400|422|unsupported/i.test(msg);
    return {
      ok: true,
      skipped: true,
      reason: unsupported ? '当前模型不支持视觉输入，已自动跳过 VLM 自检' : `视觉自检跳过：${msg.slice(0, 60)}`,
    };
  }
}
