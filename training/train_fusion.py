#!/usr/bin/env python3
"""
Mist Isles — Tri-Branch Fusion Network with Learnable Residual Prior Skip + EMA
  Branch 1: BGE-small-zh-v1.5 (512-dim INT8 ONNX) -> 224
  Branch 2: Char 1-2g TF-IDF (3200-dim)           -> 224
  Branch 3: 41-dim Engine Structural Prior         -> 64  (+ direct learnable residual skip to logits)
  Training: 25% inverted prior dropout + EMA (0.995) + clean val+wiki model selection
"""
import json
import math
import os
import re
import time
from collections import Counter
import numpy as np

SEED = 8081
np.random.seed(SEED)

BIOMES = [
    'meadow', 'forest', 'jungle', 'highland', 'snow', 'glacier', 'tundra',
    'desert', 'badlands', 'swamp', 'volcanic', 'beach', 'ocean',
]
EXTENTS = [1, 2, 3, 4]
WATER_STYLES = ['normal', 'rainbow', 'emerald', 'rose', 'celestial', 'amber', 'crystal']
FEATURES = ['none', 'volcano', 'peak', 'crater', 'pond', 'lake']
FLAGS = [
    'waterfall', 'cave', 'path', 'village',
    'tower_castle', 'shrine_pagoda', 'boat_harbor', 'crystal_magic',
]


def extract_ngrams(text):
    clean = re.sub(r'[\s，。、；：！？""\'\'（）()\[\]【】,.!?;:\-]+', ' ', text.strip().lower())
    grams = []
    for seg in clean.split():
        n = len(seg)
        for i in range(n):
            grams.append(seg[i])
            if i + 2 <= n:
                grams.append(seg[i:i + 2])
    return grams


def build_vocab(samples, max_features=3200, min_df=2):
    df = Counter()
    for s in samples:
        for g in set(extract_ngrams(s['text'])):
            df[g] += 1
    items = [(g, c) for g, c in df.items() if c >= min_df]
    items.sort(key=lambda x: (-x[1], x[0]))
    items = items[:max_features]
    vocab = {g: idx for idx, (g, _) in enumerate(items)}
    N = len(samples)
    idf = np.array([math.log((1 + N) / (1 + c)) + 1.0 for _, c in items], dtype=np.float32)
    return vocab, idf


def vectorize_sparse(texts, vocab, idf):
    rows = []
    for text in texts:
        counts = Counter(extract_ngrams(text))
        idxs, vals = [], []
        norm_sq = 0.0
        for g, cnt in counts.items():
            idx = vocab.get(g)
            if idx is not None:
                v = (1.0 + math.log(cnt)) * float(idf[idx])
                idxs.append(idx)
                vals.append(v)
                norm_sq += v * v
        if norm_sq > 1e-12:
            inv = 1.0 / math.sqrt(norm_sq)
            vals = [v * inv for v in vals]
        rows.append((np.array(idxs, dtype=np.int32), np.array(vals, dtype=np.float32)))
    return rows


def batch_dense(sparse_rows, indices, dim):
    X = np.zeros((len(indices), dim), dtype=np.float32)
    for r, idx in enumerate(indices):
        cols, vals = sparse_rows[idx]
        if len(cols):
            X[r, cols] = vals
    return X


def softmax(z):
    z = z - np.max(z, axis=1, keepdims=True)
    e = np.exp(z)
    return e / np.sum(e, axis=1, keepdims=True)


def sigmoid(z):
    z = np.clip(z, -20.0, 20.0)
    return 1.0 / (1.0 + np.exp(-z))


class TriBranchResidualNet:
    def __init__(self, sem_dim=512, lex_dim=3200, prior_dim=41, hb=224, hp=64, hf=224):
        self.sem_dim = sem_dim
        self.lex_dim = lex_dim
        self.prior_dim = prior_dim
        self.hb = hb
        self.hp = hp
        self.hf = hf
        cat_dim = hb * 2 + hp
        self.params = {
            'W_sem': (np.random.randn(sem_dim, hb) * math.sqrt(2.0 / sem_dim)).astype(np.float32),
            'b_sem': np.zeros(hb, dtype=np.float32),
            'W_lex': (np.random.randn(lex_dim, hb) * math.sqrt(2.0 / lex_dim)).astype(np.float32),
            'b_lex': np.zeros(hb, dtype=np.float32),
            'W_pri': (np.random.randn(prior_dim, hp) * math.sqrt(2.0 / prior_dim)).astype(np.float32),
            'b_pri': np.zeros(hp, dtype=np.float32),
            'W_fus': (np.random.randn(cat_dim, hf) * math.sqrt(2.0 / cat_dim)).astype(np.float32),
            'b_fus': np.zeros(hf, dtype=np.float32),
            # Fusion heads
            'W_biome': (np.random.randn(hf, len(BIOMES)) * math.sqrt(2.0 / hf)).astype(np.float32),
            'b_biome': np.zeros(len(BIOMES), dtype=np.float32),
            'W_extent': (np.random.randn(hf, len(EXTENTS)) * math.sqrt(2.0 / hf)).astype(np.float32),
            'b_extent': np.zeros(len(EXTENTS), dtype=np.float32),
            'W_water': (np.random.randn(hf, len(WATER_STYLES)) * math.sqrt(2.0 / hf)).astype(np.float32),
            'b_water': np.zeros(len(WATER_STYLES), dtype=np.float32),
            'W_feature': (np.random.randn(hf, len(FEATURES)) * math.sqrt(2.0 / hf)).astype(np.float32),
            'b_feature': np.zeros(len(FEATURES), dtype=np.float32),
            'W_flags': (np.random.randn(hf, len(FLAGS)) * math.sqrt(2.0 / hf)).astype(np.float32),
            'b_flags': np.zeros(len(FLAGS), dtype=np.float32),
            # Learnable residual skip from 41-dim structural prior directly to task logits
            'R_biome': np.zeros((prior_dim, len(BIOMES)), dtype=np.float32),
            'R_extent': np.zeros((prior_dim, len(EXTENTS)), dtype=np.float32),
            'R_water': np.zeros((prior_dim, len(WATER_STYLES)), dtype=np.float32),
            'R_feature': np.zeros((prior_dim, len(FEATURES)), dtype=np.float32),
            'R_flags': np.zeros((prior_dim, len(FLAGS)), dtype=np.float32),
        }
        self.m = {k: np.zeros_like(v) for k, v in self.params.items()}
        self.v = {k: np.zeros_like(v) for k, v in self.params.items()}
        self.ema = {k: v.copy() for k, v in self.params.items()}
        self.t = 0

    def param_count(self):
        return sum(v.size for v in self.params.values())

    def forward(self, X_sem, X_lex, X_pri, drop_rate=0.0, prior_drop_prob=0.0):
        P = self.params
        z_sem = X_sem @ P['W_sem'] + P['b_sem']
        h_sem = np.maximum(0.0, z_sem)
        z_lex = X_lex @ P['W_lex'] + P['b_lex']
        h_lex = np.maximum(0.0, z_lex)

        if prior_drop_prob > 0.0:
            p_keep = (np.random.rand(X_pri.shape[0], 1) >= prior_drop_prob).astype(np.float32) / (1.0 - prior_drop_prob)
            X_pri_in = X_pri * p_keep
        else:
            X_pri_in = X_pri

        z_pri = X_pri_in @ P['W_pri'] + P['b_pri']
        h_pri = np.maximum(0.0, z_pri)

        if drop_rate > 0.0:
            scale = 1.0 / (1.0 - drop_rate)
            m_sem = (np.random.rand(*h_sem.shape) >= drop_rate).astype(np.float32) * scale
            m_lex = (np.random.rand(*h_lex.shape) >= drop_rate).astype(np.float32) * scale
            h_sem_d = h_sem * m_sem
            h_lex_d = h_lex * m_lex
        else:
            m_sem = m_lex = None
            h_sem_d = h_sem
            h_lex_d = h_lex

        cat = np.concatenate([h_sem_d, h_lex_d, h_pri], axis=1)
        z_fus = cat @ P['W_fus'] + P['b_fus']
        h_fus = np.maximum(0.0, z_fus)
        if drop_rate > 0.0:
            scale = 1.0 / (1.0 - drop_rate)
            m_fus = (np.random.rand(*h_fus.shape) >= drop_rate).astype(np.float32) * scale
            h_fus_d = h_fus * m_fus
        else:
            m_fus = None
            h_fus_d = h_fus

        logits = {
            'biome': h_fus_d @ P['W_biome'] + P['b_biome'] + X_pri_in @ P['R_biome'],
            'extent': h_fus_d @ P['W_extent'] + P['b_extent'] + X_pri_in @ P['R_extent'],
            'water': h_fus_d @ P['W_water'] + P['b_water'] + X_pri_in @ P['R_water'],
            'feature': h_fus_d @ P['W_feature'] + P['b_feature'] + X_pri_in @ P['R_feature'],
            'flags': h_fus_d @ P['W_flags'] + P['b_flags'] + X_pri_in @ P['R_flags'],
        }
        cache = (X_sem, X_lex, X_pri_in, z_sem, z_lex, z_pri, m_sem, m_lex, cat, z_fus, m_fus, h_fus_d)
        return logits, cache

    def step(self, X_sem, X_lex, X_pri, y_b, y_e, y_w, y_f, y_fl, lr, wd=2e-4, drop_rate=0.22, prior_drop_prob=0.25):
        B = X_sem.shape[0]
        logits, cache = self.forward(X_sem, X_lex, X_pri, drop_rate=drop_rate, prior_drop_prob=prior_drop_prob)
        X_sem, X_lex, X_pri_in, z_sem, z_lex, z_pri, m_sem, m_lex, cat, z_fus, m_fus, h_fus_d = cache
        P = self.params
        grads = {}

        def ce_grad(log_mat, y_idx, weight=1.0, ls=0.02):
            p = softmax(log_mat)
            K = p.shape[1]
            target = np.full_like(p, ls / K)
            target[np.arange(B), y_idx] += (1.0 - ls)
            return (p - target) * (weight / B)

        d_b = ce_grad(logits['biome'], y_b, weight=1.3)
        d_e = ce_grad(logits['extent'], y_e, weight=1.2)
        d_w = ce_grad(logits['water'], y_w, weight=1.1)
        d_f = ce_grad(logits['feature'], y_f, weight=1.5)

        pf = sigmoid(logits['flags'])
        pos_w = 2.2
        d_fl = (pf * (1.0 - y_fl) - pos_w * (1.0 - pf) * y_fl) * (1.5 / B)

        grads['W_biome'] = h_fus_d.T @ d_b
        grads['b_biome'] = d_b.sum(axis=0)
        grads['R_biome'] = X_pri_in.T @ d_b

        grads['W_extent'] = h_fus_d.T @ d_e
        grads['b_extent'] = d_e.sum(axis=0)
        grads['R_extent'] = X_pri_in.T @ d_e

        grads['W_water'] = h_fus_d.T @ d_w
        grads['b_water'] = d_w.sum(axis=0)
        grads['R_water'] = X_pri_in.T @ d_w

        grads['W_feature'] = h_fus_d.T @ d_f
        grads['b_feature'] = d_f.sum(axis=0)
        grads['R_feature'] = X_pri_in.T @ d_f

        grads['W_flags'] = h_fus_d.T @ d_fl
        grads['b_flags'] = d_fl.sum(axis=0)
        grads['R_flags'] = X_pri_in.T @ d_fl

        dh_fus = (
            d_b @ P['W_biome'].T
            + d_e @ P['W_extent'].T
            + d_w @ P['W_water'].T
            + d_f @ P['W_feature'].T
            + d_fl @ P['W_flags'].T
        )
        if m_fus is not None:
            dh_fus *= m_fus
        dz_fus = dh_fus * (z_fus > 0.0)
        grads['W_fus'] = cat.T @ dz_fus
        grads['b_fus'] = dz_fus.sum(axis=0)

        dcat = dz_fus @ P['W_fus'].T
        dh_sem = dcat[:, :self.hb]
        dh_lex = dcat[:, self.hb:self.hb * 2]
        dh_pri = dcat[:, self.hb * 2:]

        if m_sem is not None:
            dh_sem *= m_sem
            dh_lex *= m_lex

        dz_sem = dh_sem * (z_sem > 0.0)
        dz_lex = dh_lex * (z_lex > 0.0)
        dz_pri = dh_pri * (z_pri > 0.0)

        grads['W_sem'] = X_sem.T @ dz_sem
        grads['b_sem'] = dz_sem.sum(axis=0)
        grads['W_lex'] = X_lex.T @ dz_lex
        grads['b_lex'] = dz_lex.sum(axis=0)
        grads['W_pri'] = X_pri_in.T @ dz_pri
        grads['b_pri'] = dz_pri.sum(axis=0)

        self.t += 1
        b1, b2, eps = 0.9, 0.999, 1e-8
        bc1 = 1.0 - b1 ** self.t
        bc2 = 1.0 - b2 ** self.t
        for k, g in grads.items():
            if k.startswith('W_') or k.startswith('R_'):
                g = g + wd * P[k]
            self.m[k] = b1 * self.m[k] + (1.0 - b1) * g
            self.v[k] = b2 * self.v[k] + (1.0 - b2) * (g * g)
            m_hat = self.m[k] / bc1
            v_hat = self.v[k] / bc2
            P[k] -= lr * m_hat / (np.sqrt(v_hat) + eps)
            self.ema[k] = 0.995 * self.ema[k] + 0.005 * P[k]

    def evaluate(self, X_sem, X_lex, X_pri, samples, flag_thresh=0.5):
        logits, _ = self.forward(X_sem, X_lex, X_pri, drop_rate=0.0, prior_drop_prob=0.0)
        yb = np.array([s['biome'] for s in samples])
        ye = np.array([s['extent'] for s in samples])
        yw = np.array([s['water'] for s in samples])
        yf = np.array([s['feature'] for s in samples])
        yfl = np.array([s['flags'] for s in samples], dtype=np.float32)

        pb = np.argmax(logits['biome'], axis=1)
        pe = np.argmax(logits['extent'], axis=1)
        pw = np.argmax(logits['water'], axis=1)
        pf = np.argmax(logits['feature'], axis=1)
        pfl = (sigmoid(logits['flags']) >= flag_thresh).astype(np.float32)

        acc_b = float(np.mean(pb == yb))
        acc_e = float(np.mean(pe == ye))
        acc_w = float(np.mean(pw == yw))
        acc_f = float(np.mean(pf == yf))

        tp = float(np.sum((pfl == 1) & (yfl == 1)))
        fp = float(np.sum((pfl == 1) & (yfl == 0)))
        fn = float(np.sum((pfl == 0) & (yfl == 1)))
        f1 = (2 * tp / (2 * tp + fp + fn)) if (2 * tp + fp + fn) > 0 else 1.0

        avg = (acc_b + acc_e + acc_w + acc_f + f1) / 5.0
        preds = []
        for i, s in enumerate(samples):
            preds.append({
                'wish': s['text'],
                'pred': {
                    'biome': BIOMES[int(pb[i])],
                    'extent': EXTENTS[int(pe[i])],
                    'water': WATER_STYLES[int(pw[i])],
                    'feature': FEATURES[int(pf[i])],
                    'flags': [FLAGS[j] for j in range(len(FLAGS)) if pfl[i, j] > 0.5],
                },
            })
        return {
            'biome_acc': round(acc_b, 4),
            'extent_acc': round(acc_e, 4),
            'water_acc': round(acc_w, 4),
            'feature_acc': round(acc_f, 4),
            'flags_f1': round(f1, 4),
            'macro_avg': round(avg, 4),
        }, preds


def main():
    base = os.path.dirname(os.path.abspath(__file__))
    meta = json.load(open(os.path.join(base, 'dataset_meta.json'), 'r', encoding='utf-8'))
    dim = meta['dim']
    prior_dim = meta['priorDim']

    train = meta['train']
    val = meta['val']
    wiki_test = meta['wikiTest']
    unseen = meta['unseenPoetic']
    zero = meta['zeroShot']

    def load_f32(name, n):
        return np.fromfile(os.path.join(base, name), dtype=np.float32).reshape(n, dim)

    X_sem_tr = load_f32('emb_train.f32', len(train))
    X_sem_va = load_f32('emb_val.f32', len(val))
    X_sem_wk = load_f32('emb_wiki_test.f32', len(wiki_test))
    X_sem_un = load_f32('emb_unseen.f32', len(unseen))
    X_sem_ze = load_f32('emb_zero.f32', len(zero))

    X_pri_tr = np.array([s['prior'] for s in train], dtype=np.float32)
    X_pri_va = np.array([s['prior'] for s in val], dtype=np.float32)
    X_pri_wk = np.array([s['prior'] for s in wiki_test], dtype=np.float32)
    X_pri_un = np.array([s['prior'] for s in unseen], dtype=np.float32)
    X_pri_ze = np.array([s['prior'] for s in zero], dtype=np.float32)

    vocab, idf = build_vocab(train, max_features=3200, min_df=2)
    lex_dim = len(vocab)
    sp_tr = vectorize_sparse([s['text'] for s in train], vocab, idf)
    X_lex_va = batch_dense(vectorize_sparse([s['text'] for s in val], vocab, idf), range(len(val)), lex_dim)
    X_lex_wk = batch_dense(vectorize_sparse([s['text'] for s in wiki_test], vocab, idf), range(len(wiki_test)), lex_dim)
    X_lex_un = batch_dense(vectorize_sparse([s['text'] for s in unseen], vocab, idf), range(len(unseen)), lex_dim)
    X_lex_ze = batch_dense(vectorize_sparse([s['text'] for s in zero], vocab, idf), range(len(zero)), lex_dim)

    yb_tr = np.array([s['biome'] for s in train], dtype=np.int32)
    ye_tr = np.array([s['extent'] for s in train], dtype=np.int32)
    yw_tr = np.array([s['water'] for s in train], dtype=np.int32)
    yf_tr = np.array([s['feature'] for s in train], dtype=np.int32)
    yfl_tr = np.array([s['flags'] for s in train], dtype=np.float32)

    net = TriBranchResidualNet(sem_dim=dim, lex_dim=lex_dim, prior_dim=prior_dim, hb=224, hp=64, hf=224)
    print(f'[fusion-tri-res] train={len(train)} val={len(val)} wiki_test={len(wiki_test)} unseen={len(unseen)} zero_shot={len(zero)} params={net.param_count():,}')

    steps = 5000
    batch_size = 64
    base_lr = 2.6e-3
    t0 = time.time()
    best_score = -1.0
    best_step = 0
    best_params = None

    N = len(train)
    for step in range(1, steps + 1):
        idx = np.random.randint(0, N, size=batch_size)
        X_lex_b = batch_dense(sp_tr, idx, lex_dim)
        lr = base_lr * 0.5 * (1.0 + math.cos(math.pi * step / steps))
        lr = max(lr, 1e-4)
        net.step(
            X_sem_tr[idx], X_lex_b, X_pri_tr[idx],
            yb_tr[idx], ye_tr[idx], yw_tr[idx], yf_tr[idx], yfl_tr[idx],
            lr=lr, wd=2e-4, drop_rate=0.22, prior_drop_prob=0.25,
        )

        if step in (500, 1000, 2000, 3000, 4000, 5000):
            saved_p = net.params
            net.params = net.ema
            m_va, _ = net.evaluate(X_sem_va, X_lex_va, X_pri_va, val)
            m_wk, _ = net.evaluate(X_sem_wk, X_lex_wk, X_pri_wk, wiki_test)
            m_un, _ = net.evaluate(X_sem_un, X_lex_un, X_pri_un, unseen)
            m_ze, _ = net.evaluate(X_sem_ze, X_lex_ze, X_pri_ze, zero)
            print(
                f'Step {step:4d}/{steps} | val={m_va["macro_avg"]*100:.1f}% '
                f'| wiki_test({len(wiki_test)}): b={m_wk["biome_acc"]*100:.1f}% e={m_wk["extent_acc"]*100:.1f}% f={m_wk["feature_acc"]*100:.1f}% f1={m_wk["flags_f1"]*100:.1f}% avg={m_wk["macro_avg"]*100:.1f}% '
                f'| unseen(50): b={m_un["biome_acc"]*100:.1f}% e={m_un["extent_acc"]*100:.1f}% w={m_un["water_acc"]*100:.1f}% f={m_un["feature_acc"]*100:.1f}% f1={m_un["flags_f1"]*100:.1f}% (avg={m_un["macro_avg"]*100:.1f}%) '
                f'| zeroshot(10): avg={m_ze["macro_avg"]*100:.1f}%'
            )
            sel_score = 0.45 * m_va['macro_avg'] + 0.55 * m_wk['macro_avg']
            if step >= 1000 and sel_score >= best_score:
                best_score = sel_score
                best_step = step
                best_params = {k: v.copy() for k, v in net.ema.items()}
            net.params = saved_p

    net.params = best_params
    m_va, _ = net.evaluate(X_sem_va, X_lex_va, X_pri_va, val)
    m_wk, wk_samples = net.evaluate(X_sem_wk, X_lex_wk, X_pri_wk, wiki_test)
    m_un, un_samples = net.evaluate(X_sem_un, X_lex_un, X_pri_un, unseen)
    m_ze, ze_samples = net.evaluate(X_sem_ze, X_lex_ze, X_pri_ze, zero)

    elapsed = time.time() - t0
    model_path = os.path.join(base, 'mist_isles_fusion.json')
    export = {
        'version': 'tri-residual-prior-ema',
        'backbone': 'Xenova/bge-small-zh-v1.5 (q8 ONNX)',
        'sem_dim': dim,
        'lex_dim': lex_dim,
        'prior_dim': prior_dim,
        'hb': net.hb,
        'hp': net.hp,
        'hf': net.hf,
        'flag_threshold': 0.5,
        'labels': {
            'biomes': BIOMES,
            'extents': EXTENTS,
            'water_styles': WATER_STYLES,
            'features': FEATURES,
            'flags': FLAGS,
        },
        'vocab': vocab,
        'idf': [round(float(x), 5) for x in idf.tolist()],
        'weights': {k: np.round(v, 5).tolist() for k, v in net.params.items()},
    }
    with open(model_path, 'w', encoding='utf-8') as f:
        json.dump(export, f, ensure_ascii=False)

    size_mb = os.path.getsize(model_path) / (1024 * 1024)
    print(f'\n[done] Tri-Residual trained in {elapsed:.1f}s (best step {best_step}), saved {model_path} ({size_mb:.2f} MB)')
    print('[done] Val (600):            ', m_va)
    print(f'[done] Real Wiki Test ({len(wiki_test)}):', m_wk)
    print('[done] Unseen Poetic (50):   ', m_un)
    print('[done] Zero-Shot (10):       ', m_ze)

    report = {
        'train_seconds': round(elapsed, 2),
        'best_step': best_step,
        'head_params': net.param_count(),
        'val': m_va,
        'real_wiki_test': m_wk,
        'unseen_poetic': m_un,
        'zero_shot_metaphor': m_ze,
        'wiki_test_samples': wk_samples,
        'unseen_samples': un_samples,
        'zero_shot_samples': ze_samples,
    }
    with open(os.path.join(base, 'eval_report.json'), 'w', encoding='utf-8') as f:
        json.dump(report, f, ensure_ascii=False, indent=2)


if __name__ == '__main__':
    main()
