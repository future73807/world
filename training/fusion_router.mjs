/**
 * Mist Isles — Production Node.js Tri-Branch Residual Fusion Router
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline, env } from '@huggingface/transformers';
import { computePrior } from './prior_features.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const modelDir = path.join(DIR, 'bge_model');
env.cacheDir = modelDir;
const HAS_LOCAL_ONNX = fs.existsSync(path.join(modelDir, 'Xenova', 'bge-small-zh-v1.5', 'onnx', 'model_quantized.onnx'));
if (HAS_LOCAL_ONNX) {
  env.allowRemoteModels = false;
}

function extractNgrams(text) {
  const clean = String(text || '').trim().toLowerCase().replace(/[\s，。、；：！？""''（）()\[\]【】,.!?;:\-]+/g, ' ');
  const grams = [];
  for (const seg of clean.split(/\s+/)) {
    if (!seg) continue;
    const n = seg.length;
    for (let i = 0; i < n; i++) {
      grams.push(seg[i]);
      if (i + 2 <= n) grams.push(seg.slice(i, i + 2));
    }
  }
  return grams;
}

function vectorizeLex(text, vocab, idf) {
  const counts = new Map();
  for (const g of extractNgrams(text)) counts.set(g, (counts.get(g) || 0) + 1);
  const idxs = [];
  const vals = [];
  let normSq = 0;
  for (const [g, cnt] of counts.entries()) {
    const idx = vocab[g];
    if (idx !== undefined) {
      const v = (1 + Math.log(cnt)) * idf[idx];
      idxs.push(idx);
      vals.push(v);
      normSq += v * v;
    }
  }
  if (normSq > 1e-12) {
    const inv = 1 / Math.sqrt(normSq);
    for (let i = 0; i < vals.length; i++) vals[i] *= inv;
  }
  return { idxs, vals };
}

function matVecDense(x, W, b, relu = false) {
  const outDim = b.length;
  const out = new Float32Array(outDim);
  for (let j = 0; j < outDim; j++) out[j] = b[j];
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    if (xi === 0) continue;
    const row = W[i];
    for (let j = 0; j < outDim; j++) out[j] += xi * row[j];
  }
  if (relu) {
    for (let j = 0; j < outDim; j++) if (out[j] < 0) out[j] = 0;
  }
  return out;
}

function addMatVecDense(out, x, R) {
  const outDim = out.length;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    if (xi === 0) continue;
    const row = R[i];
    for (let j = 0; j < outDim; j++) out[j] += xi * row[j];
  }
  return out;
}

function matVecSparse(idxs, vals, W, b, relu = false) {
  const outDim = b.length;
  const out = new Float32Array(outDim);
  for (let j = 0; j < outDim; j++) out[j] = b[j];
  for (let k = 0; k < idxs.length; k++) {
    const xi = vals[k];
    const row = W[idxs[k]];
    for (let j = 0; j < outDim; j++) out[j] += xi * row[j];
  }
  if (relu) {
    for (let j = 0; j < outDim; j++) if (out[j] < 0) out[j] = 0;
  }
  return out;
}

function argmax(arr) {
  let bi = 0;
  for (let i = 1; i < arr.length; i++) if (arr[i] > arr[bi]) bi = i;
  return bi;
}

function sigmoid(x) {
  const c = Math.max(-20, Math.min(20, x));
  return 1 / (1 + Math.exp(-c));
}

export class MistIslesFusionRouter {
  constructor(modelPath = path.join(DIR, 'mist_isles_fusion.json')) {
    this.model = JSON.parse(fs.readFileSync(modelPath, 'utf8'));
    this.extractor = null;
  }

  async init() {
    if (!this.extractor) {
      this.extractor = await pipeline('feature-extraction', 'Xenova/bge-small-zh-v1.5', { dtype: 'q8', ...(HAS_LOCAL_ONNX ? { local_files_only: true } : {}) });
    }
    return this;
  }

  async predict(wish) {
    if (!this.extractor) await this.init();
    const res = await this.extractor(wish, { pooling: 'cls', normalize: true });
    const xSem = res.data;
    const { idxs, vals } = vectorizeLex(wish, this.model.vocab, this.model.idf);
    const xPri = computePrior(wish);
    const W = this.model.weights;

    const hSem = matVecDense(xSem, W.W_sem, W.b_sem, true);
    const hLex = matVecSparse(idxs, vals, W.W_lex, W.b_lex, true);
    const hPri = matVecDense(xPri, W.W_pri, W.b_pri, true);

    const cat = new Float32Array(hSem.length + hLex.length + hPri.length);
    cat.set(hSem, 0);
    cat.set(hLex, hSem.length);
    cat.set(hPri, hSem.length + hLex.length);

    const hFus = matVecDense(cat, W.W_fus, W.b_fus, true);
    const lB = addMatVecDense(matVecDense(hFus, W.W_biome, W.b_biome, false), xPri, W.R_biome);
    const lE = addMatVecDense(matVecDense(hFus, W.W_extent, W.b_extent, false), xPri, W.R_extent);
    const lW = addMatVecDense(matVecDense(hFus, W.W_water, W.b_water, false), xPri, W.R_water);
    const lF = addMatVecDense(matVecDense(hFus, W.W_feature, W.b_feature, false), xPri, W.R_feature);
    const lFl = addMatVecDense(matVecDense(hFus, W.W_flags, W.b_flags, false), xPri, W.R_flags);

    const L = this.model.labels;
    const thresh = this.model.flag_threshold ?? 0.5;
    const flags = [];
    for (let i = 0; i < L.flags.length; i++) {
      if (sigmoid(lFl[i]) >= thresh) flags.push(L.flags[i]);
    }
    return {
      biome: L.biomes[argmax(lB)],
      extent: L.extents[argmax(lE)],
      water: L.water_styles[argmax(lW)],
      feature: L.features[argmax(lF)],
      flags,
    };
  }
}
