#!/usr/bin/env node
/**
 * 生产升级/迁移前的一致性 SQLite 备份。
 * 使用 better-sqlite3 的在线备份接口，不直接复制正在写入的 -wal/-shm 文件。
 *
 * 用法：
 *   node scripts/backup-sqlite.mjs --db /app/data/oa-approval.sqlite [--out /app/data/oa-backups] [--keep 30]
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

function readArg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return fallback;
  const value = process.argv[index + 1];
  if (!value) throw new Error(`缺少 --${name} 的取值`);
  return value;
}

function assertIntegrity(file) {
  const db = new Database(file, { readonly: true });
  try {
    const result = db.pragma('integrity_check', { simple: true });
    if (result !== 'ok') throw new Error(`备份完整性校验失败：${result}`);
  } finally {
    db.close();
  }
}

async function main() {
  const dbPath = path.resolve(readArg('db', process.env.OA_DB_PATH ?? ''));
  if (!process.env.OA_DB_PATH && !process.argv.includes('--db')) {
    throw new Error('必须通过 --db 或 OA_DB_PATH 指定数据库路径');
  }
  if (!fs.existsSync(dbPath)) throw new Error(`数据库不存在：${dbPath}`);

  const outDir = path.resolve(
    readArg('out', path.join(path.dirname(dbPath), 'oa-backups')),
  );
  const keepDays = Number(readArg('keep', '30'));
  if (!Number.isInteger(keepDays) || keepDays < 1) {
    throw new Error('--keep 必须是正整数天数');
  }

  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `oa-backup-${stamp}.sqlite`;
  const destination = path.join(outDir, filename);

  const source = new Database(dbPath, { readonly: true });
  try {
    await source.backup(destination);
  } finally {
    source.close();
  }
  assertIntegrity(destination);

  const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000;
  let pruned = 0;
  for (const name of fs.readdirSync(outDir)) {
    if (!name.endsWith('.sqlite')) continue;
    const full = path.join(outDir, name);
    if (fs.statSync(full).mtimeMs < cutoff) {
      fs.unlinkSync(full);
      pruned += 1;
    }
  }

  const stat = fs.statSync(destination);
  process.stdout.write(
    `${JSON.stringify(
      {
        backup: destination,
        sizeBytes: stat.size,
        integrity: 'ok',
        pruned,
      },
      null,
      2,
    )}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`备份失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
