/**
 * Local backend for Mist Isles:
 *  - Stores AI model configuration (format, base_url, model, key, thinking, context limits)
 *    strictly server-side in gitignored `runtime/secrets.json` (plus `process.env.AI_API_KEY` fallback).
 *  - Runs 3-layer region creation jobs (Terrain -> Catalog Prefabs -> Built-in 3D CLI).
 *  - Serves generated `.glb` models from `/generated/<id>.glb`.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ai from './ai.mjs';
import * as blender from './blender.mjs';
import { generateRegion, loadCatalog } from './region.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNTIME = path.join(ROOT, 'runtime');
const SECRETS_FILE = path.join(RUNTIME, 'secrets.json');
const GEN_DIR = path.join(RUNTIME, 'generated');
const PORT = Number(process.env.MIST_SERVER_PORT || 8787);

fs.mkdirSync(GEN_DIR, { recursive: true });

// --------------------------------------------------------------------------- config persistence

const DEFAULT_CONFIG = {
  ai: {
    enabled: true,
    format: 'openai',
    base_url: 'https://www.aiping.cn/api/v1',
    model: 'GLM-5.3-Flash',
    key: '',
    thinking: 'auto',
    max_input_tokens: 1000000,
    max_output_tokens: 128000,
    probe: null,
  },
};

function readConfig() {
  let stored = {};
  try {
    if (fs.existsSync(SECRETS_FILE)) {
      stored = JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8'));
    }
  } catch {
    stored = {};
  }
  const srcAi = stored.ai || {};
  const mergedAi = {
    ...DEFAULT_CONFIG.ai,
    ...srcAi,
    format: ai.normalizeFormat(srcAi.format || DEFAULT_CONFIG.ai.format),
    thinking: ai.normalizeThinking(srcAi.thinking || DEFAULT_CONFIG.ai.thinking),
    max_input_tokens: Math.max(1024, Math.min(4_000_000, Number(srcAi.max_input_tokens) || DEFAULT_CONFIG.ai.max_input_tokens)),
    max_output_tokens: Math.max(256, Math.min(262_144, Number(srcAi.max_output_tokens) || DEFAULT_CONFIG.ai.max_output_tokens)),
    key: srcAi.key || process.env.AI_API_KEY || '',
  };
  return { ai: mergedAi };
}

function writeConfig(cfg) {
  fs.mkdirSync(RUNTIME, { recursive: true });
  fs.writeFileSync(SECRETS_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

function publicAi(a) {
  const k = String(a.key || '');
  return {
    enabled: !!a.enabled,
    format: ai.normalizeFormat(a.format),
    base_url: a.base_url || '',
    model: a.model || '',
    thinking: ai.normalizeThinking(a.thinking),
    max_input_tokens: a.max_input_tokens,
    max_output_tokens: a.max_output_tokens,
    has_key: k.length > 0,
    key_hint: k.length >= 4 ? `••••${k.slice(-4)}` : k ? '••••' : '',
    probe: a.probe || null,
  };
}

// --------------------------------------------------------------------------- jobs

const jobs = new Map();
let activeJobId = null;

function statusPayload() {
  const cfg = readConfig();
  const cat = loadCatalog(GEN_DIR);
  const b = blender.status();
  const configured = !!(cfg.ai.enabled && cfg.ai.base_url && cfg.ai.model && cfg.ai.key);
  return {
    ok: true,
    configured,
    ai: publicAi(cfg.ai),
    allow_blender: true,
    blender: b,
    catalog: Object.keys(cat.base).length,
    built: Object.keys(cat.extra).length,
    busy: activeJobId !== null,
  };
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > 2 * 1024 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

// --------------------------------------------------------------------------- HTTP server

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const p = url.pathname;
  const method = req.method || 'GET';

  try {
    // Serve generated GLB assets safely
    if (method === 'GET' && p.startsWith('/generated/')) {
      const name = path.basename(p.slice('/generated/'.length));
      if (!/^[a-z0-9_.-]+\.(glb|json)$/i.test(name)) {
        res.writeHead(400);
        res.end('Bad asset name');
        return;
      }
      const full = path.join(GEN_DIR, name);
      if (!fs.existsSync(full)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const mime = name.endsWith('.glb') ? 'model/gltf-binary' : 'application/json; charset=utf-8';
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=3600' });
      fs.createReadStream(full).pipe(res);
      return;
    }

    if (method === 'GET' && p === '/api/status') {
      return sendJson(res, 200, statusPayload());
    }

    if (method === 'PUT' && p === '/api/ai/config') {
      const body = await readJson(req);
      const cfg = readConfig();
      const a = cfg.ai;
      if (body.format !== undefined) a.format = ai.normalizeFormat(body.format);
      if (body.base_url !== undefined) {
        const u = ai.normalizeBase(body.base_url);
        if (u) ai.validateBaseUrl(u);
        a.base_url = u;
      }
      if (body.model !== undefined) a.model = String(body.model).trim().slice(0, 128);
      if (body.key === null) a.key = '';
      else if (typeof body.key === 'string' && body.key.trim() !== '') a.key = body.key.trim();
      if (body.enabled !== undefined) a.enabled = !!body.enabled;
      if (body.thinking !== undefined) a.thinking = ai.normalizeThinking(body.thinking);
      if (body.max_input_tokens !== undefined) {
        a.max_input_tokens = Math.max(1024, Math.min(4_000_000, Number(body.max_input_tokens) || 128000));
      }
      if (body.max_output_tokens !== undefined) {
        a.max_output_tokens = Math.max(256, Math.min(262_144, Number(body.max_output_tokens) || 8192));
      }
      a.probe = null;
      writeConfig(cfg);
      return sendJson(res, 200, statusPayload());
    }

    if (method === 'POST' && p === '/api/ai/test') {
      const cfg = readConfig();
      try {
        const result = await ai.probe(cfg.ai);
        cfg.ai.probe = { ok: true, latency_ms: result.latency_ms, at: new Date().toISOString() };
        writeConfig(cfg);
        return sendJson(res, 200, result);
      } catch (e) {
        const msg = e?.message || String(e);
        cfg.ai.probe = { ok: false, latency_ms: 0, at: new Date().toISOString(), error: msg };
        writeConfig(cfg);
        return sendJson(res, 502, { ok: false, error: msg });
      }
    }

    if (method === 'POST' && p === '/api/jobs/region') {
      if (activeJobId) return sendJson(res, 409, { error: '已有区域正在生成中，请稍候' });
      const payload = await readJson(req);
      if (!payload || !payload.tile || !Number.isFinite(payload.tile.x) || !Number.isFinite(payload.tile.z)) {
        return sendJson(res, 400, { error: '缺少有效的目标区域坐标' });
      }
      const id = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const ctl = new AbortController();
      const job = {
        id,
        status: 'running',
        stage: 'terrain_plan',
        detail: '正在准备分层创造…',
        progress: 0.06,
        startedAt: Date.now(),
        ctl,
      };
      jobs.set(id, job);
      activeJobId = id;

      const cfg = readConfig();
      generateRegion(payload, {
        aiConfig: cfg.ai,
        genDir: GEN_DIR,
        signal: ctl.signal,
        onStage(stage, detail, progress) {
          if (job.status !== 'running') return;
          job.stage = stage;
          job.detail = detail;
          job.progress = progress;
        },
      })
        .then((result) => {
          if (job.status !== 'running') return;
          job.status = 'done';
          job.stage = 'done';
          job.detail = '完成';
          job.progress = 1;
          job.result = result;
        })
        .catch((err) => {
          const msg = err?.message || String(err);
          if (ctl.signal.aborted || msg === '已取消') {
            job.status = 'cancelled';
            job.detail = '已取消';
          } else {
            job.status = 'failed';
            job.error = msg;
            job.detail = msg;
          }
        })
        .finally(() => {
          if (activeJobId === id) activeJobId = null;
        });

      return sendJson(res, 200, { job: { id } });
    }

    if (method === 'GET' && p.startsWith('/api/jobs/')) {
      const id = decodeURIComponent(p.slice('/api/jobs/'.length));
      const job = jobs.get(id);
      if (!job) return sendJson(res, 404, { error: '任务不存在' });
      const { ctl: _ctl, ...pub } = job;
      return sendJson(res, 200, pub);
    }

    if (method === 'DELETE' && p.startsWith('/api/jobs/')) {
      const id = decodeURIComponent(p.slice('/api/jobs/'.length));
      const job = jobs.get(id);
      if (job && job.status === 'running') {
        job.status = 'cancelled';
        job.ctl.abort();
      }
      return sendJson(res, 200, { ok: true });
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (e) {
    sendJson(res, 400, { error: e?.message || String(e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[server] Mist Isles API listening on http://127.0.0.1:${PORT} (built-in 3D CLI ready)`);
});
