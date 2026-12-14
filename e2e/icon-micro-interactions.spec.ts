import { expect, test } from '@playwright/test';

test.describe('Component-level micro-interactions', () => {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`workbench action feedback respects ${reducedMotion} and remains immediately operable`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await page.goto('/');
      const action = page.getByRole('main').getByRole('link', { name: '发起审批', exact: true });
      await expect(action).toBeVisible();
      const icon = action.locator('svg[data-oa-icon-static="true"]');
      const paths = icon.locator('g');
      await action.hover();
      const hoverSupported = await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches);
      // 新图标只驱动内部路径；校验实际旋转/缩放及减少动效后的静止态，不能退化为只检查标签存在。
      const animated = reducedMotion === 'no-preference' && hoverSupported;
      await expect.poll(() => paths.evaluate((el, active) => {
        const matrix = new DOMMatrix(getComputedStyle(el).transform);
        return active
          ? Math.abs(matrix.a) < 0.01 && Math.abs(matrix.b - 1.08) < 0.01
          : Math.abs(matrix.a - 1) < 0.01 && Math.abs(matrix.b) < 0.01;
      }, animated)).toBe(true);
      await expect(icon).toHaveCSS('scale', 'none');
      await action.focus();
      await expect(action).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/new(?:[?#].*)?$/);
    });
  }
});
