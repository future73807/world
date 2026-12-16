/**
 * Dual-Engine 3D Model Generator Runner for Mist Isles.
 *
 * Priority 1 (Real Blender CLI):
 *   Auto-discovers a real `blender.exe` from:
 *     1. Explicit custom path saved in Settings (`blenderPath`)
 *     2. Environment variable `MIST_BLENDER_PATH` / `BLENDER_PATH`
 *     3. Project-embedded portable Blender inside `tools/blender/` (installed via `npm run blender:install`)
 *     4. System PATH & standard Windows Blender Foundation install directories
 *   When found, executes genuine `blender -b --factory-startup --python server/blender-real.py`!
 *
 * Priority 2 (Zero-dependency fallback):
 *   Cleanly falls back to `server/blender-builtin.mjs` when no real Blender binary is present,
 *   and honestly reports `engine: 'builtin-node'` so the UI never pretends real Blender ran.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILTIN_CLI = path.join(ROOT, 'server', 'blender-builtin.mjs');
const REAL_SCRIPT = path.join(ROOT, 'server', 'blender-real.py');
export const PORTABLE_BLENDER_DIR = path.join(ROOT, 'tools', 'blender');
const BUILTIN_VERSION = 'Built-in Node 3D v2.1';

let cachedProbe = { key: '', at: 0, result: null };

function probeExeVersion(exePath) {
  try {
    const r = spawnSync(exePath, ['--version'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
    if (r.status === 0 && r.stdout) {
      const first = r.stdout.split(/\r?\n/).find((l) => /blender/i.test(l)) || r.stdout.split(/\r?\n/)[0];
      return String(first || 'Blender').trim();
    }
  } catch {
    /* ignore */
  }
  return null;
}

function collectCandidates(customPath = '') {
  const out = [];
  const push = (p) => {
    if (!p) return;
    const norm = path.resolve(p);
    if (!out.includes(norm)) out.push(norm);
  };

  if (customPath) {
    const clean = String(customPath).trim().replace(/^["']|["']$/g, '');
    if (clean) {
      push(clean.toLowerCase().endsWith('.exe') || !fs.existsSync(clean) || fs.statSync(clean).isFile() ? clean : path.join(clean, 'blender.exe'));
    }
  }

  for (const envKey of ['MIST_BLENDER_PATH', 'BLENDER_PATH']) {
    if (process.env[envKey]) push(process.env[envKey]);
  }

  // Project-embedded portable Blender directory (`tools/blender/blender.exe` or `tools/blender/blender-*/blender.exe`)
  if (fs.existsSync(PORTABLE_BLENDER_DIR)) {
    push(path.join(PORTABLE_BLENDER_DIR, 'blender.exe'));
    try {
      for (const entry of fs.readdirSync(PORTABLE_BLENDER_DIR, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          push(path.join(PORTABLE_BLENDER_DIR, entry.name, 'blender.exe'));
        }
      }
    } catch { /* ignore */ }
  }

  // Standard Windows install roots (highest version first)
  const roots = [
    'C:\\Program Files\\Blender Foundation',
    'D:\\Program Files\\Blender Foundation',
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Blender Foundation'),
    path.join(process.env.USERPROFILE || '', 'scoop', 'apps', 'blender', 'current'),
  ];
  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    push(path.join(root, 'blender.exe'));
    try {
      const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse();
      for (const d of dirs) push(path.join(root, d, 'blender.exe'));
    } catch { /* ignore */ }
  }

  return out;
}

/**
 * Discovers a real installed or project-embedded `blender` executable.
 * Also imported by `app/scripts/run-blender.mjs`.
 */
export function findBlender(customPath = '') {
  const key = String(customPath || '').trim();
  const now = Date.now();
  if (cachedProbe.key === key && now - cachedProbe.at < 15_000) {
    return cachedProbe.result;
  }

  const candidates = collectCandidates(key);
  for (const exe of candidates) {
    if (!fs.existsSync(exe)) continue;
    const version = probeExeVersion(exe);
    if (version) {
      const res = {
        path: exe,
        version,
        embedded: exe.toLowerCase().startsWith(PORTABLE_BLENDER_DIR.toLowerCase()),
      };
      cachedProbe = { key, at: now, result: res };
      return res;
    }
  }

  // Check system PATH (`blender` command)
  const pathVer = probeExeVersion('blender');
  if (pathVer) {
    const res = { path: 'blender', version: pathVer, embedded: false };
    cachedProbe = { key, at: now, result: res };
    return res;
  }

  cachedProbe = { key, at: now, result: null };
  return null;
}

export function clearProbeCache() {
  cachedProbe = { key: '', at: 0, result: null };
}

/**
 * Honest runtime status: clearly distinguishes real Blender CLI vs built-in Node fallback.
 */
export function status(customPath = '') {
  const real = findBlender(customPath);
  const builtinOk = fs.existsSync(BUILTIN_CLI);
  if (real && fs.existsSync(REAL_SCRIPT)) {
    return {
      path: real.path,
      realPath: real.path,
      available: true,
      realBlender: true,
      embedded: real.embedded,
      engine: 'blender-cli',
      version: real.version,
      engineLabel: real.embedded ? `${real.version}（项目内置便携版）` : `${real.version}（本机 CLI）`,
      portableDir: PORTABLE_BLENDER_DIR,
      candidates: collectCandidates(customPath),
    };
  }
  return {
    path: 'built-in',
    realPath: '',
    available: builtinOk,
    realBlender: false,
    embedded: false,
    engine: 'builtin-node',
    version: BUILTIN_VERSION,
    engineLabel: '内置 Node 3D 兜底（未检测到 Blender CLI）',
    portableDir: PORTABLE_BLENDER_DIR,
    candidates: collectCandidates(customPath),
  };
}

function runSubprocess(exe, args, spec, outDir, opts, engine) {
  const { signal, onLine, timeoutMs = 60_000 } = opts;
  return new Promise((resolve, reject) => {
    fs.mkdirSync(outDir, { recursive: true });
    const specFile = path.join(outDir, `_spec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`);
    fs.writeFileSync(specFile, JSON.stringify(spec, null, 2));

    const finalArgs = args.map((a) => (a === '__SPEC__' ? specFile : a === '__OUT__' ? outDir : a));
    const child = spawn(exe, finalArgs, {
      cwd: ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const log = [];
    const push = (buf) => {
      for (const line of buf.toString('utf8').split(/\r?\n/)) {
        const s = line.trim();
        if (!s) continue;
        log.push(s);
        onLine?.(s);
      }
    };
    child.stdout.on('data', push);
    child.stderr.on('data', push);

    let killed = false;
    const stop = (reason) => {
      if (killed) return;
      killed = true;
      try { child.kill(); } catch { /* already dead */ }
      reject(new Error(reason));
    };
    const timer = setTimeout(() => stop(`${engine} 模型生成超时`), timeoutMs);
    const onAbort = () => stop('已取消');
    signal?.addEventListener('abort', onAbort, { once: true });

    child.on('error', (err) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try { fs.unlinkSync(specFile); } catch { /* ignore */ }
      reject(new Error(`无法启动 ${engine}：${err.message}`));
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try { fs.unlinkSync(specFile); } catch { /* ignore */ }
      if (killed) return;
      if (code !== 0) {
        reject(new Error(`${engine} 退出码 ${code}：${log.slice(-4).join(' | ')}`));
        return;
      }
      const catalogPath = path.join(outDir, 'models.json');
      try {
        const cat = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
        const wanted = new Set((spec.models || []).map((m) => String(m.id || '').replace(/[^a-z0-9_]/gi, '_').toLowerCase()));
        const built = Object.values(cat.models || {}).filter((e) => wanted.has(e.id));
        resolve({ built, log, engine });
      } catch (e) {
        reject(new Error(`生成结束但未找到模型目录：${e.message}`));
      }
    });
  });
}

/**
 * Builds custom `.glb` models using real Blender CLI when available, with transparent
 * automatic fallback to the built-in Node 3D CLI if Blender is absent or errors out.
 */
export async function buildModels(spec, outDir, opts = {}) {
  const { customPath = '', preferReal = true } = opts;
  const real = preferReal ? findBlender(customPath) : null;

  if (real && fs.existsSync(REAL_SCRIPT)) {
    try {
      const res = await runSubprocess(
        real.path,
        ['-b', '--factory-startup', '--python-exit-code', '1', '--python', REAL_SCRIPT, '--', '--spec', '__SPEC__', '--out', '__OUT__'],
        spec,
        outDir,
        { ...opts, timeoutMs: opts.timeoutMs ?? 90_000 },
        'blender-cli',
      );
      return {
        ...res,
        realBlender: true,
        engineLabel: real.embedded ? `${real.version}（内置便携版）` : `${real.version}（本机 CLI）`,
      };
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      console.warn('[blender] Real Blender CLI failed, falling back to built-in Node 3D CLI:', err.message);
    }
  }

  if (!fs.existsSync(BUILTIN_CLI)) {
    throw new Error('内置 3D 建模脚本缺失');
  }
  const res = await runSubprocess(
    process.execPath,
    [BUILTIN_CLI, '--spec', '__SPEC__', '--out', '__OUT__'],
    spec,
    outDir,
    { ...opts, timeoutMs: opts.timeoutMs ?? 45_000 },
    'builtin-node',
  );
  return {
    ...res,
    realBlender: false,
    engineLabel: '内置 Node 3D 兜底',
  };
}
