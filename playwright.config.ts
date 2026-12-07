import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:3109',
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command:
      'PORT=3109 OA_DEV_AUTH=true OA_SEED_DEMO=true OA_DB_PATH=/tmp/oa-e2e.sqlite node dist/main.js',
    url: 'http://127.0.0.1:3109/api/health/ready',
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
