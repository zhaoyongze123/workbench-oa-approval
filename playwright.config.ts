import { defineConfig } from '@playwright/test';

const port = Number(process.env.OA_E2E_PORT ?? 3109);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error('Invalid OA_E2E_PORT');

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  workers: 1,
  retries: 0,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command: 'node scripts/start-e2e.mjs',
    url: `http://127.0.0.1:${port}/api/health/ready`,
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
