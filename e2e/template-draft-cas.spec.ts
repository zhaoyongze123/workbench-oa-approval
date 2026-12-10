import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

test('preserves dirty Studio state through background refresh until reload is confirmed', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const response = await page.request.post('/api/templates', {
    headers: { 'x-dev-user-id': 'u_admin' },
    data: {
      code: `draft_cas_${Date.now()}`,
      name: 'CAS 冲突验收模板',
      formSchema: {
        type: 'object',
        properties: { subject: { type: 'string', title: '申请主题' } },
      },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_1', kind: 'start', data: { title: '发起' } },
          {
            id: 'stage_1',
            kind: 'approval',
            data: {
              title: '审批',
              assigneeType: 'users',
              assigneeIds: ['u_mgr'],
              mode: 'any',
            },
          },
          { id: 'end_1', kind: 'end', data: { title: '结束' } },
        ],
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  const template = (await response.json()) as {
    id: string;
    code: string;
    lockVersion: number;
    formSchema: Record<string, unknown>;
    flowConfig: Record<string, unknown>;
  };

  await page.goto('/');
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: /系统管理员/ }).click();
  await page.goto(`/templates/${template.id}/studio`);
  await page.getByRole('tab', { name: '3. 高级设置' }).click();
  const nameInput = page.getByTestId('tpl-name-input');
  await nameInput.fill('本地未保存修改');

  const remoteUpdate = await page.request.post('/api/templates', {
    headers: { 'x-dev-user-id': 'u_admin' },
    data: {
      templateId: template.id,
      expectedLockVersion: template.lockVersion,
      code: template.code,
      name: '服务器最新草稿',
      formSchema: template.formSchema,
      flowDefinition: template.flowConfig,
    },
  });
  expect(remoteUpdate.ok()).toBeTruthy();
  await page.waitForTimeout(5_500);

  const refreshResponse = page.waitForResponse(
    (res) =>
      res.request().method() === 'GET' &&
      new URL(res.url()).pathname === '/api/admin/templates',
  );
  await page.evaluate(() => {
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await refreshResponse;
  await expect(nameInput).toHaveValue('本地未保存修改');

  await page.getByTestId('save-draft-btn').click();
  await expect(page.getByRole('alert').getByText(/当前本地修改仍保留/)).toBeVisible();
  await expect(nameInput).toHaveValue('本地未保存修改');
  const screenshotPath = path.join(
    process.cwd(),
    'test-results',
    'screenshots',
    'template-draft-cas-conflict.png',
  );
  fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
  await page.screenshot({ path: screenshotPath, fullPage: true });

  await page.getByRole('button', { name: '加载最新版本' }).click();
  await expect(page.getByText(/会丢弃当前未保存的修改/)).toBeVisible();
  await expect(nameInput).toHaveValue('本地未保存修改');
  await page.getByRole('dialog').getByRole('button', { name: '加载最新版本' }).click();
  await page.getByRole('tab', { name: '3. 高级设置' }).click();
  await expect(nameInput).toHaveValue('服务器最新草稿');

  await page.getByRole('button', { name: '发布版本' }).click();
  const publishResponse = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' &&
      new URL(res.url()).pathname === `/api/templates/${template.id}/publish`,
  );
  await page.getByRole('button', { name: '确认发布' }).click();
  const publishedResponse = await publishResponse;
  expect(publishedResponse.status()).toBe(201);
  const published = (await publishedResponse.json()) as { templateLockVersion: number };
  await expect(page.getByTestId('save-draft-btn')).toBeEnabled();

  await nameInput.fill('发布后继续保存');
  const saveResponse = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' &&
      new URL(res.url()).pathname === '/api/templates' &&
      res.request().postDataJSON()?.name === '发布后继续保存',
  );
  await page.getByTestId('save-draft-btn').click();
  const savedResponse = await saveResponse;
  expect(savedResponse.status()).toBe(201);
  const saved = (await savedResponse.json()) as { lockVersion: number };
  expect(saved.lockVersion).toBe(published.templateLockVersion + 1);
  // 短暂成功提示可重叠或已消失；以重新读取的持久化草稿判断最终结果。
  const persistedResponse = await page.request.get('/api/admin/templates', {
    headers: { 'x-dev-user-id': 'u_admin' },
  });
  expect(persistedResponse.ok()).toBeTruthy();
  const persisted = (await persistedResponse.json()) as {
    templates: Array<{ id: string; name: string; lockVersion: number }>;
  };
  expect(persisted.templates.find((item) => item.id === template.id)).toMatchObject({
    name: '发布后继续保存',
    lockVersion: saved.lockVersion,
  });
  await expect(nameInput).toHaveValue('发布后继续保存');
  expect(pageErrors).toEqual([]);
});
