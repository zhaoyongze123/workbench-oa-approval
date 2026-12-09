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
});
