import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  workers: 1,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:3109',
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  // 独立 E2E 目录随测试库一起重建，不能与本地演示 /tmp/oa-uploads 共用或互相清理。
  webServer: {
    command:
      'rm -f /tmp/oa-e2e.sqlite /tmp/oa-e2e.sqlite-wal /tmp/oa-e2e.sqlite-shm && rm -rf /tmp/oa-approval-e2e-uploads && OA_UPLOAD_DIR=/tmp/oa-approval-e2e-uploads PORT=3109 OA_DEV_AUTH=true OA_SEED_DEMO=true OA_DB_PATH=/tmp/oa-e2e.sqlite node dist/main.js',
    url: 'http://127.0.0.1:3109/api/health/ready',
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
