import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

test('本地会话失效异常恢复：401清缓存并引导重新进入', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '审批工作台' })).toBeVisible();

  // Dev auth first loads real local data; the later invalid assertion forces the real SDK path to 401.
  await page.setExtraHTTPHeaders({ 'x-workbench-user-assertion': 'invalid' });
  await page.getByRole('link', { name: '站内信' }).click();

  await expect(
    page.getByRole('heading', { name: 'Workbench 会话已失效' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: '审批工作台' })).toHaveCount(0);
  await expect(page.getByText('暂无站内信通知')).toHaveCount(0);
  await expect(
    page.getByText('请从 Workbench 应用入口重新打开审批应用。'),
  ).toBeVisible();
  fs.mkdirSync('test-results/screenshots/workbench-integration', {recursive:true});
  await page.screenshot({path:path.join('test-results/screenshots/workbench-integration','session-expired.png')});
});

// 仅验证浏览器错误态；503由故障注入产生，不代表真实Workbench可用性验收。
test('登录验证服务异常时显示可恢复错误态', async ({ page }) => {
  await page.route('**/api/me', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: '暂时无法验证 Workbench 身份' }) }));
  await page.goto('/');
  await expect(page.getByText('暂时无法验证 Workbench 账号', {exact:true})).toBeVisible();
  await expect(page.getByRole('button', {name:'重新加载页面'})).toBeVisible();
  await expect(page.getByRole('heading', {name:'审批工作台'})).toHaveCount(0);
  fs.mkdirSync('test-results/screenshots/workbench-integration', {recursive:true});
  await page.screenshot({path:path.join('test-results/screenshots/workbench-integration','service-unavailable.png')});
});
