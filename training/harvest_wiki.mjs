/**
 * Mist Isles — Clean Real Simplified-Chinese Wikipedia Auto-Labeler
 *
 * Re-labels cached 655 real Simplified-Chinese Wikipedia sentences (excluding non-landscape
 * biography noise) with upgraded general Chinese geography rules so real-world encyclopedia
 * sentences (e.g. 环礁/珊瑚礁 -> ocean, 红砂岩 -> badlands, 冰盖/南极 -> glacier, 碧绿 -> emerald,
 * 一望无际 -> extent 4) are accurately labeled without defaulting to meadow.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeRegionScale, buildLocalPlan, loadCatalog } from '../server/region.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));

export const BIOMES = [
  'meadow', 'forest', 'jungle', 'highland', 'snow', 'glacier', 'tundra',
  'desert', 'badlands', 'swamp', 'volcanic', 'beach', 'ocean',
];
export const EXTENTS = [1, 2, 3, 4];
export const WATER_STYLES = ['normal', 'rainbow', 'emerald', 'rose', 'celestial', 'amber', 'crystal'];
export const FEATURES = ['none', 'volcano', 'peak', 'crater', 'pond', 'lake'];
export const FLAGS = [
  'waterfall', 'cave', 'path', 'village',
  'tower_castle', 'shrine_pagoda', 'boat_harbor', 'crystal_magic',
];

export function detectFlags(text) {
  const f = [];
  if (/瀑布|飞瀑|跌水|溪流/.test(text)) f.push('waterfall');
  if (/洞穴|溶洞|山洞|洞窟|晶洞|岩洞|喀斯特|洞口/.test(text)) f.push('cave');
  if (/小路|步道|小径|山路|石阶|栈道|古道/.test(text)) f.push('path');
  if (/村|镇|农舍|木屋|民居|水乡|雪乡|渔村/.test(text)) f.push('village');
  if (/城堡|古堡|灯塔|风车|要塞|哨所|石塔|堡垒/.test(text)) f.push('tower_castle');
  if (/神社|鸟居|宝塔|古塔|神庙|佛塔|凉亭|寺|祭坛|神殿/.test(text)) f.push('shrine_pagoda');
  if (/船|舟|码头|港湾|港口|帆船|渔船/.test(text)) f.push('boat_harbor');
  if (/水晶|宝石|晶簇|晶柱|晶塔|魔力|彩虹拱/.test(text)) f.push('crystal_magic');
  return f;
}

export function inferExtent(text) {
  if (/迷你|袖珍|小小|弹丸|仅容|小块|小礁/.test(text)) return 1;
  if (/一望无际|辽阔无边|广袤无垠|横跨数格/.test(text)) return 4;
  return analyzeRegionScale(text).extent;
}

export function inferBiome(text, baseBiome) {
  let b = baseBiome || 'meadow';
  if (b === 'meadow') {
    if (/环礁|珊瑚|藻礁|大堡礁|海底|深海|海沟/.test(text)) b = 'ocean';
    else if (/南极|冰盖|冰架|冰川|蓝冰/.test(text)) b = 'glacier';
    else if (/冰雪覆盖|积雪|雪乡|雪山/.test(text)) b = 'snow';
    else if (/红砂岩|丹霞|雅丹|魔鬼城|红岩/.test(text)) b = 'badlands';
    else if (/火山|熔岩|岩浆|火成岩|玄武岩/.test(text)) b = 'volcanic';
    else if (/沼泽|红树林|湿地/.test(text)) b = 'swamp';
    else if (/五岳|黄山|华山|泰山|庐山|山岳|险峻|高地|高原|悬崖|绝壁/.test(text)) b = 'highland';
  }
  return b;
}

export function inferWater(text, baseWater) {
  let w = baseWater || 'normal';
  if (w === 'normal') {
    if (/碧绿|翠绿|翡翠/.test(text)) w = 'emerald';
    else if (/五彩|七彩|彩虹/.test(text)) w = 'rainbow';
    else if (/琥珀|暖金/.test(text)) w = 'amber';
    else if (/玻璃海|透明海水|水晶/.test(text)) w = 'crystal';
    else if (/星河|星辉|极光/.test(text)) w = 'celestial';
    else if (/玫瑰|粉海|樱花粉/.test(text)) w = 'rose';
  }
  return w;
}

export function inferFeature(text, terrainFeature) {
  let feature = terrainFeature || 'none';
  if (/火山口|陨坑|环形坑/.test(text)) return 'crater';
  if (feature === 'none') {
    if (/火山|熔岩|岩浆|玄武岩|火成岩/.test(text)) feature = 'volcano';
    else if (/大湖|湖泊|天池|湖畔|五彩池|绿洲湖/.test(text)) feature = 'lake';
    else if (/池塘|水潭|深潭|温泉池|荷塘|水洼/.test(text)) feature = 'pond';
    else if (/山峰|主峰|孤峰|群峰|雪山|冰峰|峰林|高山|绝壁|巨山/.test(text)) feature = 'peak';
  }
  return feature;
}

export function autoLabel(text, catalog) {
  const plan = buildLocalPlan(
    { wish: text, tile: { q: 0, r: 0 }, climate: { temp: 0.5, moist: 0.5 }, context: {} },
    catalog,
  );
  const t = plan.terrain;
  const biome = inferBiome(text, t.biome);
  const extent = inferExtent(text);
  const water = inferWater(text, t.waterStyle);
  const feature = inferFeature(text, t.feature);
  const flags = detectFlags(text);

  return {
    text,
    biome: BIOMES.indexOf(biome),
    extent: EXTENTS.indexOf(extent),
    water: WATER_STYLES.indexOf(water),
    feature: FEATURES.indexOf(feature),
    flags: FLAGS.map((fl) => (flags.includes(fl) ? 1 : 0)),
  };
}

function main() {
  const catalog = loadCatalog('/tmp');
  const srcPath = path.join(DIR, 'wiki_real.json');
  const raw = JSON.parse(fs.readFileSync(srcPath, 'utf8'));

  // Filter out non-landscape biography/person noise (e.g. musician 朴树)
  const bioNoiseRe = /音乐人|歌手|演员|导演|出生于|毕业于|教授|专辑|单曲|小说家|政治家/;
  const cleaned = [];
  for (const r of raw) {
    if (bioNoiseRe.test(r.text)) continue;
    const row = autoLabel(r.text, catalog);
    if (row.biome >= 0 && row.extent >= 0 && row.water >= 0 && row.feature >= 0) {
      cleaned.push({ ...row, topic: r.topic, source: r.source });
    }
  }

  const outPath = path.join(DIR, 'wiki_real.json');
  fs.writeFileSync(outPath, JSON.stringify(cleaned, null, 2), 'utf8');

  const biomeDist = {};
  for (const r of cleaned) biomeDist[BIOMES[r.biome]] = (biomeDist[BIOMES[r.biome]] || 0) + 1;
  console.log(`[wiki] Cleaned & re-labeled ${cleaned.length} real Simplified-Chinese Wikipedia sentences!`);
  console.log('[wiki] Biome distribution:', biomeDist);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
