#!/usr/bin/env node
/**
 * 部署后冒烟检查：验证存活/就绪探针、前端入口与身份边界。
 *
 * 用法：
 *   node scripts/smoke-check.mjs --base-url http://127.0.0.1:3108 [--expect-tier production]
 */
function readArg(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  if (!value) throw new Error(`缺少 --${name} 的取值`);
  return value;
}

async function main() {
  const baseUrl = (readArg('base-url') ?? 'http://127.0.0.1:3108').replace(/\/+$/, '');
  const expectTier = readArg('expect-tier');
  const results = [];

  const record = (name, ok, detail) => results.push({ name, ok, detail });

  const live = await fetch(`${baseUrl}/api/health/live`);
  const liveBody = await live.json().catch(() => ({}));
  record(
    '存活探针',
    live.ok && liveBody.status === 'ok',
    `status=${live.status} tier=${liveBody.tier} version=${liveBody.version}`,
  );
  if (expectTier && liveBody.tier !== expectTier) {
    record('部署层级', false, `期望 ${expectTier}，实际 ${liveBody.tier}`);
  } else if (expectTier) {
    record('部署层级', true, `tier=${liveBody.tier}`);
  }

  const ready = await fetch(`${baseUrl}/api/health/ready`);
  const readyBody = await ready.json().catch(() => ({}));
  record(
    '就绪探针',
    ready.ok && readyBody.checks?.database === 'ok',
    `status=${ready.status} database=${readyBody.checks?.database}`,
  );

  const frontend = await fetch(`${baseUrl}/`);
  record('前端入口', frontend.ok, `status=${frontend.status}`);

  const hardened = expectTier === 'production' || expectTier === 'staging';
  if (hardened) {
    const me = await fetch(`${baseUrl}/api/me`, {
      headers: { 'x-dev-user-id': 'u_admin' },
    });
    record(
      '开发身份隔离',
      me.status === 401,
      `携带 x-dev-user-id 访问 /api/me 返回 ${me.status}（期望 401）`,
    );
  }

  for (const result of results) {
    process.stdout.write(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}：${result.detail}\n`);
  }
  if (results.some((result) => !result.ok)) process.exit(1);
}

main().catch((error) => {
  process.stderr.write(`冒烟检查失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
