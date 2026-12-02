/**
 * Self-contained built-in 3D model generator runner.
 *
 * Uses the repository's own Node 3D GLB synthesizer (`server/blender-builtin.mjs`)
 * so AI-designed custom models work out of the box with zero external
 * `blender.exe` installation or path hunting.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILTIN_CLI = path.join(ROOT, 'server', 'blender-builtin.mjs');
const BUILTIN_VERSION = 'Built-in 3D CLI v2.0';

/** Always available: self-contained inside this project. */
export function status() {
  return {
    path: 'built-in',
    available: fs.existsSync(BUILTIN_CLI),
    version: BUILTIN_VERSION,
    candidates: [],
  };
}

/**
 * Runs the built-in 3D model CLI on a spec file, writes `<id>.glb` into `outDir`
 * and updates `models.json`. Returns the newly built catalog entries.
 */
export function buildModels(spec, outDir, opts = {}) {
  const { signal, onLine, timeoutMs = 45_000 } = opts;
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(BUILTIN_CLI)) {
      reject(new Error('内置 3D 建模脚本缺失'));
      return;
    }
    fs.mkdirSync(outDir, { recursive: true });
    const specFile = path.join(outDir, `_spec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`);
    fs.writeFileSync(specFile, JSON.stringify(spec, null, 2));

    const child = spawn(process.execPath, [BUILTIN_CLI, '--spec', specFile, '--out', outDir], {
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
    const timer = setTimeout(() => stop('内置 3D 模型生成超时'), timeoutMs);
    const onAbort = () => stop('已取消');
    signal?.addEventListener('abort', onAbort, { once: true });

    child.on('error', (err) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try { fs.unlinkSync(specFile); } catch { /* ignore */ }
      reject(new Error(`无法启动内置 3D 建模器：${err.message}`));
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try { fs.unlinkSync(specFile); } catch { /* ignore */ }
      if (killed) return;
      if (code !== 0) {
        reject(new Error(`内置 3D 建模器退出码 ${code}：${log.slice(-4).join(' | ')}`));
        return;
      }
      const catalogPath = path.join(outDir, 'models.json');
      try {
        const cat = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
        const wanted = new Set((spec.models || []).map((m) => String(m.id || '').replace(/[^a-z0-9_]/gi, '_').toLowerCase()));
        const built = Object.values(cat.models || {}).filter((e) => wanted.has(e.id));
        resolve({ built, log });
      } catch (e) {
        reject(new Error(`生成结束但未找到模型目录：${e.message}`));
      }
    });
  });
}
