import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots');

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

test.describe('OA Approval Full-Stack E2E', () => {
  test('full approval lifecycle via RJSF form, FEEL routing, notifications, and 4-tab template studio', async ({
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

    // 1. Requester opens /new and submits Expense Reimbursement (amount = 8000 -> triggers Finance stage)
    await page.goto('/new');
    await expect(page.getByRole('heading', { name: '发起审批' })).toBeVisible();
    await page.getByTestId('tpl-card-expense_reimbursement').click();
    await page.waitForTimeout(200);

    await page.locator('#root_title').fill('差旅机票与酒店报销');
    await page.locator('#root_amount').fill('8000');
    await page.locator('form button[type="button"]').first().click();
    await page.getByRole('option', { name: '差旅费' }).click();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'new-approval-rjsf.png'),
      fullPage: true,
    });

    await page.getByTestId('submit-approval-btn').click();
    await expect(page).toHaveURL('/');

    // 2. Switch to Manager -> verify todo in TanStack Table, open detail drawer, comment & approve
    await switchDevUser(page, /张伟/);
    await expect(page.getByText('差旅机票与酒店报销')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'workbench-list.png'),
      fullPage: true,
    });

    await page.getByText('差旅机票与酒店报销').first().click();
    await expect(page.getByTestId('approve-btn')).toBeVisible();

    await page.getByPlaceholder('发表评论…').fill('金额核实无误，同意');
    await page.getByRole('button', { name: '发送' }).click();
    await expect(page.getByText('金额核实无误，同意')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'detail-drawer.png'),
      fullPage: true,
    });

    await page.getByTestId('approve-btn').click();
    await expect(page.getByTestId('approve-btn')).not.toBeVisible();
    await page.keyboard.press('Escape');

    // 3. Switch to Finance -> check unread notification, open detail & approve -> status becomes approved
    await switchDevUser(page, /王芳/);
    await page.getByRole('link', { name: /站内信/ }).click();
    await expect(page.getByText('您有新的待审批任务').first()).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'notifications.png'),
      fullPage: true,
    });

    await page.getByText('您有新的待审批任务').first().click();
    await expect(page.getByTestId('approve-btn')).toBeVisible();
    await page.getByTestId('approve-btn').click();
    await expect(page.getByText('已通过').first()).toBeVisible();
    await page.keyboard.press('Escape');

    // 4. Switch to Admin -> test 2-level Template Management + 4-tab Template Studio
    await switchDevUser(page, /系统管理员/);
    await page.getByRole('link', { name: '模板管理' }).click();
    await expect(page.getByRole('heading', { name: '审批模板管理' })).toBeVisible();
    await page.getByRole('button', { name: '进入设计' }).first().click();

    // Form Design 3-panel tab (default)
    await expect(page.getByText('控件库')).toBeVisible();
    await expect(page.getByText('属性配置')).toBeVisible();
    await page.getByRole('button', { name: '真实预览' }).click();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'templates-form-builder.png'),
      fullPage: true,
    });

    // Flow Designer tab (FlowGram Fixed Layout)
    await page.getByRole('tab', { name: '2. 流程设计' }).click();
    await expect(page.getByText('发起人')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'templates-flow-designer.png'),
      fullPage: true,
    });

    // Settings tab -> edit draft name without publishing
    await page.getByRole('tab', { name: '3. 高级设置' }).click();
    await page.getByTestId('tpl-name-input').fill('未发布草稿名称');
    await page.getByTestId('save-draft-btn').click();
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: '草稿已保存' })).toBeVisible();

    // Versions tab
    await page.getByRole('tab', { name: '版本历史' }).click();
    await expect(page.getByRole('cell', { name: 'v1' })).toBeVisible();

    // Switch back to Requester -> draft name must NOT leak into /new
    await switchDevUser(page, /李四/);
    await page.getByRole('navigation').getByRole('link', { name: '发起审批' }).click();
    await expect(page.getByText('未发布草稿名称')).toHaveCount(0);

    expect(errors).toEqual([]);
  });
});
