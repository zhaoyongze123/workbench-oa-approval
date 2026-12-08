import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_TRACK5_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots', 'track5');

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

test.describe('Track-5: Admin Settings Maturity E2E', () => {
  test('supports live appName branding, unsaved tab guard, reset to defaults, and SQLite backup history', async ({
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

    await page.goto('/');
    await switchDevUser(page, /系统管理员/);
    await page.getByRole('link', { name: '系统设置' }).click();
    await expect(page.getByRole('heading', { name: '系统设置' })).toBeVisible();

    // 1. Modify appName -> unsaved badge appears -> tab switch triggers ConfirmDialog
    const nameInput = page.getByLabel('平台显示名称');
    await nameInput.fill('意谱智批工作台');
    await expect(page.getByText('有未保存更改')).toBeVisible();

    await page.getByRole('tab', { name: '审批规则' }).click();
    await expect(page.getByText('放弃未保存的设置修改？')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-unsaved-guard-dialog.png'),
      fullPage: true,
    });
    await page.getByRole('button', { name: '继续编辑' }).click();

    // 2. Save appName -> AppShell updates immediately
    await page.getByRole('button', { name: '保存通用设置' }).click();
    await expect(page.getByText('设置已保存')).toBeVisible();
    await expect(page.locator('aside').getByText('意谱智批工作台')).toBeVisible();

    // 3. Reset to defaults -> restores OA 审批平台
    await page.getByRole('button', { name: '恢复默认' }).click();
    await expect(page.getByText('恢复该分类的默认设置？')).toBeVisible();
    await page.getByRole('button', { name: '确认恢复默认' }).click();
    await expect(page.getByText('已恢复默认设置')).toBeVisible();
    await expect(page.locator('aside').getByText('OA 审批平台')).toBeVisible();

    // 4. SQLite Backup history & audit tab
    await page.getByRole('tab', { name: '附件与数据' }).click();
    await page.getByRole('button', { name: '立即备份 SQLite 数据库' }).click();
    await expect(page.getByText(/备份完成：oa-backup-/)).toBeVisible();
    await expect(page.getByText(/oa-backup-.*\.sqlite/).first()).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-backup-history-and-files.png'),
      fullPage: true,
    });

    await page.getByRole('tab', { name: 'Workbench 与状态' }).click();
    await expect(page.getByText('安全审计日志保留策略')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '03-runtime-and-audit-policy.png'),
      fullPage: true,
    });

    expect(errors).toEqual([]);
  });
});
