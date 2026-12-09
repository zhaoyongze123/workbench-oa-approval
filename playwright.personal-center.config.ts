import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'personal-center-92.spec.ts',
  timeout: 45_000,
  workers: 1,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:3192',
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command: 'node scripts/run-personal-center-e2e-server.mjs',
    url: 'http://127.0.0.1:3192/api/health/ready',
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
