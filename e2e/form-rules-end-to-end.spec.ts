import { expect, test, type Page } from '@playwright/test';

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

test.describe('Form Rules End-to-End (No-Code Builder -> Preview -> Backend Validation)', () => {
  test('configures typed linkage rule, verifies preview/undo/redo, publishes, and submits with hidden required field', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await switchDevUser(page, /系统管理员/);
    await page.getByRole('link', { name: '模板管理' }).click();

    await page.getByRole('button', { name: '新建模板' }).click();
    await page.getByPlaceholder('例如：出差申请').fill('动态联动专项测试');
    await page.getByRole('button', { name: '创建并进入设计器' }).click();
    await expect(page.getByText('控件库')).toBeVisible();

    // 1. Add 单选框 (单选项) and 多行文本 (详细说明)
    await page.getByRole('button', { name: '单选框', exact: true }).click();
    await page.getByRole('button', { name: '多行文本', exact: true }).click();

    const cards = page.locator('[data-testid^="canvas-field-"]');
    await expect(cards).toHaveCount(3);

    // Mark 详细说明 (index 2) as required, then open quick linkage config
    await cards.nth(2).click();
    await page.locator('#field-required').click();
    await page.getByRole('button', { name: '配置联动' }).click();

    const builder = page.getByTestId('condition-rule-builder');
    await expect(builder).toBeVisible();

    // Select source field = 单选项 (combobox index 1: 0=combinator, 1=field, 2=op, 3=value)
    await builder.getByRole('combobox').nth(1).click();
    await page.getByRole('option', { name: '单选项' }).click();

    // Select typed dropdown value = 选项一
    await builder.getByRole('combobox').nth(3).click();
    await page.getByRole('option', { name: '选项一' }).click();

    await page.getByRole('button', { name: '保存规则' }).click();

    // 2. Verify toolbar count, canvas badge, FieldInspector summary, and Undo/Redo
    await expect(
      page.getByRole('button', { name: '联动规则 (1)' }),
    ).toBeVisible();
    await expect(cards.nth(2).getByText('联动')).toBeVisible();

    await page.getByRole('button', { name: '撤销' }).click();
    await expect(
      page.getByRole('button', { name: '联动规则', exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: '重做' }).click();
    await expect(
      page.getByRole('button', { name: '联动规则 (1)' }),
    ).toBeVisible();

    // 3. Real preview: 详细说明 hidden initially, visible when 单选项 = 选项一, hidden when 选项二
    await page.getByRole('button', { name: '真实预览' }).click();
    const preview = page.getByTestId('form-preview-container');
    await expect(preview.getByLabel(/详细说明/)).toHaveCount(0);

    await preview.getByRole('button', { name: /请选择单选项|选项一|选项二/ }).click();
    await page.getByRole('option', { name: '选项一' }).click();
    await expect(preview.getByLabel(/详细说明/)).toBeVisible();

    await preview.getByRole('button', { name: /请选择单选项|选项一|选项二/ }).click();
    await page.getByRole('option', { name: '选项二' }).click();
    await expect(preview.getByLabel(/详细说明/)).toHaveCount(0);

    // 4. Save draft & publish template
    await page.getByRole('button', { name: '保存草稿' }).click();
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: '草稿已保存' })).toBeVisible();
    await page.getByRole('button', { name: '发布版本' }).click();
    await page.getByRole('button', { name: '确认发布' }).click();
    await expect(page.getByText(/已发布新版本/)).toBeVisible();

    // 5. Submit on NewApprovalPage with 单选项 = 选项二 (static-required 详细说明 is hidden!)
    await page.getByRole('link', { name: '发起审批' }).click();
    await page.locator('[data-testid^="tpl-card-"]', { hasText: '动态联动专项测试' }).click();

    await page.getByLabel(/申请事由/).fill('规则联动权威提交测试');
    await page.locator('form').getByRole('button', { name: /请选择单选项|选项一|选项二/ }).click();
    await page.getByRole('option', { name: '选项二' }).click();

    await page.getByRole('button', { name: '提交审批' }).click();
    await expect(page.getByText('审批申请已提交')).toBeVisible();
  });
});
