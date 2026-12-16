#!/usr/bin/env node
/**
 * Project-Embedded Portable Blender 4.3 LTS Installer for Mist Isles.
 *
 * Downloads the official Windows x64 portable ZIP into `tools/blender/` (gitignored)
 * using resilient multi-mirror streaming (`curl.exe` with auto-resume + retries on Windows,
 * falling back to Node `fetch`) and fast non-blocking extraction (`tar.exe` with async
 * PowerShell fallback) so the local API server stays 100% responsive for live progress polling.
 *
 * CLI usage: `npm run blender:install`
 * Also imported by `server/index.mjs` (`POST /api/blender/install`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PORTABLE_BLENDER_DIR, clearProbeCache, findBlender } from './blender.mjs';

export const BLENDER_VERSION = '4.3.2';
const EXPECTED_BYTES_FALLBACK = 405_138_423; // ~386.4 MB
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) MistIsles/1.0';

export const BLENDER_URLS = [
  `https://mirrors.tuna.tsinghua.edu.cn/blender/release/Blender4.3/blender-${BLENDER_VERSION}-windows-x64.zip`,
  `https://mirrors.aliyun.com/blender/release/Blender4.3/blender-${BLENDER_VERSION}-windows-x64.zip`,
  `https://download.blender.org/release/Blender4.3/blender-${BLENDER_VERSION}-windows-x64.zip`,
];

function runAsync(exe, args, { signal, timeoutMs = 300_000, onStdout, onStderr } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('已取消下载'));
    const child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout?.on('data', (d) => {
      const s = d.toString('utf8');
      out += s;
      onStdout?.(s);
    });
    child.stderr?.on('data', (d) => {
      const s = d.toString('utf8');
      err += s;
      onStderr?.(s);
    });

    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn(val);
    };
    const killChild = () => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
    };
    const onAbort = () => {
      killChild();
      finish(reject, new Error('已取消下载'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      killChild();
      finish(reject, new Error(`${path.basename(exe)} 执行超时`));
    }, timeoutMs);

    child.on('error', (e) => finish(reject, e));
    child.on('close', (code) => {
      if (code === 0) finish(resolve, { code, stdout: out, stderr: err });
      else finish(reject, new Error(err.trim() || out.trim() || `${path.basename(exe)} 退出码 ${code}`));
    });
  });
}

async function probeContentLength(url, signal) {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 10_000);
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetch(url, {
        method: 'HEAD',
        redirect: 'follow',
        headers: { 'User-Agent': USER_AGENT },
        signal: ctl.signal,
      });
      if (!res.ok) return 0;
      const len = Number(res.headers.get('content-length') || 0);
      return Number.isFinite(len) && len > 0 ? len : 0;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  } catch {
    return 0;
  }
}

function isValidZipFile(zipPath, minBytes = 50 * 1024 * 1024) {
  try {
    const st = fs.statSync(zipPath);
    if (st.size < minBytes) return false;
    const fd = fs.openSync(zipPath, 'r');
    try {
      const magic = Buffer.alloc(4);
      fs.readSync(fd, magic, 0, 4, 0);
      return magic[0] === 0x50 && magic[1] === 0x4b && magic[2] === 0x03 && magic[3] === 0x04;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

async function downloadWithCurl(url, destPath, totalBytes, { signal, onProgress }) {
  const expected = totalBytes > 0 ? totalBytes : EXPECTED_BYTES_FALLBACK;
  const totalMb = (expected / 1048576).toFixed(0);
  const poll = setInterval(() => {
    try {
      if (!fs.existsSync(destPath)) return;
      const received = fs.statSync(destPath).size;
      const ratio = Math.min(1, received / expected);
      const mb = (received / 1048576).toFixed(1);
      onProgress?.(0.05 + ratio * 0.72, `正在下载 Blender ${BLENDER_VERSION}（${mb} / ${totalMb} MB）…`);
    } catch {
      /* ignore transient stat error */
    }
  }, 350);

  try {
    await runAsync(
      'curl.exe',
      [
        '-L',
        '--fail',
        '--silent',
        '--show-error',
        '--retry', '3',
        '--retry-delay', '2',
        '--connect-timeout', '15',
        '--speed-time', '30',
        '--speed-limit', '10240',
        '-A', USER_AGENT,
        '-C', '-',
        '-o', destPath,
        url,
      ],
      { signal, timeoutMs: 900_000 },
    );
  } finally {
    clearInterval(poll);
  }
}

async function downloadWithFetch(url, destPath, { signal, onProgress }) {
  const res = await fetch(url, {
    signal,
    redirect: 'follow',
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length') || 0) || EXPECTED_BYTES_FALLBACK;
  let received = 0;

  const fileStream = fs.createWriteStream(destPath);
  const reader = Readable.fromWeb(res.body);
  let lastReportAt = 0;
  reader.on('data', (chunk) => {
    received += chunk.length;
    const now = Date.now();
    if (now - lastReportAt >= 350 || received >= total) {
      lastReportAt = now;
      const mb = (received / 1048576).toFixed(1);
      const totalMb = (total / 1048576).toFixed(0);
      const pct = 0.05 + Math.min(1, received / total) * 0.72;
      onProgress?.(pct, `正在下载 Blender ${BLENDER_VERSION}（${mb} / ${totalMb} MB）…`);
    }
  });
  await pipeline(reader, fileStream, { signal });
}

async function extractZipNonBlocking(zipPath, destDir, { signal, onProgress }) {
  let pct = 0.80;
  const ticker = setInterval(() => {
    pct = Math.min(0.93, pct + 0.015);
    onProgress?.(pct, '下载完成，正在解压 Blender 便携版…');
  }, 900);

  try {
    // Fast native Windows tar.exe (bsdtar): extracts 386 MB Blender ZIP in ~6-12s without blocking Node
    try {
      await runAsync('tar.exe', ['-xf', zipPath, '-C', destDir], { signal, timeoutMs: 240_000 });
      return;
    } catch (tarErr) {
      if (signal?.aborted) throw new Error('已取消下载');
      console.warn(`[blender-install] tar.exe extract fallback: ${tarErr?.message || tarErr}`);
    }

    // Async PowerShell fallback with progress bar disabled (10x faster than default Expand-Archive)
    const cmd = `$ProgressPreference='SilentlyContinue'; Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`;
    await runAsync('powershell', ['-NoProfile', '-Command', cmd], { signal, timeoutMs: 360_000 });
  } finally {
    clearInterval(ticker);
  }
}

export async function installPortableBlender(opts = {}) {
  const { onProgress, signal, urls = BLENDER_URLS } = opts;
  const existing = findBlender();
  if (existing) {
    onProgress?.(1, `已就绪：${existing.version}`);
    return { ok: true, alreadyInstalled: true, ...existing };
  }

  if (process.platform !== 'win32') {
    throw new Error('自动下载便携版当前仅支持 Windows x64');
  }

  fs.mkdirSync(PORTABLE_BLENDER_DIR, { recursive: true });
  const partPath = path.join(PORTABLE_BLENDER_DIR, `blender-${BLENDER_VERSION}-windows-x64.zip.part`);
  const zipPath = path.join(PORTABLE_BLENDER_DIR, `blender-${BLENDER_VERSION}-windows-x64.zip`);

  let lastErr = null;
  let downloaded = false;

  for (const url of urls) {
    if (signal?.aborted) throw new Error('已取消下载');
    const host = new URL(url).hostname;
    onProgress?.(0.03, `正在连接 ${host} 下载 Blender ${BLENDER_VERSION}…`);
    const contentLen = await probeContentLength(url, signal);

    // Try proxy-friendly resumable curl.exe first, then Node fetch fallback
    const strategies = [
      () => downloadWithCurl(url, partPath, contentLen, { signal, onProgress }),
      () => downloadWithFetch(url, partPath, { signal, onProgress }),
    ];

    for (const runStrategy of strategies) {
      if (signal?.aborted) throw new Error('已取消下载');
      try {
        await runStrategy();
        if (!isValidZipFile(partPath)) {
          throw new Error('下载文件不完整或已损坏');
        }
        try {
          if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
        } catch { /* ignore */ }
        fs.renameSync(partPath, zipPath);
        downloaded = true;
        break;
      } catch (e) {
        lastErr = e;
        if (signal?.aborted || /已取消/.test(String(e?.message || ''))) {
          try { fs.unlinkSync(partPath); } catch { /* ignore */ }
          throw new Error('已取消下载');
        }
      }
    }
    if (downloaded) break;
    try { fs.unlinkSync(partPath); } catch { /* ignore */ }
  }

  if (!downloaded) {
    try { fs.unlinkSync(partPath); } catch { /* ignore */ }
    throw new Error(`下载 Blender 失败：${lastErr?.message || '网络连接中断'}`);
  }

  onProgress?.(0.79, '下载完成，正在解压 Blender 便携版…');
  try {
    await extractZipNonBlocking(zipPath, PORTABLE_BLENDER_DIR, { signal, onProgress });
  } finally {
    try { fs.unlinkSync(zipPath); } catch { /* ignore */ }
  }

  if (signal?.aborted) throw new Error('已取消下载');

  clearProbeCache();
  onProgress?.(0.96, '正在校验 Blender CLI 版本…');
  const found = findBlender();
  if (!found) {
    throw new Error('解压完成但未检测到 blender.exe');
  }
  onProgress?.(1, `已就绪：${found.version}`);
  return { ok: true, alreadyInstalled: false, ...found };
}

// Run directly via `npm run blender:install`
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  let lastLine = '';
  installPortableBlender({
    onProgress: (pct, msg) => {
      const line = `[${Math.round(pct * 100)}%] ${msg}`;
      if (line !== lastLine) {
        console.log(line);
        lastLine = line;
      }
    },
  })
    .then((r) => {
      console.log(`Blender CLI ready at: ${r.path} (${r.version})`);
      process.exit(0);
    })
    .catch((e) => {
      console.error('Install failed:', e.message);
      process.exit(1);
    });
}
