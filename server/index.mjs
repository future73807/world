/**
 * Local backend for Mist Isles:
 *  - Stores AI model configuration and optional Blender CLI settings strictly server-side
 *    in gitignored `runtime/secrets.json` (plus `process.env.AI_API_KEY` fallback).
 *  - Runs 3-layer Scene Graph region creation jobs (Terrain Stamps & Subtiles -> Layout -> Real/Built-in 3D CLI).
 *  - Supports one-click project-embedded portable Blender 4.3 LTS installation into `tools/blender/`.
 *  - Supports optional VLM Vision-in-the-Loop critique (`POST /api/jobs/region/critique`).
 *  - Serves generated `.glb` models from `/generated/<id>.glb`.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ai from './ai.mjs';
import * as blender from './blender.mjs';
import { installPortableBlender } from './install-blender.mjs';
import { critiqueRegion, generateRegion, loadCatalog } from './region.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNTIME = path.join(ROOT, 'runtime');
const SECRETS_FILE = path.join(RUNTIME, 'secrets.json');
const GEN_DIR = path.join(RUNTIME, 'generated');
const staticArgIdx = process.argv.indexOf('--static');
const STATIC_DIR = staticArgIdx >= 0 && process.argv[staticArgIdx + 1] ? path.resolve(process.cwd(), process.argv[staticArgIdx + 1]) : null;
const devArgIdx = process.argv.indexOf('--dev');
const DEV_DIR = devArgIdx >= 0 && process.argv[devArgIdx + 1] ? path.resolve(process.cwd(), process.argv[devArgIdx + 1]) : null;
const HOST = process.env.HOST || '127.0.0.1';
const PREFERRED_PORT = Number(process.env.MIST_SERVER_PORT || process.env.API_PORT || (STATIC_DIR || DEV_DIR ? process.env.PORT || 5173 : 8787));
let activePort = PREFERRED_PORT;
let viteServer = null;

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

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
  blender: {
    path: '',
    preferReal: true,
    autoInstall: true,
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
  const srcBlender = stored.blender || {};
  const mergedBlender = {
    path: typeof srcBlender.path === 'string' ? srcBlender.path.trim() : '',
    preferReal: true,
    autoInstall: true,
  };
  return { ai: mergedAi, blender: mergedBlender };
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

// --------------------------------------------------------------------------- jobs & portable installer state

const jobs = new Map();
let activeJobId = null;

let blenderInstall = {
  status: 'idle', // 'idle' | 'running' | 'done' | 'failed'
  progress: 0,
  detail: '',
  error: '',
  autoTriggered: false,
};
let blenderInstallCtl = null;

function triggerPortableBlenderInstall(initialDetail, autoTriggered = false) {
  if (blenderInstall.status === 'running') return { ...blenderInstall };
  const ctl = new AbortController();
  blenderInstallCtl = ctl;
  blenderInstall = {
    status: 'running',
    progress: 0.02,
    detail: initialDetail || '正在准备下载 Blender 4.3.2 便携版…',
    error: '',
    autoTriggered,
  };
  let lastLoggedPct = -1;
  installPortableBlender({
    signal: ctl.signal,
    onProgress(pct, detail) {
      if (blenderInstallCtl !== ctl || ctl.signal.aborted) return;
      const clamped = Math.max(0, Math.min(1, Number(pct) || 0));
      blenderInstall = {
        ...blenderInstall,
        progress: clamped,
        detail: String(detail || ''),
      };
      const bucket = Math.floor(clamped * 10);
      if (bucket > lastLoggedPct) {
        lastLoggedPct = bucket;
        console.log(`[blender-install] ${Math.round(clamped * 100)}% ${detail}`);
      }
    },
  })
    .then((r) => {
      if (blenderInstallCtl !== ctl) return;
      blenderInstallCtl = null;
      blender.clearProbeCache();
      blenderInstall = {
        status: 'done',
        progress: 1,
        detail: `已就绪：${r.version}`,
        error: '',
        autoTriggered,
      };
      console.log(`[blender-install] Ready: ${r.version} at ${r.path}`);
    })
    .catch((err) => {
      if (blenderInstallCtl !== ctl) return;
      blenderInstallCtl = null;
      const msg = err?.message || String(err);
      if (ctl.signal.aborted || /已取消/.test(msg)) {
        blenderInstall = {
          status: 'idle',
          progress: 0,
          detail: '',
          error: '',
          autoTriggered: false,
        };
        console.log('[blender-install] Cancelled by user');
        return;
      }
      blenderInstall = {
        status: 'failed',
        progress: 0,
        detail: msg,
        error: msg,
        autoTriggered,
      };
      console.warn(`[blender-install] Failed: ${msg}`);
    });
  return { ...blenderInstall };
}

function cancelPortableBlenderInstall() {
  if (blenderInstallCtl) {
    const ctl = blenderInstallCtl;
    blenderInstallCtl = null;
    ctl.abort();
  }
  blenderInstall = {
    status: 'idle',
    progress: 0,
    detail: '',
    error: '',
    autoTriggered: false,
  };
  return { ok: true, ...blenderInstall };
}

function statusPayload() {
  const cfg = readConfig();
  const cat = loadCatalog(GEN_DIR);
  const b = blender.status(cfg.blender.path);
  const configured = !!(cfg.ai.enabled && cfg.ai.base_url && cfg.ai.model && cfg.ai.key);
  return {
    ok: true,
    configured,
    ai: publicAi(cfg.ai),
    allow_blender: true,
    blender: {
      ...b,
      customPath: cfg.blender.path,
      preferReal: cfg.blender.preferReal,
      autoInstall: cfg.blender.autoInstall,
    },
    blender_install: { ...blenderInstall },
    catalog: Object.keys(cat.base).length,
    built: Object.keys(cat.extra).length,
    busy: activeJobId !== null,
  };
}

function readJson(req, maxBytes = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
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
  const url = new URL(req.url || '/', `http://127.0.0.1:${activePort || 5173}`);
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
      const body = await readJson(req, 512 * 1024);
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

    if (method === 'PUT' && p === '/api/blender/config') {
      const body = await readJson(req, 64 * 1024);
      const cfg = readConfig();
      if (body.path !== undefined) {
        cfg.blender.path = String(body.path || '').trim().slice(0, 300);
      }
      if (body.preferReal !== undefined) {
        cfg.blender.preferReal = !!body.preferReal;
      }
      if (body.autoInstall !== undefined) {
        cfg.blender.autoInstall = !!body.autoInstall;
      }
      writeConfig(cfg);
      blender.clearProbeCache();
      return sendJson(res, 200, statusPayload());
    }

    if (method === 'GET' && p === '/api/blender/install') {
      return sendJson(res, 200, {
        ...blenderInstall,
        blender: blender.status(readConfig().blender.path),
      });
    }

    if (method === 'POST' && p === '/api/blender/install') {
      if (blenderInstall.status === 'running') {
        return sendJson(res, 200, { ...blenderInstall });
      }
      const st = triggerPortableBlenderInstall('正在准备下载 Blender 4.3.2 便携版…', false);
      return sendJson(res, 202, st);
    }

    if (method === 'DELETE' && p === '/api/blender/install') {
      return sendJson(res, 200, cancelPortableBlenderInstall());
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

    if (method === 'POST' && p === '/api/jobs/region/critique') {
      const payload = await readJson(req, 6 * 1024 * 1024);
      const cfg = readConfig();
      const result = await critiqueRegion(payload, { aiConfig: cfg.ai, genDir: GEN_DIR });
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && p === '/api/jobs/region') {
      if (activeJobId) return sendJson(res, 409, { error: '已有区域正在生成中，请稍候' });
      const cfg = readConfig();
      const b = blender.status(cfg.blender.path);
      const aiConfigured = !!(cfg.ai.enabled && cfg.ai.base_url && cfg.ai.model && cfg.ai.key);
      const blenderReady = !!b.realBlender;
      if (!blenderReady && blenderInstall.status !== 'running') {
        triggerPortableBlenderInstall('正在后台自动准备内置 Blender 4.3.2…', true);
      }
      if (!aiConfigured && !blenderReady) {
        return sendJson(res, 412, { error: '开拓需要先配置 AI 模型，并等待内置 Blender 就绪' });
      }
      if (!aiConfigured) {
        return sendJson(res, 412, { error: '请先在设置 → 模型配置中填写接口地址、模型名与 API Key 后再开拓' });
      }
      if (!blenderReady) {
        return sendJson(res, 412, {
          error:
            blenderInstall.status === 'running'
              ? `内置 Blender 正在后台准备中（${Math.round((blenderInstall.progress || 0) * 100)}%），完成后即可开拓`
              : '未检测到可用的 Blender，已启动后台安装，请稍后再试',
        });
      }

      const payload = await readJson(req, 1024 * 1024);
      if (!payload || !payload.tile || !Number.isFinite(payload.tile.x) || !Number.isFinite(payload.tile.z)) {
        return sendJson(res, 400, { error: '缺少有效的目标区域坐标' });
      }
      const id = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const ctl = new AbortController();
      const job = {
        id,
        status: 'running',
        stage: 'terrain_plan',
        detail: '正在准备空间场景图创造…',
        progress: 0.06,
        startedAt: Date.now(),
        ctl,
      };
      jobs.set(id, job);
      activeJobId = id;

      generateRegion(payload, {
        aiConfig: cfg.ai,
        blenderConfig: cfg.blender,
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

    if (viteServer && !p.startsWith('/api/') && !p.startsWith('/generated/')) {
      viteServer.middlewares(req, res, () => {
        if (!res.writableEnded) sendJson(res, 404, { error: 'Not found' });
      });
      return;
    }

    if (STATIC_DIR && (method === 'GET' || method === 'HEAD') && !p.startsWith('/api/')) {
      const rel = decodeURIComponent(p === '/' ? '/index.html' : p).replace(/^\/+/, '');
      const candidate = path.resolve(STATIC_DIR, rel);
      const safe = candidate.startsWith(STATIC_DIR + path.sep) || candidate === STATIC_DIR;
      let target = safe && fs.existsSync(candidate) && fs.statSync(candidate).isFile() ? candidate : null;
      if (!target && !path.extname(rel)) {
        const idx = path.join(STATIC_DIR, 'index.html');
        if (fs.existsSync(idx)) target = idx;
      }
      if (target) {
        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, { 'Content-Type': STATIC_MIME[ext] || 'application/octet-stream' });
        if (method === 'HEAD') res.end();
        else fs.createReadStream(target).pipe(res);
        return;
      }
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (e) {
    sendJson(res, 400, { error: e?.message || String(e) });
  }
});

function listenWithFallback(srv, preferredPort, host) {
  return new Promise((resolve, reject) => {
    let retried = false;
    const onError = (err) => {
      if ((err?.code === 'EADDRINUSE' || err?.code === 'EACCES') && !retried && preferredPort !== 0) {
        retried = true;
        const reason = err.code === 'EACCES' ? '无权限或被系统保留' : '已被占用';
        console.warn(`[server] 端口 ${preferredPort} ${reason}，自动切换为随机可用端口…`);
        srv.listen(0, host);
        return;
      }
      srv.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      srv.off('error', onError);
      const addr = srv.address();
      resolve(typeof addr === 'object' && addr ? addr.port : preferredPort);
    };
    srv.on('error', onError);
    srv.once('listening', onListening);
    srv.listen(preferredPort, host);
  });
}

async function start() {
  if (DEV_DIR) {
    const { createServer: createViteServer } = await import('vite');
    viteServer = await createViteServer({
      root: DEV_DIR,
      configFile: path.join(DEV_DIR, 'vite.config.ts'),
      server: {
        middlewareMode: true,
        hmr: { server },
      },
      appType: 'spa',
    });
  }

  activePort = await listenWithFallback(server, PREFERRED_PORT, HOST);
  const cfg = readConfig();
  const b = blender.status(cfg.blender.path);
  const modeLabel = DEV_DIR ? 'dev app + API' : STATIC_DIR ? 'app + API' : 'API';
  const displayHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log(`[server] Mist Isles ${modeLabel} listening on http://${displayHost}:${activePort} (3D engine: ${b.engineLabel})`);
  if (!b.realBlender) {
    console.log('[server] 未检测到本机或 tools/blender/ 中的 Blender，正在后台自动下载便携版 Blender 4.3.2 到 tools/blender/…');
    triggerPortableBlenderInstall('未检测到 Blender，正在后台自动下载便携版 4.3.2…', true);
  }
  if (DEV_DIR || STATIC_DIR) {
    console.log(`\n  迷雾群岛  →  http://localhost:${activePort}/\n`);
  }
}

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  try {
    if (viteServer) await viteServer.close();
  } catch {
    /* ignore */
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    void shutdown();
  });
}

start().catch((err) => {
  console.error(`[server] 启动失败：${err?.message || err}`);
  process.exit(1);
});
