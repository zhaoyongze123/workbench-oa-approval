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

test.describe('Studio v2 & 6-Template Runtime E2E', () => {
  test('6 templates management, Form Studio, FlowGram Workflow Studio, and parallel/handling runtime flows', async ({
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

    // 1. Admin inspects /templates (seeded templates) and opens Studio on 合同审批 (parallel v2)
    await page.goto('/');
    await switchDevUser(page, /系统管理员/);
    await page.getByRole('link', { name: '模板管理' }).click();
    await expect(
      page.getByRole('heading', { name: '审批模板管理' }),
    ).toBeVisible();
    await expect(page.getByText('合同审批')).toBeVisible();
    await expect(page.getByText('入职办理')).toBeVisible();
    await expect(page.getByText('通用审批')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'studio-templates-list.png'),
      fullPage: true,
    });

    // Enter Studio for 合同审批
    const contractRow = page.locator('tr', { hasText: '合同审批' });
    await contractRow.getByRole('button', { name: '进入设计' }).click();

    // Form Studio: add a control & inspect
    await expect(page.getByText('控件库')).toBeVisible();
    await page.getByRole('button', { name: '金额', exact: true }).click();
    await expect(page.getByText('金额（元）').first()).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'studio-form.png'),
      fullPage: true,
    });

    // Workflow Studio: FlowGram canvas with parallel branches + inline adder
    await page.getByRole('tab', { name: '2. 流程设计' }).click();
    await expect(page.getByText('发起合同')).toBeVisible();
    await expect(page.getByText('法务审核').first()).toBeVisible();
    await expect(page.getByText('财务审核').first()).toBeVisible();
    const adder = page.getByTestId('adder-start_contract');
    await adder.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: '选择流程节点类型' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '选择流程节点类型' })).toHaveCount(0);
    await expect(adder).toBeFocused();
    await page.getByTestId('adder-start_contract').click();
    await page.getByRole('button', { name: '抄送人' }).click();
    await expect(page.getByText('抄送：直属主管')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'studio-workflow.png'),
      fullPage: true,
    });

    // Intentionally abandon the unsaved design demonstration before testing the published template.
    await switchDevUser(page, /李四/);
    const discardDesign = page.getByRole('dialog', { name: '离开当前页面？' });
    await expect(discardDesign).toBeVisible();
    await discardDesign.getByRole('button', { name: '放弃修改并离开' }).click();
    await expect(page).toHaveURL('/');
    // 2. Requester submits Contract Review (parallel legal + finance)
    await page.getByRole('navigation').getByRole('link', { name: '发起审批' }).click();
    await expect(page.getByTestId('tpl-card-contract_review')).toBeVisible();
    await page.getByTestId('tpl-card-contract_review').click();
    await page.waitForTimeout(200);

    await page.locator('#root_title').fill('年度云服务采购合同');
    await page.locator('#root_counterparty').fill('阿里云计算有限公司');
    await page.locator('#root_contractAmount').fill('50000');
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'new-approval-v2.png'),
      fullPage: true,
    });

    await page.getByTestId('submit-approval-btn').click();
    await expect(page).toHaveURL('/');

    // Manager/Legal approves branch 1
    await switchDevUser(page, /张伟/);
    await page.getByText('年度云服务采购合同').first().click();
    await expect(page.getByRole('heading', { name: '审批进度' })).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'detail-parallel-v2.png'),
      fullPage: true,
    });
    await page.getByTestId('approve-btn').click();
    await page.keyboard.press('Escape');

    // Finance approves branch 2 -> instance becomes approved
    await switchDevUser(page, /王芳/);
    await page.getByText('年度云服务采购合同').first().click();
    await page.getByTestId('approve-btn').click();
    await expect(page.getByText('已通过').first()).toBeVisible();
    await page.keyboard.press('Escape');

    // 3. Employee Onboarding (handling node + editable field patch)
    await switchDevUser(page, /李四/);
    await page.getByRole('navigation').getByRole('link', { name: '发起审批' }).click();
    await page.getByTestId('tpl-card-employee_onboarding').click();
    await page.waitForTimeout(200);
    await page.locator('#root_title').fill('赵新员');
    await page.locator('#root_department').fill('研发部');
    // Pick joinDate via DatePicker
    await page.locator('#root_joinDate').click();
    await page.locator('[role="gridcell"] button').first().click();
    await page.getByTestId('submit-approval-btn').click();
    await expect(page).toHaveURL('/');

    await switchDevUser(page, /张伟/);
    await page.getByText('赵新员').first().click();
    await expect(page.getByText('办理').first()).toBeVisible();
    const seatInput = page.getByTestId('editable-field-seatNo');
    await expect(seatInput).toBeVisible();
    await seatInput.fill('A-108');
    await page.getByRole('button', { name: '完成办理' }).click();
    await expect(page.getByText('A-108')).toBeVisible();

    expect(errors).toEqual([]);
  });
});
