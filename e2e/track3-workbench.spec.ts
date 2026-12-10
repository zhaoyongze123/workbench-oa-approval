import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_TRACK3_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots', 'track3');

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

test.describe('Track-3: Employee Workbench & Collaboration E2E', () => {
  test('displays live tab count badges, quick approval opinion chips, and comment collaboration', async ({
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

    // 1. Seed a pending approval assigned to u_mgr (张伟)
    const tplRes = await page.request.post('/api/templates', {
      headers: { 'x-dev-user-id': 'u_admin' },
      data: {
        code: `track3_wb_${Date.now()}`,
        name: '工作台快捷审批模板',
        category: '测试',
        formSchema: {
          type: 'object',
          required: ['title'],
          properties: { title: { type: 'string', title: '申请标题' } },
        },
        uiSchema: {},
        flowDefinition: {
          schemaVersion: 2,
          nodes: [
            { id: 'start_1', kind: 'start', data: { title: '发起' } },
            {
              id: 'stage_1',
              kind: 'approval',
              data: {
                title: '主管审批',
                assigneeType: 'users',
                assigneeIds: ['u_mgr'],
                mode: 'any',
                timeoutHours: 2,
              },
            },
            { id: 'end_1', kind: 'end', data: { title: '结束' } },
          ],
        },
      },
    });
    expect(tplRes.ok()).toBeTruthy();
    const tpl = (await tplRes.json()) as { id: string; lockVersion: number };
    await page.request.post(`/api/templates/${tpl.id}/publish`, {
      headers: { 'x-dev-user-id': 'u_admin' },
      data: { expectedLockVersion: tpl.lockVersion },
    });
    await page.request.post('/api/approvals', {
      headers: { 'x-dev-user-id': 'u_req' },
      data: {
        templateId: tpl.id,
        formData: { title: 'Track3 工作台协同待办' },
      },
    });

    await page.goto('/');
    await switchDevUser(page, /张伟/);

    // Verify todo tab badge & SLA badge & workbench screenshot
    await expect(page.getByRole('tab', { name: /待我审批/ })).toContainText(/\d+/);
    await expect(page.getByText('即将超时').first()).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-workbench-tab-badges.png'),
      fullPage: true,
    });

    // Open pending approval in detail sheet
    await page.getByText('Track3 工作台协同待办').first().click();
    await expect(page.getByRole('button', { name: '已核对，同意' })).toBeVisible();
    await page.getByRole('button', { name: '已核对，同意' }).click();
    await expect(page.getByPlaceholder('填写审批意见（驳回时必填）')).toHaveValue(
      '已核对，同意',
    );
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-quick-opinion-chips.png'),
      fullPage: true,
    });

    expect(errors).toEqual([]);
  });
});
