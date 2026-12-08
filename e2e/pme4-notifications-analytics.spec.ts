import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_PME4_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots', 'pme4');

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

test.describe('PME-4: Notifications & Analytics Closure E2E', () => {
  test('notifications category filter & pagination, analytics time range, approver leaderboard, and controlled CSV export', async ({
    page,
  }) => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(`console.error: ${msg.text()}`);
      }
    });

    // 1. Notifications page: category filter + pagination
    await page.goto('/');
    await switchDevUser(page, /张伟/);
    await page.getByRole('link', { name: /站内信/ }).click();
    await expect(page.getByRole('heading', { name: '站内信' })).toBeVisible();
    await expect(page.getByTestId('notification-category-filter')).toBeVisible();
    await page.getByTestId('notification-category-filter').click();
    await page.getByRole('option', { name: '待办与流转' }).click();
    await page.waitForTimeout(200);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-notifications-filter-pagination.png'),
      fullPage: true,
    });

    // 2. Analytics page: time range + approver leaderboard + controlled export
    await switchDevUser(page, /系统管理员/);
    await page.getByRole('link', { name: '统计分析' }).click();
    await expect(page.getByRole('heading', { name: '统计分析' })).toBeVisible();
    await expect(page.getByTestId('analytics-range-select')).toBeVisible();
    await expect(page.getByTestId('approver-leaderboard-card')).toBeVisible();

    await page.getByTestId('analytics-range-select').click();
    await page.getByRole('option', { name: '近 30 天' }).click();
    await page.waitForTimeout(300);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-analytics-range-leaderboard.png'),
      fullPage: true,
    });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-csv-btn').click(),
    ]);
    expect(download.suggestedFilename()).toContain('oa-analytics-');

    expect(errors).toEqual([]);
  });
});
