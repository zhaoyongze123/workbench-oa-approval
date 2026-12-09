import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-personal-center-92-'));
const child = spawn(process.execPath, ['dist/main.js'], {
  env: {
    ...process.env,
    PORT: process.env.PORT || '3192',
    OA_DEV_AUTH: 'true',
    OA_SEED_DEMO: 'true',
    OA_DB_PATH: path.join(testDataDir, 'approval.sqlite'),
    OA_UPLOAD_DIR: path.join(testDataDir, 'uploads'),
  },
  stdio: 'inherit',
});

let stopping = false;
const stop = (signal) => {
  if (stopping) return;
  stopping = true;
  child.kill(signal);
};

process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));

child.on('exit', (code, signal) => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
  process.exitCode = code ?? (signal ? 1 : 0);
});
