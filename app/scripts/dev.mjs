/**
 * Single-port dev launcher: starts server/index.mjs with Vite middleware attached,
 * serving the frontend (with HMR), /api, and /generated on one port (default 3000,
 * falling back to a random free port if occupied).
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(app, '..');

const child = spawn(process.execPath, [path.join(root, 'server', 'index.mjs'), '--dev', app], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    if (!child.killed) {
      try {
        child.kill(sig);
      } catch {
        /* already gone */
      }
    }
  });
}

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
