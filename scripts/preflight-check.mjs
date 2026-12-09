#!/usr/bin/env node
/**
 * 生产配置预检：在不启动服务的情况下，用与运行时完全相同的校验逻辑检查环境配置文件。
 * 需要先执行 npm run build（脚本复用 dist 中的校验实现）。
 *
 * 用法：
 *   node scripts/preflight-check.mjs --env-file deploy/production.env.example
 */
import fs from 'node:fs';
import path from 'node:path';

function readArg(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  if (!value) throw new Error(`缺少 --${name} 的取值`);
  return value;
}

function parseEnvFile(file) {
  const env = {};
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) env[key] = value;
  }
  return env;
}

async function main() {
  const envFile = readArg('env-file');
  let env;
  if (envFile) {
    const resolved = path.resolve(envFile);
    if (!fs.existsSync(resolved)) throw new Error(`配置文件不存在：${resolved}`);
    env = parseEnvFile(resolved);
  } else {
    // 未指定配置文件时校验当前进程环境变量，便于在容器内执行预检。
    env = { ...process.env };
  }
  const { loadRuntimeConfig } = await import('../dist/config/runtime-config.js');
  const { loadWorkbenchConfig } = await import('../dist/workbench/config.js');

  const checks = [];
  try {
    const runtime = loadRuntimeConfig(env, process.cwd());
    checks.push({
      name: '运行时配置',
      ok: true,
      detail: `tier=${runtime.tier} dbPath=${runtime.dbPath} allowlist=${runtime.sourceAllowlist.length} 条 rateLimit=${runtime.rateLimit ? runtime.rateLimit.max : 'off'}`,
    });
  } catch (error) {
    checks.push({
      name: '运行时配置',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  try {
    const workbench = loadWorkbenchConfig(env);
    checks.push({
      name: 'Workbench 配置',
      ok: true,
      detail: `applicationId=${workbench.applicationId} audience=${workbench.workbench.audience}`,
    });
  } catch (error) {
    checks.push({
      name: 'Workbench 配置',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  for (const check of checks) {
    process.stdout.write(`${check.ok ? 'PASS' : 'FAIL'}  ${check.name}：${check.detail}\n`);
  }

  // 生产编排会在容器内注入 OA_DB_PATH；配置文件未声明时必须显式提醒，避免误以为本机路径会被使用。
  if (env.OA_DB_PATH === undefined && (env.OA_ENV === 'production' || env.OA_ENV === 'staging')) {
    process.stdout.write(
      'WARN  数据库路径：配置文件未声明 OA_DB_PATH，生产编排将注入 /app/data/oa-approval.sqlite，请确认已挂载持久化卷\n',
    );
  }

  if (checks.some((check) => !check.ok)) process.exit(1);
}

main().catch((error) => {
  process.stderr.write(`预检失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
