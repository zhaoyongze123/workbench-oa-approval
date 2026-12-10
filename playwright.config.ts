import { defineConfig } from '@playwright/test';

const port = Number(process.env.OA_E2E_PORT ?? 3109);
if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 3108)
  throw new Error('Invalid OA_E2E_PORT: 3108 is reserved for the demo');

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  workers: 1,
  retries: 0,
  reporter: process.env.OA_E2E_TRACE === '1' ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1280, height: 800 },
    trace: process.env.OA_E2E_TRACE === '1' ? 'on' : 'retain-on-failure',
    screenshot: process.env.OA_E2E_TRACE === '1' ? 'on' : 'only-on-failure',
    video: process.env.OA_E2E_TRACE === '1' ? 'on' : 'retain-on-failure',
  },
  // 独立 E2E 目录随测试库一起重建，不能与本地演示 /tmp/oa-uploads 共用或互相清理。
  webServer: {
    command: 'node scripts/start-e2e.mjs',
    url: `http://127.0.0.1:${port}/api/health/ready`,
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
