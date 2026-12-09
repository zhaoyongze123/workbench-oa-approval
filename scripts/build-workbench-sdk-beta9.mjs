import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = process.argv[2];
if (!source) {
  console.error('Usage: node scripts/build-workbench-sdk-beta9.mjs <SDK-checkout>');
  process.exit(2);
}

const checkout = path.resolve(source);
const packageDirectory = path.join(checkout, 'packages/workbench-sdk');
const expectedCommit = '62cbf914011a47603ffffb77f87ea30605fb5ec3';
const commit = spawnSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], {
  encoding: 'utf8',
});
if (commit.status !== 0 || commit.stdout.trim() !== expectedCommit) {
  throw new Error(`SDK checkout must be ${expectedCommit}`);
}
const status = spawnSync('git', ['-C', checkout, 'status', '--porcelain'], {
  encoding: 'utf8',
});
if (status.status !== 0 || status.stdout.trim()) {
  throw new Error('SDK checkout must be clean');
}
const sdkPackage = JSON.parse(
  readFileSync(path.join(packageDirectory, 'package.json'), 'utf8'),
);
if (sdkPackage.version !== '0.1.0-beta.9') {
  throw new Error('SDK package version does not match beta.9');
}

const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'workbench-sdk-beta9-'));
const buildDirectory = path.join(tempRoot, 'packages/workbench-sdk');
try {
  cpSync(packageDirectory, buildDirectory, {
    recursive: true,
    filter: (entry) =>
      !entry.includes(`${path.sep}node_modules`) && !entry.includes(`${path.sep}dist`),
  });
  cpSync(
    path.join(root, 'scripts/locks/workbench-sdk-beta9-package-lock.json'),
    path.join(buildDirectory, 'package-lock.json'),
  );
  const install = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], {
    cwd: buildDirectory,
    stdio: 'inherit',
  });
  if (install.status !== 0) throw new Error('SDK dependency installation failed');
  const pack = spawnSync('npm', ['pack', '--pack-destination', root], {
    cwd: buildDirectory,
    stdio: 'inherit',
  });
  if (pack.status !== 0) throw new Error('SDK npm pack failed');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
