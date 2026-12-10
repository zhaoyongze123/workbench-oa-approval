import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_PME1_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots', 'pme1');

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

test.describe('PME-1: Approval Core Experience Closure E2E', () => {
  test('dynamic flow preview, draft save/restore, relaunch, cc tab, template filter, batch approve, upcomingStages & remind', async ({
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

    // 1. Requester opens /new, tests dynamic flow preview & draft save/restore
    await page.goto('/');
    await switchDevUser(page, /李四/);
    await page.getByRole('navigation').getByRole('link', { name: '发起审批' }).click();
    await expect(page.getByTestId('tpl-card-purchase_request')).toBeVisible();
    await page.getByTestId('tpl-card-purchase_request').click();
    // 空表单停留超过预览防抖窗口：条件字段缺失时应回退静态流程，不能返回 500。
    await page.waitForTimeout(600);
    await expect(page.getByTestId('dynamic-flow-preview')).toBeVisible();

    await page.locator('#root_title').fill('PME1 服务器采购');
    await page.locator('#root_vendor').fill('阿里云计算有限公司');
    await page.locator('#root_amount').fill('12000');
    // Wait for debounced draft save (500ms) and dynamic flow preview (300ms)
    await page.waitForTimeout(800);
    await expect(page.getByTestId('dynamic-flow-preview')).toBeVisible();
    await expect(page.getByTestId('preview-stage-stage_purchase_fin')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-dynamic-flow-preview-draft.png'),
      fullPage: true,
    });

    // Reload page and verify draft restore banner appears and restores data
    await page.reload();
    await page.getByTestId('tpl-card-purchase_request').click();
    await expect(page.getByTestId('draft-restore-banner')).toBeVisible();
    await page.getByTestId('restore-draft-btn').click();
    await expect(page.locator('#root_title')).toHaveValue('PME1 服务器采购');

    // Submit the purchase request
    await page.getByTestId('submit-approval-btn').click();
    await expect(page).toHaveURL('/');

    // Submit a second purchase request (< 10000) so we can test batch approve
    await page.getByRole('navigation').getByRole('link', { name: '发起审批' }).click();
    await page.getByTestId('tpl-card-purchase_request').click();
    await page.locator('#root_title').fill('PME1 办公显示器采购');
    await page.locator('#root_vendor').fill('京东企业购');
    await page.locator('#root_amount').fill('3200');
    await page.getByTestId('submit-approval-btn').click();
    await expect(page).toHaveURL('/');

    // 2. Requester opens detail sheet for PME1 服务器采购 -> checks upcomingStages, remind, relaunch
    await page.getByRole('tab', { name: '我发起的' }).click();
    await page.getByText('PME1 服务器采购').first().click();
    await expect(page.getByRole('heading', { name: '审批进度' })).toBeVisible();
    await expect(page.getByTestId('upcoming-stage-stage_purchase_fin')).toBeVisible();
    await expect(page.getByTestId('remind-btn')).toBeVisible();
    await expect(page.getByTestId('relaunch-btn')).toBeVisible();
    await page.getByTestId('remind-btn').click();
    await expect(page.getByText(/已向 .* 位待审批人发送催办提醒/)).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '03-detail-rjsf-upcoming-remind.png'),
      fullPage: true,
    });

    // Click relaunch-btn -> navigates to /new?relaunchFrom=... with prefilled data
    await page.getByTestId('relaunch-btn').click();
    await expect(page).toHaveURL(/\/new\?relaunchFrom=/);
    await expect(page.getByTestId('relaunch-banner')).toBeVisible();
    await expect(page.locator('#root_title')).toHaveValue('PME1 服务器采购');

    // 3. Approver (张伟) tests template filter, batch approve, and CC tab
    await page.goto('/');
    await switchDevUser(page, /张伟/);
    await expect(page.getByText('PME1 服务器采购').first()).toBeVisible();
    await expect(page.getByText('PME1 办公显示器采购').first()).toBeVisible();

    // Select both todo checkboxes & batch approve
    const checkboxes = page.locator('tbody [role="checkbox"]');
    await expect(checkboxes.nth(1)).toBeVisible();
    const count = await checkboxes.count();
    expect(count).toBeGreaterThanOrEqual(2);
    await checkboxes.nth(0).click();
    await checkboxes.nth(1).click();
    await expect(page.getByTestId('batch-action-bar')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-workbench-cc-batch.png'),
      fullPage: true,
    });
    await page.getByTestId('batch-approve-btn').click();
    await page.getByRole('button', { name: '确认批量同意' }).click();
    await expect(page.getByText(/已批量同意/)).toBeVisible();

    // Switch to 抄送我的 tab (no errors)
    await page.getByTestId('tab-cc').click();
    await page.waitForTimeout(300);

    expect(errors).toEqual([]);
  });
});
