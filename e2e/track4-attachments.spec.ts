import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_TRACK4_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots', 'track4');

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

test.describe('Track-4: Attachment & File Management E2E', () => {
  test('supports form upload, inline CSV & image preview, detail drawer preview, and admin storage cleanup', async ({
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

    // 1. Admin creates & publishes a template with AttachmentWidget
    const tplRes = await page.request.post('/api/templates', {
      headers: { 'x-dev-user-id': 'u_admin' },
      data: {
        code: `track4_attach_${Date.now()}`,
        name: '附件预览测试单',
        category: '测试',
        formSchema: {
          type: 'object',
          required: ['title'],
          properties: {
            title: { type: 'string', title: '申请标题' },
            files: {
              type: 'array',
              title: '证明附件',
              items: { type: 'object' },
            },
          },
        },
        uiSchema: {
          files: { 'ui:widget': 'AttachmentWidget' },
        },
        flowDefinition: {
          schemaVersion: 2,
          nodes: [
            { id: 'start_1', kind: 'start', data: { title: '发起' } },
            {
              id: 'stage_1',
              kind: 'approval',
              data: {
                title: '直属审批',
                assigneeType: 'users',
                assigneeIds: ['u_admin'],
                mode: 'any',
              },
            },
            { id: 'end_1', kind: 'end', data: { title: '结束' } },
          ],
        },
      },
    });
    expect(tplRes.ok()).toBeTruthy();
    const tpl = (await tplRes.json()) as { id: string; lockVersion: number };
    const pubRes = await page.request.post(`/api/templates/${tpl.id}/publish`, {
      headers: { 'x-dev-user-id': 'u_admin' },
      data: { expectedLockVersion: tpl.lockVersion },
    });
    if (!pubRes.ok()) {
      throw new Error(`Publish failed (${pubRes.status()}): ${await pubRes.text()}`);
    }

    // 2. Requester opens /new and selects the template
    await page.goto('/new');
    await page.getByText('附件预览测试单').click();
    await expect(page.getByText(/单文件最大 \d+MB/)).toBeVisible();

    await page.getByLabel(/申请标题/).fill('Track4 附件在线预览验证');

    // Upload CSV + PNG
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles([
      {
        name: 'budget.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('项目,金额,备注\n差旅,1200,高铁\n餐饮,360,团队聚餐'),
      },
      {
        name: 'receipt.png',
        mimeType: 'image/png',
        buffer: Buffer.from(PNG_1X1_BASE64, 'base64'),
      },
    ]);

    await expect(page.getByText('budget.csv')).toBeVisible();
    await expect(page.getByText('receipt.png')).toBeVisible();

    // 3. Preview CSV inside form
    await page.getByRole('button', { name: '预览 budget.csv' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('cell', { name: '高铁' })).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-form-csv-preview.png'),
      fullPage: true,
    });

    // Next attachment -> Image preview + zoom
    await page.getByRole('button', { name: '下一个附件' }).click();
    await expect(page.getByRole('img', { name: 'receipt.png' })).toBeVisible();
    await page.getByRole('button', { name: '实际大小' }).click();
    await page.getByRole('button', { name: '放大' }).click();
    await expect(page.getByText('125%')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-form-image-preview.png'),
      fullPage: true,
    });
    await page.getByTestId('file-preview-workspace').getByRole('button', { name: '关闭', exact: true }).click();
    await expect(page.getByTestId('file-preview-workspace')).not.toBeVisible();

    // 4. Submit approval & preview from InstanceDetailSheet
    await page.getByRole('button', { name: '提交审批' }).click();
    await expect(page).toHaveURL('/');
    await page.getByRole('tab', { name: /我发起的/ }).click();
    await page.getByText('Track4 附件在线预览验证').first().click();

    await expect(page.getByRole('button', { name: '预览 budget.csv' })).toBeVisible();
    await page.getByRole('button', { name: '预览 budget.csv' }).click();
    await expect(page.getByRole('cell', { name: '团队聚餐' })).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '03-detail-sheet-preview.png'),
      fullPage: true,
    });
    await page.getByTestId('file-preview-workspace').getByRole('button', { name: '关闭', exact: true }).click();
    await expect(page.getByTestId('file-preview-workspace')).not.toBeVisible();
    await page.getByTestId('approval-detail').getByRole('button', { name: '关闭', exact: true }).click();
    await expect(page.getByTestId('approval-detail')).not.toBeVisible();

    // 5. Switch to Admin -> Settings -> 文件与存储 -> verify Attachment Manager
    await switchDevUser(page, /系统管理员/);
    await page.getByRole('link', { name: '系统设置' }).click();
    await page.getByRole('tab', { name: '附件与数据' }).click();
    await expect(page.getByText('附件存储与孤立文件管理')).toBeVisible();
    await expect(page.getByText('附件总数')).toBeVisible();
    await expect(page.getByText('budget.csv').first()).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '04-admin-attachment-manager.png'),
      fullPage: true,
    });

    expect(errors).toEqual([]);
  });
});
