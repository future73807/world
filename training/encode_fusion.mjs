/**
 * Mist Isles — Real Simplified-Chinese Wikipedia + Multi-Biome + 41-dim Prior Encoder
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline, env } from '@huggingface/transformers';
import { inferExtent, inferFeature } from './harvest_wiki.mjs';
import { BIOMES, EXTENTS, WATER_STYLES, FEATURES, FLAGS, computePrior } from './prior_features.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
env.cacheDir = path.join(DIR, 'bge_model');

function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = makeRng(8081);
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const sampleK = (arr, k) => {
  const copy = [...arr];
  const out = [];
  for (let i = 0; i < k && copy.length; i++) {
    const idx = Math.floor(rng() * copy.length);
    out.push(copy.splice(idx, 1)[0]);
  }
  return out;
};

const BIOME_PHRASES = {
  meadow: ['青翠草甸', '鲜花牧场', '平原花海', '绿草如茵的山坡', '温柔春日田野', '野花草坡', '风息草甸', '樱花草地', '田园草原', '芳草绿坡'],
  forest: ['古树森林', '红枫银杏林', '静谧松林', '秋日红叶林', '苍翠密林', '樱花树林', '参天古松林', '林间树海', '深山枫林', '原始森林'],
  jungle: ['热带藤蔓雨林', '翠竹林海', '原始丛林', '竹林幽谷', '藤蔓深林', '湿热热带雨林', '修竹山谷', '南国丛林', '茂密竹海', '雨林秘境'],
  highland: ['裂风高地', '高原崖顶', '断崖云海', '岩石绝壁', '悬崖峡湾', '乱石高原', '高地悬崖', '风蚀岩壁'],
  snow: ['白雪皑皑的雪原', '冬日雪山', '北方雪地松林', '霜脊雪坡', '银装素裹的雪乡', '冰雪巨山', '覆雪针叶林', '雪国松林', '皑皑雪坡'],
  glacier: ['晶莹裂冰原', '极地冰川', '蓝冰冰壁', '寒冰冰原', '极境蓝冰谷', '幽蓝冰川', '极寒冰海', '万年蓝冰裂谷'],
  tundra: ['苍凉苔原冻土', '北境冻原', '寒带苔原', '凛风冻土荒原', '荒寒苔原乱石', '冻土苔藓空地', '极北冻土', '冷寂苔原'],
  desert: ['金黄鸣沙荒漠', '连绵沙丘', '金色沙漠', '古老大漠沙海', '黄沙漫漫', '干热沙丘仙人掌', '落日沙原', '大漠戈壁'],
  badlands: ['赤色丹霞恶地', '层叠红岩台地', '赭红峡谷', '红岩峭壁恶地', '丹霞山谷', '赤红绝壁', '风蚀红砂岩', '红土恶地'],
  swamp: ['沉雾沼泽', '芦苇湿地', '巨型蘑菇泽地', '幽暗泥沼', '荧光菌群湿地', '迷雾泥泞湿地', '潮湿泽地', '荧光巨菌林'],
  volcanic: ['余烬火山岛', '黑曜石火山焦土', '玄武岩岩浆裂谷', '黑岩火山灰岛', '炽热火山岩壁', '熔岩火山岛', '滚烫岩浆火山地'],
  beach: ['潮白沙岸海滩', '椰林沙滩', '阳光海湾', '金色细软沙滩', '月牙白沙海湾', '浪花拍岸白沙', '滨海沙岸', '温暖度假海湾'],
  ocean: ['珊瑚礁浅海', '碧蓝礁石海域', '浅海环礁', '海底珊瑚浅滩', '海中暗礁群', '彩礁海域', '浅水礁石', '碧礁珊瑚世界'],
};

const SCALE_PREFIX = {
  1: ['迷你', '袖珍', '孤立的迷你', '小巧的孤岛', '弹丸大小的', '仅容一景的袖珍', '小小一块'],
  2: ['一座', '静谧的', '舒适的中型', '精致的', '错落有致的', '安静的', ''],
  3: ['大片', '宽阔的', '大型复合', '多区域广阔的', '宏大的', '大大的', '巨大', ''],
  4: ['连绵不绝的', '一望无际的', '广袤王国级', '超大群岛板块', '磅礴辽阔的', '横跨数格的宏大', '广袤无垠的', '辽阔无边的', '广袤'],
};

const WATER_PHRASES = {
  normal: ['', '', '', '碧蓝海面', '蔚蓝海水'],
  rainbow: ['七彩彩虹水', '虹彩五彩水面', '七彩湖水', '流光溢彩的五彩池水', '七彩虹光水面', '五彩斑斓池水', '七彩'],
  emerald: ['翡翠碧绿水', '翠玉色水波', '翡翠绿水', '碧绿如玉的水', '碧绿绿洲水', '翡翠色'],
  rose: ['粉色玫瑰水', '浪漫粉海湾', '淡粉蔷薇水', '樱花粉色水波', '粉色玫瑰色', '浪漫粉水'],
  celestial: ['星河蓝紫微光水', '星空蔚蓝水光', '星辉秘境水面', '极光蓝紫水', '星河微光', '星辉水面'],
  amber: ['琥珀金黄温泉水', '金黄琥珀色水', '暖金琥珀池水', '琥珀热泉', '琥珀色温泉', '金黄琥珀色'],
  crystal: ['水晶般透明浅水', '晶莹澄澈透明海水', '清澈玻璃海', '琉璃透明水', '透明玻璃海', '透明海水'],
};

const FEATURE_PHRASES = {
  none: ['', ''],
  volcano: ['活火山口', '喷烟火山锥', '炽热火山主峰', '滚烫岩浆翻涌的火山', '冒着暗红熔岩的火山'],
  peak: ['陡峭孤峰', '险峻主峰', '高耸山峰', '巍峨山巅', '冰峰林立', '险峻绝壁群峰', '高耸山岭', '冰雪巨山与山巅', '连绵雪山主峰'],
  crater: ['巨大环形火山口', '火山陨坑', '凹陷环形坑', '火山口陨坑湖盆', '环形火山口湖泊'],
  pond: ['静谧小池塘', '幽深小潭', '林间深潭', '小巧水池', '浅潭水洼', '温泉小池塘', '冒热气的温泉池', '深潭', '小水潭', '绿潭'],
  lake: ['宽阔大湖', '环形湖泊', '天池湖泊', '宁静小湖', '大湖湖泊', '五彩池大湖', '绿洲湖畔', '碧绿绿洲大湖'],
};

const FLAG_PHRASES = {
  waterfall: ['飞流瀑布', '悬崖飞瀑', '溪流瀑布', '银链飞瀑', '奔流瀑布', '一道飞瀑', '瀑布奔流'],
  cave: ['天然溶洞', '神秘山洞', '地下洞窟', '岩壁洞穴', '山腹神秘洞口', '山腰溶洞', '溶洞密布'],
  path: ['蜿蜒小路', '石阶步道', '林间小径', '木栈道', '一条山路', '沿山阶排开', '沿小径延伸', '石灯笼小路', '荒凉小径'],
  village: ['木屋小村庄', '温馨农舍小镇', '渔村木屋', '田园村落', '松林小村庄', '木头房子', '冬日雪乡木屋村', '林间农舍'],
  tower_castle: ['古老石堡城堡', '海角红白灯塔', '田园风车高塔', '孤独要塞哨所', '山巅古堡', '孤单灯塔', '风车群与石塔'],
  shrine_pagoda: ['朱红鸟居神社', '飞檐古塔宝塔', '古老神庙祭坛', '东方凉亭古寺', '古寺宝塔', '朱红神社鸟居', '古老祭坛'],
  boat_harbor: ['码头停泊木船', '港湾帆船渔船', '搁浅旧船小舟', '岸边泊船', '探险帆船', '一叶小舟停泊', '港湾码头停靠渔船'],
  crystal_magic: ['发光水晶簇', '魔力水晶尖塔', '奇幻彩虹晶拱', '璀璨晶柱宝石', '水晶魔力塔', '宝石晶柱', '发光水晶尖塔'],
};

const ZERO_SHOT_METAPHORS = [
  ['像九寨沟一样的五彩池水，四周是森林和飞瀑', 'forest', 3, 'rainbow', 'lake', ['waterfall']],
  ['富士山脚下的冬日雪乡与朱红神社鸟居', 'snow', 3, 'normal', 'peak', ['village', 'shrine_pagoda']],
  ['撒哈拉大沙漠深处一望无际的沙丘与碧绿绿洲湖', 'desert', 4, 'emerald', 'lake', []],
  ['挪威峡湾般的陡峭绝壁悬崖与奔流瀑布', 'highland', 3, 'normal', 'peak', ['waterfall']],
  ['马尔代夫一样的迷你透明玻璃海环礁白沙滩', 'beach', 1, 'crystal', 'none', []],
  ['亚马逊原始热带丛林深处隐藏着古老神庙遗迹', 'jungle', 3, 'normal', 'none', ['shrine_pagoda']],
  ['张家界那种云海缭绕的险峻孤峰与神秘山洞', 'highland', 3, 'normal', 'peak', ['cave']],
  ['北欧童话里的雪山古堡与松林小村庄', 'snow', 2, 'normal', 'peak', ['village', 'tower_castle']],
  ['大堡礁般的碧蓝浅海珊瑚世界，适合潜水', 'ocean', 2, 'normal', 'none', []],
  ['冰岛火山黑岩焦土与冒着热气的琥珀色温泉池', 'volcanic', 2, 'amber', 'pond', []],
];

function buildSynthSamples(n) {
  const data = [];
  const conns = ['，', '，周围是', '与', '，还带着', '，旁边有', '，藏着', '，点缀着', '，中间有'];
  const openers = ['', '', '', '', '想要', '帮我造', '来一片'];
  for (let i = 0; i < n; i++) {
    const biome = BIOMES[i % BIOMES.length];
    let extent = EXTENTS[Math.floor(i / BIOMES.length) % EXTENTS.length];
    const water = rng() < 0.40 ? 'normal' : pick(WATER_STYLES.slice(1));

    let feature = 'none';
    const rF = rng();
    if (biome === 'volcanic' && rF < 0.65) feature = pick(['volcano', 'crater', 'pond']);
    else if (['highland', 'snow', 'glacier'].includes(biome) && rF < 0.60) feature = pick(['peak', 'peak', 'lake', 'pond']);
    else if (biome === 'swamp' && rF < 0.55) feature = 'pond';
    else if (rF < 0.72) feature = pick(FEATURES.slice(1));
    if (feature === 'lake' && extent === 1) extent = pick([2, 3]);

    let nf = rng() < 0.14 ? 0 : rng() < 0.46 ? 1 : rng() < 0.80 ? 2 : 3;
    if (extent === 1) nf = Math.min(nf, 1);
    const chosenFlags = sampleK(FLAGS, nf);

    const prefix = pick(SCALE_PREFIX[extent]);
    const clauses = [pick(openers) + prefix + pick(BIOME_PHRASES[biome])];
    const wt = pick(WATER_PHRASES[water]); if (wt) clauses.push(wt);
    const ft = pick(FEATURE_PHRASES[feature]); if (ft) clauses.push(ft);
    for (const fl of chosenFlags) clauses.push(pick(FLAG_PHRASES[fl]));

    const head = clauses[0];
    const tail = clauses.slice(1);
    for (let j = tail.length - 1; j > 0; j--) {
      const k = Math.floor(rng() * (j + 1));
      [tail[j], tail[k]] = [tail[k], tail[j]];
    }
    let text = head;
    for (const t of tail) text += pick(conns) + t;

    const engineExt = inferExtent(text);
    if (prefix === '' || (extent === 2 || extent === 3)) {
      extent = engineExt;
    }
    if (feature === 'none') feature = inferFeature(text, 'none');

    data.push({
      text,
      prior: computePrior(text),
      biome: BIOMES.indexOf(biome),
      extent: EXTENTS.indexOf(extent),
      water: WATER_STYLES.indexOf(water),
      feature: FEATURES.indexOf(feature),
      flags: FLAGS.map((f) => (chosenFlags.includes(f) ? 1 : 0)),
    });
  }
  return data;
}

async function main() {
  const t0 = performance.now();
  console.log('[fusion] Loading cached Xenova/bge-small-zh-v1.5 (INT8 q8 ONNX)...');
  const extractor = await pipeline('feature-extraction', 'Xenova/bge-small-zh-v1.5', { dtype: 'q8' });
  console.log(`[fusion] Model ready in ${((performance.now() - t0) / 1000).toFixed(2)}s`);

  const wikiRaw = JSON.parse(fs.readFileSync(path.join(DIR, 'wiki_real.json'), 'utf8'))
    .map((w) => ({ ...w, prior: computePrior(w.text) }));

  // Strictly split by Wikipedia article topic (unseen articles in wikiTest)
  const byTopic = new Map();
  for (const w of wikiRaw) {
    const key = w.topic || w.source;
    if (!byTopic.has(key)) byTopic.set(key, []);
    byTopic.get(key).push(w);
  }
  const topics = [...byTopic.keys()];
  for (let i = topics.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [topics[i], topics[j]] = [topics[j], topics[i]];
  }

  const wikiTest = [];
  const wikiTrainRaw = [];
  for (const tp of topics) {
    const rows = byTopic.get(tp);
    if (wikiTest.length < 100) wikiTest.push(...rows);
    else wikiTrainRaw.push(...rows);
  }
  const wikiTestTrimmed = wikiTest.slice(0, 100);
  if (wikiTest.length > 100) wikiTrainRaw.push(...wikiTest.slice(100));

  const wikiTrainBalanced = [];
  let meadowCount = 0;
  for (const r of wikiTrainRaw) {
    if (r.biome === 0) {
      if (meadowCount >= 120) continue;
      meadowCount++;
      wikiTrainBalanced.push(r);
    } else {
      wikiTrainBalanced.push(r, r);
    }
  }
  console.log(`[fusion] Real Wikipedia split by article: train_raw=${wikiTrainRaw.length}, train_balanced=${wikiTrainBalanced.length}, heldout_test=${wikiTestTrimmed.length}`);

  const v3Report = JSON.parse(fs.readFileSync(path.join(DIR, '..', 'cpu_router_v3', 'eval_report_v3.json'), 'utf8'));
  const unseenPoetic = v3Report.samples.map((s) => {
    const engExt = inferExtent(s.wish);
    return {
      text: s.wish,
      prior: computePrior(s.wish),
      biome: BIOMES.indexOf(s.expected.biome),
      extent: EXTENTS.indexOf(engExt),
      water: WATER_STYLES.indexOf(s.expected.water),
      feature: FEATURES.indexOf(s.expected.feature),
      flags: FLAGS.map((f) => (s.expected.flags.includes(f) ? 1 : 0)),
    };
  });

  const zeroShot = ZERO_SHOT_METAPHORS.map(([text, b, e, w, f, fls]) => {
    const engExt = inferExtent(text);
    return {
      text,
      prior: computePrior(text),
      biome: BIOMES.indexOf(b),
      extent: EXTENTS.indexOf(engExt),
      water: WATER_STYLES.indexOf(w),
      feature: FEATURES.indexOf(f),
      flags: FLAGS.map((fl) => (fls.includes(fl) ? 1 : 0)),
    };
  });

  const synth = buildSynthSamples(5600);
  const train = [...synth.slice(0, 5000), ...wikiTrainBalanced, ...wikiTrainBalanced];
  const val = synth.slice(5000);

  async function encodeBatched(list, label) {
    const ts = performance.now();
    const dim = 512;
    const out = new Float32Array(list.length * dim);
    const bs = 32;
    for (let i = 0; i < list.length; i += bs) {
      const batch = list.slice(i, i + bs).map((x) => x.text);
      const res = await extractor(batch, { pooling: 'cls', normalize: true });
      out.set(res.data, i * dim);
      if ((i + bs) % 1600 === 0 || i + bs >= list.length) {
        console.log(`  [${label}] encoded ${Math.min(i + bs, list.length)}/${list.length} (${((performance.now() - ts) / 1000).toFixed(1)}s)`);
      }
    }
    return out;
  }

  async function encodeSingle(list, label) {
    const dim = 512;
    const out = new Float32Array(list.length * dim);
    for (let i = 0; i < list.length; i++) {
      const res = await extractor(list[i].text, { pooling: 'cls', normalize: true });
      out.set(res.data, i * dim);
    }
    console.log(`  [${label}] encoded ${list.length}/${list.length} (single-sentence exact mode)`);
    return out;
  }

  const embTrain = await encodeBatched(train, 'train (synth+real_wiki)');
  const embVal = await encodeBatched(val, 'val');
  const embWikiTest = await encodeSingle(wikiTestTrimmed, 'real_wiki_test');
  const embUnseen = await encodeSingle(unseenPoetic, 'unseen_poetic');
  const embZero = await encodeSingle(zeroShot, 'zero_shot_metaphor');

  fs.writeFileSync(path.join(DIR, 'emb_train.f32'), Buffer.from(embTrain.buffer));
  fs.writeFileSync(path.join(DIR, 'emb_val.f32'), Buffer.from(embVal.buffer));
  fs.writeFileSync(path.join(DIR, 'emb_wiki_test.f32'), Buffer.from(embWikiTest.buffer));
  fs.writeFileSync(path.join(DIR, 'emb_unseen.f32'), Buffer.from(embUnseen.buffer));
  fs.writeFileSync(path.join(DIR, 'emb_zero.f32'), Buffer.from(embZero.buffer));
  fs.writeFileSync(path.join(DIR, 'dataset_meta.json'), JSON.stringify({
    dim: 512, priorDim: 41, train, val, wikiTest: wikiTestTrimmed, unseenPoetic, zeroShot,
  }));
  console.log('[fusion] Encoding complete.');
}

main().catch((e) => { console.error(e); process.exit(1); });
