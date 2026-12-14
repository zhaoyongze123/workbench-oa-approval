import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_TRACK2_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots', 'track2');

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

test.describe('Track-2: Form & Workflow Studio Maturity E2E', () => {
  test('supports control palette search, workflow unconfigured warning badge, and unified pre-publish validation dialog', async ({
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

    // 1. Create a draft template with an unconfigured approval node (no assignees)
    const tplRes = await page.request.post('/api/templates', {
      headers: { 'x-dev-user-id': 'u_admin' },
      data: {
        code: `track2_studio_${Date.now()}`,
        name: '设计器校验测试模板',
        category: '测试',
        formSchema: {
          type: 'object',
          required: ['title'],
          properties: {
            title: { type: 'string', title: '申请标题' },
          },
        },
        uiSchema: {},
        flowDefinition: {
          schemaVersion: 2,
          nodes: [
            { id: 'start_1', kind: 'start', data: { title: '发起' } },
            {
              id: 'stage_unconfigured',
              kind: 'approval',
              data: {
                title: '待配置审批节点',
                assigneeType: 'users',
                assigneeIds: [],
                mode: 'any',
              },
            },
            { id: 'end_1', kind: 'end', data: { title: '结束' } },
          ],
        },
      },
    });
    expect(tplRes.ok()).toBeTruthy();
    const tpl = (await tplRes.json()) as { id: string };

    // 2. Admin opens Template Studio
    await page.goto('/');
    await switchDevUser(page, /系统管理员/);
    await page.goto(`/templates/${tpl.id}/studio`);

    // 3. Control palette search filtering
    const searchInput = page.getByLabel('搜索控件');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('金额');
    await expect(page.getByText('金额').first()).toBeVisible();
    await searchInput.fill('不存在的控件xyz');
    await expect(page.getByText('无匹配控件')).toBeVisible();
    await searchInput.fill('');
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-palette-search.png'),
      fullPage: true,
    });

    // 4. Unified validation catches unconfigured workflow node
    await page.getByRole('button', { name: '发布版本' }).click();
    await expect(page.getByText(/配置校验未通过/)).toBeVisible();
    await expect(page.getByText('待配置审批节点：尚未指定审批或办理成员。', { exact: true })).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-validation-checklist-dialog.png'),
      fullPage: true,
    });

    // 5. Click 去定位 -> switches to Workflow Studio showing 未配置 badge
    await page.getByRole('button', { name: '去定位' }).first().click();
    await expect(
      page.getByTestId('fg-node-stage_unconfigured').getByText('未配置'),
    ).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '03-workflow-node-warning.png'),
      fullPage: true,
    });

    expect(errors).toEqual([]);
  });
});
