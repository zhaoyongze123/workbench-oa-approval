#!/usr/bin/env node
/**
 * 从一致性备份恢复 SQLite 数据库。
 * 恢复前必须停止服务；脚本会校验备份完整性，并在未显式 --force 时拒绝覆盖现有数据库。
 *
 * 用法：
 *   node scripts/restore-sqlite.mjs --from /app/data/oa-backups/oa-backup-xxx.sqlite --db /app/data/oa-approval.sqlite [--force]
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

function main() {
  const from = path.resolve(readArg('from', ''));
  const target = path.resolve(readArg('db', process.env.OA_DB_PATH ?? ''));
  const force = process.argv.includes('--force');

  if (!from || !target) throw new Error('必须同时指定 --from 与 --db');
  if (!fs.existsSync(from)) throw new Error(`备份文件不存在：${from}`);
  assertIntegrity(from);

  if (fs.existsSync(target) && !force) {
    throw new Error('目标数据库已存在；确认服务已停止并核对备份后，使用 --force 覆盖');
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.restore-tmp`;
  fs.copyFileSync(from, temporary);
  assertIntegrity(temporary);

  // 覆盖前移除旧库及其 WAL/SHM，避免残留日志与新库不一致。
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(`${target}${suffix}`, { force: true });
  }
  fs.renameSync(temporary, target);

  process.stdout.write(
    `${JSON.stringify({ restored: target, from, integrity: 'ok' }, null, 2)}\n`,
  );
}

try {
  main();
} catch (error) {
  process.stderr.write(`恢复失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
