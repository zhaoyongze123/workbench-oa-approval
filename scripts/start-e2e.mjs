import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-approval-e2e-'));
// 临时别名避开隐藏 Worktree 路径导致的 Express static dotfiles 规则，不修改生产静态策略。
const checkout = path.join(directory, 'checkout');
fs.symlinkSync(root, checkout, 'dir');
const child = spawn(
  process.execPath,
  ['--preserve-symlinks-main', path.join(checkout, 'dist/main.js')],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: process.env.OA_E2E_PORT ?? '3109',
      HOST: '127.0.0.1',
      OA_DEV_AUTH: 'true',
      OA_SEED_DEMO: 'true',
      OA_DB_PATH: path.join(directory, 'test.sqlite'),
      OA_UPLOAD_DIR: path.join(directory, 'uploads'),
    },
  },
);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', () => {
  fs.rmSync(directory, { recursive: true, force: true });
  process.exitCode = 1;
});
child.on('exit', (code) => {
  fs.rmSync(directory, { recursive: true, force: true });
  process.exitCode = code ?? 0;
});
