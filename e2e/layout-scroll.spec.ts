import { expect, test } from '@playwright/test';

test.describe('Content vs Workspace Layout & Scroll Isolation', () => {
  test('Studio Workspace Layout has zero outer/double scrollbars across viewports, sidebar toggle & zoom; Content Layout scrolls normally', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('dev-user-switch').click();
    await page.getByRole('option', { name: /系统管理员/ }).click();
    await page.getByRole('link', { name: '模板管理' }).click();
    await expect(
      page.getByRole('heading', { name: '审批模板管理' }),
    ).toBeVisible();

    // Enter Studio on 合同审批
    await page
      .locator('tr', { hasText: '合同审批' })
      .getByRole('button', { name: '进入设计' })
      .click();
    await expect(page.getByText('控件库')).toBeVisible();

    const assertNoOuterScroll = async (label: string) => {
      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const main = document.querySelector('[data-layout="workspace"]');
        return {
          docScrollH: doc.scrollHeight,
          docClientH: doc.clientHeight,
          mainScrollH: main ? main.scrollHeight : -1,
          mainClientH: main ? main.clientHeight : -1,
        };
      });
      expect(
        metrics.docScrollH,
        `${label}: document scrollHeight (${metrics.docScrollH}) <= clientHeight (${metrics.docClientH})`,
      ).toBeLessThanOrEqual(metrics.docClientH + 1);
      expect(
        metrics.mainScrollH,
        `${label}: workspace main scrollHeight (${metrics.mainScrollH}) <= clientHeight (${metrics.mainClientH})`,
      ).toBeLessThanOrEqual(metrics.mainClientH + 1);
    };

    // 1. Desktop 1280x800 (Form Studio & Workflow Studio)
    await page.setViewportSize({ width: 1280, height: 800 });
    await assertNoOuterScroll('1280x800 Form Studio');
    await page.getByRole('tab', { name: '2. 流程设计' }).click();
    await expect(page.getByText('发起合同')).toBeVisible();
    await assertNoOuterScroll('1280x800 Workflow Studio');

    // 2. Collapse sidebar and check 1440x900
    await page.getByRole('button', { name: '切换侧边栏' }).click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await assertNoOuterScroll('1440x900 collapsed sidebar');

    // 3. Smaller viewport simulating 125% zoom (1024x640)
    await page.setViewportSize({ width: 1024, height: 640 });
    await page.getByRole('tab', { name: '1. 表单设计' }).click();
    await assertNoOuterScroll('1024x640 Form Studio');

    // Verify internal palette & inspector remain accessible (can scroll to bottom control "说明文字")
    await page.getByRole('button', { name: '说明文字' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: '说明文字' })).toBeVisible();

    // 4. Verify Content Layout (/new) scrolls normally when content exceeds small viewport
    await page.setViewportSize({ width: 1280, height: 500 });
    await page.getByRole('link', { name: '发起审批' }).first().click();
    await expect(page.getByRole('heading', { name: '发起审批' })).toBeVisible();
    const contentMetrics = await page.evaluate(() => {
      const main = document.querySelector('[data-layout="content"]');
      return {
        scrollH: main ? main.scrollHeight : 0,
        clientH: main ? main.clientHeight : 0,
      };
    });
    expect(contentMetrics.scrollH).toBeGreaterThan(contentMetrics.clientH);
  });
});
