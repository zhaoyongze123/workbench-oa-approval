import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots');

test.describe('System Management E2E (Users, Permissions, Analytics, Settings)', () => {
  test('admin navigates and operates Users/Groups, Permissions/Audit, Analytics, and Settings/Backup', async ({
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
    await page.getByTestId('dev-user-switch').click();
    await page.getByRole('option', { name: /系统管理员/ }).click();

    // 1. User Management + User Groups
    await page.getByRole('link', { name: '用户管理' }).click();
    await expect(page.getByRole('heading', { name: '用户管理' })).toBeVisible();
    await expect(page.getByText('李四（员工）')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'admin-users.png'),
      fullPage: true,
    });

    await page.getByRole('tab', { name: '用户组管理' }).click();
    await page.getByRole('button', { name: '新建用户组' }).click();
    await page.getByPlaceholder('例如：财务复核组').fill('采购复核组');
    await page.getByRole('button', { name: '保存用户组' }).click();
    await expect(page.getByText('采购复核组')).toBeVisible();

    // 2. Permissions & Audit Logs
    await page.getByRole('link', { name: '权限管理' }).click();
    await expect(page.getByRole('heading', { name: '权限管理' })).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'admin-permissions.png'),
      fullPage: true,
    });
    await page.getByRole('tab', { name: '权限与操作审计' }).click();
    await expect(page.getByText('创建用户组').first()).toBeVisible();

    // 3. Analytics
    await page.getByRole('link', { name: '统计分析' }).click();
    await expect(page.getByRole('heading', { name: '统计分析' })).toBeVisible();
    await expect(page.getByText('总审批量')).toBeVisible();
    await expect(page.getByText('审批通过率')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'admin-analytics.png'),
      fullPage: true,
    });

    // 4. System Settings & SQLite Backup
    await page.getByRole('link', { name: '系统设置' }).click();
    await expect(page.getByRole('heading', { name: '系统设置' })).toBeVisible();
    await page.getByRole('button', { name: '保存通用设置' }).click();
    await expect(page.getByText('设置已保存')).toBeVisible();

    await page.getByRole('tab', { name: '附件与数据' }).click();
    await page.getByRole('button', { name: '立即备份 SQLite 数据库' }).click();
    await expect(page.getByText(/备份完成：oa-backup-/)).toBeVisible();

    await page.getByRole('tab', { name: 'Workbench 与状态' }).click();
    await expect(page.getByText('运行正常', { exact: true })).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'admin-settings.png'),
      fullPage: true,
    });

    expect(errors).toEqual([]);
  });
});
