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
  test('optimistic favorite rolls back after a rejected write', async ({ page }) => {
    await page.goto('/new');
    const favorite = page.getByTestId('favorite-template-contract_review');
    await expect(favorite).toBeEnabled();
    const before = await favorite.getAttribute('aria-pressed');
    let releaseFailure = () => {};
    const pending = new Promise<void>((resolve) => { releaseFailure = resolve; });
    await page.route('**/api/me/preferences', async (route) => {
      if (route.request().method() !== 'PATCH') { await route.continue(); return; }
      await pending;
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: '模拟收藏失败' }) });
    });
    try {
      await favorite.click();
      await expect(favorite).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true');
      await expect(favorite).toBeDisabled();
    } finally {
      releaseFailure();
    }
    await expect(favorite).toHaveAttribute('aria-pressed', before ?? 'false');
    await expect(favorite).toBeEnabled();
    await expect(page.getByText(/更新模板收藏失败/)).toBeVisible();
  });
});

 test('history and reload preserve unsaved preference edits until confirmed', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: '个人中心' }).click();
  const input = page.getByLabel('常用审批意见');
  await input.fill('未保存历史导航验收');
  await page.evaluate(() => history.back());
  const confirm = page.getByRole('dialog', { name: '离开当前页面？' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: '取消' }).click();
  await expect(input).toHaveValue('未保存历史导航验收');
  const prompt = page.waitForEvent('dialog');
  // Request a browser-side reload, not Playwright's CDP Page.reload which can force a reload after dismissal.
  await page.evaluate(() => { window.setTimeout(() => window.location.reload(), 50); });
  const dialog = await prompt;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await expect(confirm).not.toBeVisible();
  await expect(input).toHaveValue('未保存历史导航验收');
  await page.evaluate(() => history.back());
  await confirm.getByRole('button', { name: '放弃修改并离开' }).click();
  await expect(page.getByRole('heading', { name: '审批工作台' })).toBeVisible();
});

test('collapsed navigation tooltip opens on focus and closes on Escape', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '切换侧边栏' }).click();
  const nav = page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '发起审批' });
  await nav.focus();
  await expect(page.getByRole('tooltip')).toHaveText('发起审批');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(nav).toBeFocused();
});

 test('identity switch is cancelled without losing the editor', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: /李四/ }).click();
  await page.getByRole('link', { name: '个人中心' }).click();
  const input = page.getByLabel('常用审批意见');
  await input.fill('身份切换前尚未保存的意见');
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: /张伟/ }).click();
  const confirm = page.getByRole('dialog', { name: '离开当前页面？' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: '取消' }).click();
  await expect(input).toHaveValue('身份切换前尚未保存的意见');
  await expect(page.getByTestId('dev-user-switch')).toContainText('李四');
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: /张伟/ }).click();
  await confirm.getByRole('button', { name: '放弃修改并离开' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByTestId('dev-user-switch')).toContainText('张伟');
  await page.getByRole('link', { name: '个人中心' }).click();
  await expect(input).not.toHaveValue('身份切换前尚未保存的意见');
});

test('Escape dismisses the focused tooltip before its parent dialog', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '快速跳转' }).click();
  const dialog = page.getByRole('dialog', { name: '快速跳转' });
  const close = dialog.getByRole('button', { name: '关闭', exact: true });
  await close.focus();
  await expect(page.getByRole('tooltip')).toHaveText('关闭');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
});

// Tooltip 的 asChild 组合不能使选中背景脱离导航项定位，尤其是折叠与快速路由切换后。
test('collapsed sidebar keeps active background inside the link across routes, themes and reduced motion', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: /系统管理员/ }).click();
  const toggle = page.getByRole('button', { name: '切换侧边栏' });
  const nav = page.getByRole('navigation', { name: '主导航' });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      await page.emulateMedia({ reducedMotion });
      await page.getByRole('button', { name: '切换主题' }).click();
      if (await toggle.getAttribute('aria-expanded') === 'true') await toggle.click();
      for (const name of ['审批工作台', '站内信', '模板管理']) {
        const link = nav.getByRole('link', { name, exact: true });
        await link.click();
        await expect(link).toHaveAttribute('aria-current', 'page');
        await expect(link).toHaveCSS('position', 'relative');
        const pill = link.locator(':scope > span[aria-hidden="true"]');
        await expect.poll(async () => {
          const bounds = await link.boundingBox();
          const active = await pill.boundingBox();
          if (!bounds || !active) return false;
          return Math.abs(bounds.x - active.x) < 1 && Math.abs(bounds.y - active.y) < 1 && Math.abs(bounds.width - active.width) < 1 && Math.abs(bounds.height - active.height) < 1;
        }).toBe(true);
        // Radix 点击后会抑制当前触发器的 Tooltip，离开后重新悬停才是下一次提示交互。
        await page.getByRole('heading', { level: 1 }).hover();
        await link.hover();
        await expect(page.getByRole('tooltip', { name, exact: true })).toBeVisible();
      }
      for (let i = 0; i < 4; i++) await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(nav.getByRole('link', { name: '模板管理', exact: true })).toHaveCSS('position', 'relative');
      await expect(page.getByRole('heading', { name: '审批模板管理' })).toBeVisible();
    }
  }
});
