import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_PME3_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots', 'pme3');

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

test.describe('PME-3: Template Versions, Form Details & Settings E2E', () => {
  test('referenced-field delete warning, date defaultToday, and version snapshot & restore', async ({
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

    // 1. Admin opens 采购申请 -> Form Studio
    await page.goto('/');
    await switchDevUser(page, /系统管理员/);
    await page.getByRole('link', { name: '模板管理' }).click();
    const purchaseRow = page.locator('tr', { hasText: '采购申请' });
    await purchaseRow.getByRole('button', { name: '进入设计' }).click();

    // Try deleting 预估总金额（元） which is referenced by form.amount >= 10000 in workflow
    await page.getByTestId('canvas-field-amount').click();
    await page.getByTestId('canvas-field-amount').getByRole('button', { name: '删除字段' }).click();
    await expect(
      page.getByText(/确认删除字段「预估总金额（元）」/),
    ).toBeVisible();
    await expect(page.getByText(/流程分支条件/)).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-form-ref-delete-warning.png'),
      fullPage: true,
    });
    await page.getByRole('button', { name: '取消' }).click();

    // Select 期望交付日期 -> enable defaultToday -> save & publish
    await page.getByTestId('canvas-field-expectedDate').click();
    await expect(page.getByLabel('默认填充当天日期')).toBeVisible();
    await page.getByLabel('默认填充当天日期').click();
    await page.getByRole('button', { name: '发布版本' }).click();
    await page.getByRole('button', { name: '确认发布' }).click();
    await expect(page.getByText(/已发布新版本/)).toBeVisible();

    // 2. Switch to 版本历史 tab -> view snapshot & verify restore button
    await page.getByRole('tab', { name: '版本历史' }).click();
    await expect(page.getByTestId('view-snapshot-1')).toBeVisible();
    await expect(page.getByTestId('restore-version-1')).toBeVisible();
    await page.getByTestId('view-snapshot-1').click();
    await expect(page.getByText('版本快照 v1')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-template-version-snapshot.png'),
      fullPage: true,
    });
    await page.getByRole('dialog').getByRole('button', { name: '关闭' }).first().click();
    await expect(page.getByText('版本快照 v1')).not.toBeVisible();

    // 3. Verify defaultToday populates today's date on /new
    await switchDevUser(page, /李四/);
    await page.getByRole('navigation').getByRole('link', { name: '发起审批' }).click();
    await page.getByTestId('tpl-card-purchase_request').click();
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await expect(page.locator('#root_expectedDate')).toContainText(todayStr);

    expect(errors).toEqual([]);
  });
});
