import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_PME2_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots', 'pme2');

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

test.describe('PME-2: Workflow Studio Depth & Return-to-Stage E2E', () => {
  test('MemberGroupPicker, fallback_user, returnPolicy, ConditionRuleBuilder, and runtime return flow', async ({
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

    // 使用独立采购模板，避免修改后污染其他用例的基础演示配置。
    const originalResponse = await page.request.get('/api/admin/templates', {
      headers: { 'x-dev-user-id': 'u_admin' },
    });
    const original = (await originalResponse.json()).templates.find(
      (item: { code: string }) => item.code === 'purchase_request',
    );
    const cloneResponse = await page.request.post('/api/templates', {
      headers: { 'x-dev-user-id': 'u_admin' },
      data: {
        code: `pme2_purchase_${Date.now()}`,
        name: 'PME2采购验证',
        description: original.description,
        category: original.category,
        formSchema: original.formSchema,
        uiSchema: original.uiSchema,
        flowDefinition: original.flowConfig,
      },
    });
    expect(cloneResponse.ok(), await cloneResponse.text()).toBeTruthy();
    const clone = await cloneResponse.json();
    // 1. Admin opens 采购申请 -> 流程设计
    await page.goto('/');
    await switchDevUser(page, /系统管理员/);
    await page.getByRole('link', { name: '模板管理' }).click();
    const purchaseRow = page.locator('tr', { hasText: 'PME2采购验证' });
    await purchaseRow.getByRole('button', { name: '进入设计' }).click();
    await page.getByRole('tab', { name: '流程设计' }).click();

    // 2. Select 财务复核 node -> MemberGroupPicker + fallback_user + returnPolicy
    await page.getByText('财务复核').first().click();
    await expect(page.getByTestId('node-users-picker')).toBeVisible();

    // Select 审批人为空时 -> 指定兜底人
    await page.getByRole('combobox').filter({ hasText: '转交管理员' }).click();
    await page.getByRole('option', { name: '指定兜底人' }).click();
    await expect(page.getByTestId('fallback-user-picker')).toBeVisible();
    await page
      .getByTestId('fallback-user-picker')
      .getByRole('button', { name: /系统管理员/ })
      .click();

    // Select 退回策略 -> 允许退回上一节点
    await page.getByTestId('return-policy-select').click();
    await page.getByRole('option', { name: '允许退回上一节点' }).click();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-workflow-node-member-fallback-return.png'),
      fullPage: true,
    });

    // 3. Select condition_branch node -> ConditionRuleBuilder + FEEL input
    await page.getByText('大额采购 >= 10000').first().click();
    await expect(page.getByTestId('workflow-condition-builder')).toBeVisible();
    await expect(page.getByTestId('condition-feel-input')).toHaveValue(
      /form\.amount >= 10000/,
    );
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-workflow-condition-builder.png'),
      fullPage: true,
    });

    // 4. Save & publish template
    await page.getByRole('button', { name: '保存草稿' }).click();
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: '草稿已保存' })).toBeVisible();
    await page.getByRole('button', { name: '发布版本' }).click();
    await page.getByRole('button', { name: '确认发布' }).click();
    await expect(page.getByText(/已发布新版本/)).toBeVisible();

    // 5. Runtime: 李四 submits 采购申请 (amount 15000), 张伟 approves, 王芳 returns to 张伟
    await switchDevUser(page, /李四/);
    await page.getByRole('navigation').getByRole('link', { name: '发起审批' }).click();
    await page.getByTestId(`tpl-card-${clone.code}`).click();
    await page.locator('#root_title').fill('PME2 退回测试采购单');
    await page.locator('#root_vendor').fill('华为技术有限公司');
    await page.locator('#root_amount').fill('15000');
    await page.getByTestId('submit-approval-btn').click();
    await expect(page).toHaveURL('/');

    await switchDevUser(page, /张伟/);
    await page.getByText('PME2 退回测试采购单').first().click();
    await page.getByTestId('approve-btn').click();
    await page.keyboard.press('Escape');

    await switchDevUser(page, /王芳/);
    await page.getByText('PME2 退回测试采购单').first().click();
    await expect(page.getByTestId('return-btn')).toBeVisible();
    await page.getByPlaceholder('填写审批意见（驳回时必填）').fill('请补充供应商报价单');
    await page.getByTestId('return-btn').click();
    await page.getByRole('button', { name: '确认退回' }).click();
    await expect(page.getByText('已退回').first()).toBeVisible();

    expect(errors).toEqual([]);
  });
});
