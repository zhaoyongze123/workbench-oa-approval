import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_ORG_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots', 'org-alignment');

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

test.describe('Org Alignment: Departments & Direct Manager E2E', () => {
  test('admin creates a department with a head user and assigns department & direct manager in user detail drawer', async ({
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

    await page.goto('/');
    await switchDevUser(page, /系统管理员/);
    await page.getByRole('link', { name: '用户管理' }).click();
    await expect(page.getByRole('heading', { name: '用户管理' })).toBeVisible();

    // 1. Switch to 部门管理 tab and create a new department
    await page.getByRole('tab', { name: '部门管理' }).click();
    await expect(page.getByText('产品研发部')).toBeVisible();

    await page.getByRole('button', { name: '新建部门' }).click();
    await page.getByLabel('部门名称').fill('质控保障部');
    await page.getByLabel('选择部门负责人').click();
    await page.getByRole('option', { name: /张伟/ }).click();
    await page.getByRole('button', { name: '创建' }).click();
    await expect(page.getByText('部门已创建')).toBeVisible();
    await expect(page.getByText('质控保障部')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-departments-tab.png'),
      fullPage: true,
    });

    // 2. Switch to 用户列表 tab -> open 李四 detail drawer -> assign department & manager
    await page.getByRole('tab', { name: '用户列表' }).click();
    await page.locator('tbody tr', { hasText: '李四' }).click();
    await expect(page.getByText('组织与汇报关系')).toBeVisible();

    await page.getByLabel('所属部门').click();
    await page.getByRole('option', { name: '质控保障部' }).click();
    await page.getByLabel('直属主管').click();
    await page.getByRole('option', { name: /王芳/ }).click();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-user-org-drawer.png'),
      fullPage: true,
    });

    await page.getByRole('button', { name: '保存组织关系' }).click();
    await expect(page.getByText('组织与汇报关系已更新')).toBeVisible();
    await page.getByRole('button', { name: '关闭' }).click();

    const row = page.locator('tbody tr', { hasText: '李四' });
    await expect(row).toContainText('质控保障部');
    await expect(row).toContainText('王芳');
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '03-users-table-updated.png'),
      fullPage: true,
    });

    // Restore 李四's seeded org relationship so subsequent E2E tests remain isolated
    await page.request.patch('/api/admin/users/u_req/org', {
      headers: { 'x-dev-user-id': 'u_admin' },
      data: { departmentId: 'dept_rd', managerId: 'u_mgr' },
    });

    expect(errors).toEqual([]);
  });
});
