import { expect, test } from '@playwright/test';

test.describe('Component-level micro-interactions', () => {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`workbench action feedback respects ${reducedMotion} and remains immediately operable`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await page.goto('/');
      const action = page.getByRole('link', { name: '发起审批', exact: true }).filter({
        has: page.locator('[data-oa-icon-motion="add"]'),
      });
      await expect(action).toBeVisible();
      const icon = action.locator('[data-oa-icon-motion="add"]');
      await action.hover();
      const hoverSupported = await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches);
      const expectedScale = reducedMotion === 'no-preference' && hoverSupported ? '1.08' : 'none';
      await expect.poll(() => icon.evaluate(el => getComputedStyle(el).scale)).toBe(expectedScale);
      await action.focus();
      await expect(action).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/new(?:[?#].*)?$/);
    });
  }
});
