import { expect, test } from '@playwright/test';

test.describe('UX craftsmanship: navigation and recovery', () => {
  test('regular member command palette filters authorized pages and restores focus on Escape', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('dev-user-switch').click();
    await page.getByRole('option', { name: /李四/ }).click();
    const workbenchSearch = page.getByPlaceholder('搜索标题或单号…');
    await expect(workbenchSearch).toBeVisible();
    await workbenchSearch.focus();
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: '快速跳转' });
    await expect(palette).toBeVisible();
    await expect(palette.getByRole('button', { name: '权限管理' })).toHaveCount(0);
    const search = palette.getByRole('textbox', { name: '搜索页面' });
    await expect(search).toBeFocused();
    await search.fill('不存在的页面');
    await expect(palette.getByRole('status')).toHaveText('没有匹配的页面');
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
    await expect(workbenchSearch).toBeFocused();
    await page.keyboard.press('Control+k');
    await search.fill('个人中心');
    await search.press('Enter');
    await expect(page).toHaveURL(/\/me$/);
    await expect(page.getByTestId('personal-center')).toBeVisible();
  });

  test('empty filtered workbench exposes one-click recovery', async ({ page }) => {
    await page.goto('/');
    const search = page.getByPlaceholder('搜索标题或单号…');
    await search.fill('no-matching-approval-ux-' + Date.now());
    await expect(page.getByText('没有符合筛选条件的审批记录')).toBeVisible();
    await page.getByRole('button', { name: '清空筛选' }).click();
    await expect(search).toHaveValue('');
    await expect(page.getByText('没有符合筛选条件的审批记录')).toHaveCount(0);
    await expect(page.getByTestId('top-loading-bar')).toHaveAttribute('data-phase', 'idle');
  });
  test('view state survives navigation but is not retained after a full reload', async ({ page }) => {
    await page.goto('/');
    const search = page.getByPlaceholder('搜索标题或单号…');
    await search.fill('ux-state-' + Date.now());
    const value = await search.inputValue();
    await page.getByText('没有符合筛选条件的审批记录').waitFor();
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '站内信' }).click();
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '审批工作台' }).click();
    await expect(search).toHaveValue(value);
    await page.reload();
    await expect(search).toHaveValue('');
  });

  test('unsaved preference edits survive cancelled navigation', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('dev-user-switch').click();
    await page.getByRole('option', { name: /李四/ }).click();
    await page.getByRole('link', { name: '个人中心' }).click();
    const input = page.getByLabel('常用审批意见');
    await input.fill('UX 未保存意见');
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '审批工作台' }).click();
    const confirm = page.getByRole('dialog', { name: '离开当前页面？' });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: '取消' }).click();
    await expect(input).toHaveValue('UX 未保存意见');
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '审批工作台' }).click();
    await confirm.getByRole('button', { name: '放弃修改并离开' }).click();
    await expect(page.getByRole('heading', { name: '审批工作台' })).toBeVisible();
  });
});
