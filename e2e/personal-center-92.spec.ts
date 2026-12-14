import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = path.join(
  process.cwd(),
  'test-results',
  'screenshots',
  'personal-center-92',
);

test('个人偏好按身份隔离、持久化并被业务页面消费', async ({ page }) => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const capture = (name: string) =>
    page.screenshot({
      path: path.join(SCREENSHOT_DIR, name),
      fullPage: true,
      animations: 'disabled',
    });
  const replacePreferences = async (options: NonNullable<Parameters<typeof page.request.put>[1]>) => {
    const response = await page.request.get('/api/me/preferences', { headers: options.headers });
    expect(response.ok()).toBeTruthy();
    const { preferencesDigest } = await response.json();
    return page.request.put('/api/me/preferences', { ...options, headers: { ...options.headers, 'If-Match': '"' + preferencesDigest + '"' } });
  };
  const preferences = {
    notifications: { task: true, result: true, cc: true, reminder: false },
    commonComments: ['个人中心意见测试'],
    defaultWorkbench: 'initiated',
    favoriteTemplateIds: [],
  };
  const reqPreferenceResponse = await page.request.get('/api/me/preferences', {
    headers: { 'x-dev-user-id': 'u_req' },
  });
  const originalReqPreferences = (await reqPreferenceResponse.json()).preferences;
  const mgrPreferenceResponse = await page.request.get('/api/me/preferences', {
    headers: { 'x-dev-user-id': 'u_mgr' },
  });
  const originalMgrPreferences = (await mgrPreferenceResponse.json()).preferences;
  const settingsResponse = await page.request.get('/api/admin/settings', {
    headers: { 'x-dev-user-id': 'u_admin' },
  });
  const originalNotificationSettings = (await settingsResponse.json()).notification;

  try {
    const saveResponse = await replacePreferences({
      headers: { 'x-dev-user-id': 'u_req' },
      data: preferences,
    });
    expect(saveResponse.ok()).toBeTruthy();
    const ownResponse = await page.request.get('/api/me/preferences', {
      headers: { 'x-dev-user-id': 'u_req' },
    });
    expect(ownResponse.headers()['cache-control']).toContain('no-store');
    expect((await ownResponse.json()).preferences).toEqual(preferences);
    const sessionResponse = await page.request.get('/api/me/session', {
      headers: { 'x-dev-user-id': 'u_req' },
    });
    expect(sessionResponse.headers()['cache-control']).toContain('no-store');
    const session = (await sessionResponse.json()) as {
      devMode: boolean;
      logoutUrl: string;
      user: { managerDisplayName: string; userGroupNames: string[] };
    };
    expect(session.user.managerDisplayName).toContain('张伟');
    expect(Array.isArray(session.user.userGroupNames)).toBe(true);
    const otherResponse = await page.request.get('/api/me/preferences', {
      headers: { 'x-dev-user-id': 'u_mgr' },
    });
    expect((await otherResponse.json()).preferences.defaultWorkbench).toBe('todo');

    const makeTemplate = async (name: string, assigneeId: string) => {
      const code = `pc_${Date.now()}_${assigneeId}`;
      const templateResponse = await page.request.post('/api/templates', {
        headers: { 'x-dev-user-id': 'u_admin' },
        data: {
          code,
          name,
          category: '测试',
          formSchema: {
            type: 'object',
            properties: { title: { type: 'string', title: '标题' } },
          },
          flowDefinition: {
            schemaVersion: 2,
            nodes: [
              { id: 'start', kind: 'start', data: { title: '发起' } },
              {
                id: 'approval',
                kind: 'approval',
                data: {
                  title: '业务审批',
                  assigneeType: 'users',
                  assigneeIds: [assigneeId],
                  mode: 'any',
                },
              },
              { id: 'end', kind: 'end', data: { title: '结束' } },
            ],
          },
        },
      });
      expect(templateResponse.ok()).toBeTruthy();
      const template = (await templateResponse.json()) as {
        id: string;
        code: string;
        lockVersion: number;
      };
      const publishResponse = await page.request.post(
        `/api/templates/${template.id}/publish`,
        {
          headers: { 'x-dev-user-id': 'u_admin' },
          data: { expectedLockVersion: template.lockVersion },
        },
      );
      expect(publishResponse.ok()).toBeTruthy();
      return template;
    };

    const favoriteTemplate = await makeTemplate('个人中心收藏验收模板', 'u_req');
    const notificationTemplate = await makeTemplate('通知偏好验收模板', 'u_mgr');
    const restrictedTemplate = await makeTemplate('仅主管可见的模板', 'u_mgr');

    await page.goto('/');
    await expect(page.getByRole('tab', { name: '我发起的' })).toHaveAttribute(
      'data-state',
      'active',
    );
    await page.getByRole('link', { name: /个人中心/ }).click();
    await expect(page.getByTestId('personal-center')).toBeVisible();
    await expect(
      page.getByTestId('personal-center').getByText('李四（员工）'),
    ).toBeVisible();
    await expect(page.getByRole('tab', { name: '业务偏好' })).toHaveAttribute(
      'data-state',
      'active',
    );
    await expect(page.getByTestId('preferences-dirty-bar')).toHaveCount(0);
    await page.getByLabel('常用审批意见').fill('个人中心意见验收');
    await expect(page.getByRole('checkbox', { name: /仅主管可见的模板/ })).toBeVisible();
    await page.getByRole('checkbox', { name: /个人中心收藏验收模板/ }).click();
    await page.getByRole('checkbox', { name: /仅主管可见的模板/ }).click();
    await page.getByRole('button', { name: '保存偏好' }).click();
    await expect(page.getByText('个人偏好已保存').first()).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() =>
        page
          .locator('aside')
          .evaluate((element) => Math.round(element.getBoundingClientRect().width)),
      )
      .toBe(64);
    // 无修改时收起浮动保存栏；已保存状态下不存在可重复提交的入口。
    await expect(page.getByTestId('preferences-dirty-bar')).toHaveCount(0);
    await expect(page.getByText('个人偏好已保存').first()).toBeHidden();
    await expect(page.getByRole('tab', { name: '业务偏好' })).toHaveAttribute(
      'data-state',
      'active',
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    expect(
      await page
        .getByTestId('personal-center')
        .evaluate((element) => element.getBoundingClientRect().width),
    ).toBeGreaterThan(250);
    await capture('04-mobile-390.png');
    await page.setViewportSize({ width: 1280, height: 480 });
    await page.goto('/');
    await page.getByRole('link', { name: /个人中心/ }).click();
    await page.getByRole('tab', { name: '平台账号' }).click();
    await expect(page.getByRole('tab', { name: '平台账号' })).toHaveAttribute(
      'data-state',
      'active',
    );
    await expect(page.getByRole('button', { name: '退出 Workbench' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '退出 Workbench' })).toBeVisible();
    await expect(
      page.getByText('当前为开发身份，没有 Workbench 平台会话可退出。'),
    ).toBeVisible();
    await capture('05-short-account-480.png');
    await page.getByRole('tab', { name: '业务偏好' }).click();
    await expect(page.getByRole('tab', { name: '业务偏好' })).toHaveAttribute(
      'data-state',
      'active',
    );
    await page.getByRole('checkbox', { name: '超时催办' }).click();
    await expect(page.getByRole('button', { name: '保存偏好' })).toBeVisible();
    await page.getByRole('button', { name: '保存偏好' }).click();
    await expect(page.getByText('个人偏好已保存').first()).toBeVisible();
    await page.getByRole('checkbox', { name: '超时催办' }).click();
    await page.getByRole('button', { name: '保存偏好' }).click();
    await expect(page.getByText('个人偏好已保存').first()).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    const restrictResponse = await page.request.patch(
      `/api/admin/templates/${restrictedTemplate.id}/launch-policy`,
      {
        headers: { 'x-dev-user-id': 'u_admin' },
        data: { mode: 'restricted', allowedUserIds: ['u_mgr'] },
      },
    );
    expect(restrictResponse.ok()).toBeTruthy();
    await page.goto('/');
    await page.getByRole('link', { name: /个人中心/ }).click();
    await expect(page.getByLabel('常用审批意见')).toHaveValue('个人中心意见验收');
    await expect(
      page.getByRole('checkbox', { name: /个人中心收藏验收模板/ }),
    ).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText('仅主管可见的模板')).toHaveCount(0);
    await expect(page.getByRole('tab', { name: '业务偏好' })).toHaveAttribute(
      'data-state',
      'active',
    );
    await capture('01-personal-center.png');
    await page.getByRole('tab', { name: '个人资料' }).click();
    await expect(page.getByRole('tab', { name: '个人资料' })).toHaveAttribute(
      'data-state',
      'active',
    );
    await capture('07-profile-permissions.png');
    await page.getByRole('tab', { name: '业务偏好' }).click();

    await page.getByRole('link', { name: /发起审批/ }).click();
    await expect(
      page.getByTestId(`favorite-template-${favoriteTemplate.code}`),
    ).toHaveAttribute('aria-label', '取消收藏 个人中心收藏验收模板');
    await expect(page.getByTestId(`tpl-card-${restrictedTemplate.code}`)).toHaveCount(0);
    await capture('02-favorite-template.png');

    await page.goto('/');
    await page.getByRole('tab', { name: '待我审批' }).click();
    await expect(page.getByRole('tab', { name: '待我审批' })).toHaveAttribute(
      'data-state',
      'active',
    );
    const commentInstanceResponse = await page.request.post('/api/approvals', {
      headers: { 'x-dev-user-id': 'u_mgr' },
      data: {
        templateId: favoriteTemplate.id,
        formData: { title: '个人中心常用意见业务验收' },
      },
    });
    expect(commentInstanceResponse.ok()).toBeTruthy();
    await page.goto('/');
    await page.getByRole('tab', { name: '待我审批' }).click();
    await expect(page.getByText('个人中心常用意见业务验收').first()).toBeVisible();
    await page.getByText('个人中心常用意见业务验收').first().click();
    await page.getByRole('button', { name: '个人中心意见验收' }).click();
    await expect(page.getByPlaceholder('填写审批意见（驳回时必填）')).toHaveValue(
      '个人中心意见验收',
    );
    await capture('03-approval-comment.png');

    const managerPreferences = {
      notifications: { task: false, result: true, cc: true, reminder: true },
      commonComments: [],
      defaultWorkbench: 'todo',
      favoriteTemplateIds: [],
    };
    await replacePreferences({
      headers: { 'x-dev-user-id': 'u_mgr' },
      data: managerPreferences,
    });
    const personalMutedInstanceResponse = await page.request.post('/api/approvals', {
      headers: { 'x-dev-user-id': 'u_req' },
      data: {
        templateId: notificationTemplate.id,
        formData: { title: '个人关闭通知业务验收' },
      },
    });
    expect(personalMutedInstanceResponse.ok()).toBeTruthy();
    const personalMutedInstance = (await personalMutedInstanceResponse.json()) as {
      instance: { id: string };
    };
    const managerNotificationsResponse = await page.request.get(
      '/api/notifications?category=task&limit=100',
      { headers: { 'x-dev-user-id': 'u_mgr' } },
    );
    const managerNotifications = (await managerNotificationsResponse.json()) as {
      notifications: Array<{ instanceId: string }>;
    };
    expect(
      managerNotifications.notifications.some(
        (item) => item.instanceId === personalMutedInstance.instance.id,
      ),
    ).toBe(false);

    await replacePreferences({
      headers: { 'x-dev-user-id': 'u_mgr' },
      data: {
        ...managerPreferences,
        notifications: { ...managerPreferences.notifications, task: true },
      },
    });
    const globalSettingResponse = await page.request.patch(
      '/api/admin/settings/notification',
      {
        headers: { 'x-dev-user-id': 'u_admin' },
        data: { inAppEnabled: false },
      },
    );
    expect(globalSettingResponse.ok()).toBeTruthy();
    const globalMutedInstanceResponse = await page.request.post('/api/approvals', {
      headers: { 'x-dev-user-id': 'u_req' },
      data: {
        templateId: notificationTemplate.id,
        formData: { title: '管理员关闭通知业务验收' },
      },
    });
    expect(globalMutedInstanceResponse.ok()).toBeTruthy();
    const globalMutedInstance = (await globalMutedInstanceResponse.json()) as {
      instance: { id: string };
    };
    const finalManagerNotificationsResponse = await page.request.get(
      '/api/notifications?category=task&limit=100',
      { headers: { 'x-dev-user-id': 'u_mgr' } },
    );
    const finalManagerNotifications =
      (await finalManagerNotificationsResponse.json()) as {
        notifications: Array<{ instanceId: string }>;
      };
    expect(
      finalManagerNotifications.notifications.some(
        (item) => item.instanceId === globalMutedInstance.instance.id,
      ),
    ).toBe(false);
    await page.request.patch('/api/admin/settings/notification', {
      headers: { 'x-dev-user-id': 'u_admin' },
      data: { inAppEnabled: true },
    });

    const ccTemplateResponse = await page.request.post('/api/templates', {
      headers: { 'x-dev-user-id': 'u_admin' },
      data: {
        code: `pc_cc_${Date.now()}`,
        name: '抄送授权验收模板',
        formSchema: {
          type: 'object',
          required: ['title'],
          properties: {
            title: { type: 'string', title: '标题' },
            files: { type: 'array', items: { type: 'object' } },
          },
        },
        flowDefinition: {
          schemaVersion: 2,
          nodes: [
            { id: 'start', kind: 'start', data: { title: '发起' } },
            {
              id: 'cc',
              kind: 'cc',
              data: { title: '抄送', assigneeType: 'users', assigneeIds: ['u_req'] },
            },
            {
              id: 'approve',
              kind: 'approval',
              data: {
                title: '主管审批',
                assigneeType: 'users',
                assigneeIds: ['u_mgr'],
                mode: 'any',
              },
            },
            { id: 'end', kind: 'end', data: { title: '结束' } },
          ],
        },
      },
    });
    expect(ccTemplateResponse.ok()).toBeTruthy();
    const ccTemplate = (await ccTemplateResponse.json()) as {
      id: string;
      lockVersion: number;
    };
    expect(
      (
        await page.request.post(`/api/templates/${ccTemplate.id}/publish`, {
          headers: { 'x-dev-user-id': 'u_admin' },
          data: { expectedLockVersion: ccTemplate.lockVersion },
        })
      ).ok(),
    ).toBeTruthy();
    const attachmentUpload = await page.request.post('/api/attachments', {
      headers: { 'x-dev-user-id': 'u_mgr' },
      multipart: {
        file: {
          name: 'cc-access.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('cc access'),
        },
      },
    });
    expect(attachmentUpload.ok()).toBeTruthy();
    const uploadedAttachment = (await attachmentUpload.json()) as {
      id: string;
      name: string;
      size: number;
    };
    const ccPreferenceResponse = await replacePreferences({
      headers: { 'x-dev-user-id': 'u_req' },
      data: {
        ...preferences,
        notifications: { ...preferences.notifications, cc: false },
      },
    });
    expect(ccPreferenceResponse.ok()).toBeTruthy();
    const unreadBeforeCc = await page.request.get(
      '/api/notifications?category=cc&limit=100',
      { headers: { 'x-dev-user-id': 'u_req' } },
    );
    const unreadBeforeCcData = (await unreadBeforeCc.json()) as { unreadCount: number };
    const ccInstanceResponse = await page.request.post('/api/approvals', {
      headers: { 'x-dev-user-id': 'u_mgr' },
      data: {
        templateId: ccTemplate.id,
        formData: {
          title: '关闭抄送提醒后的授权验收',
          files: [
            {
              id: uploadedAttachment.id,
              name: uploadedAttachment.name,
              size: uploadedAttachment.size,
            },
          ],
        },
      },
    });
    expect(ccInstanceResponse.ok()).toBeTruthy();
    const ccInstance = (await ccInstanceResponse.json()) as { instance: { id: string } };
    const ccWorkbench = await page.request.get('/api/approvals?scope=cc&limit=100', {
      headers: { 'x-dev-user-id': 'u_req' },
    });
    const ccWorkbenchData = (await ccWorkbench.json()) as {
      items: Array<{ id: string }>;
    };
    expect(ccWorkbenchData.items.some((item) => item.id === ccInstance.instance.id)).toBe(
      true,
    );
    expect(
      (
        await page.request.get(`/api/approvals/${ccInstance.instance.id}`, {
          headers: { 'x-dev-user-id': 'u_req' },
        })
      ).ok(),
    ).toBeTruthy();
    expect(
      (
        await page.request.get(`/api/attachments/${uploadedAttachment.id}`, {
          headers: { 'x-dev-user-id': 'u_req' },
        })
      ).ok(),
    ).toBeTruthy();
    expect(
      (
        await page.request.get(`/api/attachments/${uploadedAttachment.id}`, {
          headers: { 'x-dev-user-id': 'u_fin' },
        })
      ).status(),
    ).toBe(403);
    const ccInbox = await page.request.get('/api/notifications?category=cc&limit=100', {
      headers: { 'x-dev-user-id': 'u_req' },
    });
    const ccInboxData = (await ccInbox.json()) as {
      notifications: Array<{ instanceId: string }>;
      unreadCount: number;
    };
    expect(
      ccInboxData.notifications.some(
        (item) => item.instanceId === ccInstance.instance.id,
      ),
    ).toBe(false);
    expect(ccInboxData.unreadCount).toBe(unreadBeforeCcData.unreadCount);

    await replacePreferences({
      headers: { 'x-dev-user-id': 'u_req' },
      data: preferences,
    });
    const ccAfterReenable = await page.request.get(
      '/api/notifications?category=cc&limit=100',
      { headers: { 'x-dev-user-id': 'u_req' } },
    );
    const ccAfterReenableData = (await ccAfterReenable.json()) as {
      notifications: Array<{ instanceId: string }>;
    };
    expect(
      ccAfterReenableData.notifications.some(
        (item) => item.instanceId === ccInstance.instance.id,
      ),
    ).toBe(false);
    const ccAfterReenableWorkbench = await page.request.get(
      '/api/approvals?scope=cc&limit=100',
      { headers: { 'x-dev-user-id': 'u_req' } },
    );
    const ccAfterReenableDataWorkbench = (await ccAfterReenableWorkbench.json()) as {
      items: Array<{ id: string }>;
    };
    expect(
      ccAfterReenableDataWorkbench.items.filter(
        (item) => item.id === ccInstance.instance.id,
      ),
    ).toHaveLength(1);

    expect(
      (
        await page.request.patch('/api/admin/settings/notification', {
          headers: { 'x-dev-user-id': 'u_admin' },
          data: { inAppEnabled: false },
        })
      ).ok(),
    ).toBeTruthy();
    const globallyMutedCcResponse = await page.request.post('/api/approvals', {
      headers: { 'x-dev-user-id': 'u_mgr' },
      data: { templateId: ccTemplate.id, formData: { title: '全局关闭抄送投递验收' } },
    });
    expect(globallyMutedCcResponse.ok()).toBeTruthy();
    const globallyMutedCc = (await globallyMutedCcResponse.json()) as {
      instance: { id: string };
    };
    const globallyMutedCcInbox = await page.request.get(
      '/api/notifications?category=cc&limit=100',
      { headers: { 'x-dev-user-id': 'u_req' } },
    );
    const globallyMutedCcInboxData = (await globallyMutedCcInbox.json()) as {
      notifications: Array<{ instanceId: string }>;
    };
    expect(
      globallyMutedCcInboxData.notifications.some(
        (item) => item.instanceId === globallyMutedCc.instance.id,
      ),
    ).toBe(false);
    const globallyMutedCcWorkbench = await page.request.get(
      '/api/approvals?scope=cc&limit=100',
      { headers: { 'x-dev-user-id': 'u_req' } },
    );
    const globallyMutedCcWorkbenchData = (await globallyMutedCcWorkbench.json()) as {
      items: Array<{ id: string }>;
    };
    expect(
      globallyMutedCcWorkbenchData.items.some(
        (item) => item.id === globallyMutedCc.instance.id,
      ),
    ).toBe(true);
    await page.request.patch('/api/admin/settings/notification', {
      headers: { 'x-dev-user-id': 'u_admin' },
      data: { inAppEnabled: true },
    });

    await page.route('**/api/me/session', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ ...session, devMode: false, logoutUrl: '/_wb/logout' }),
      }),
    );
    await page.goto('/');
    await page.getByRole('link', { name: /个人中心/ }).click();
    await page.setViewportSize({ width: 1280, height: 480 });
    await page.getByRole('tab', { name: '平台账号' }).click();
    await expect(page.getByRole('tab', { name: '平台账号' })).toHaveAttribute(
      'data-state',
      'active',
    );
    await page.getByRole('button', { name: '退出 Workbench' }).click();
    await expect(page.getByRole('heading', { name: '退出 Workbench？' })).toBeVisible();
    await capture('06-logout-confirm.png');
    let logoutMethod = '';
    await page.route('**/_wb/logout', async (route) => {
      logoutMethod = route.request().method();
      await route.fulfill({ status: 200, contentType: 'text/html', body: 'logged out' });
    });
    // 此测试路由只校验浏览器原生 POST 表单，不证明 Workbench 平台会话已真实退出。
    await page.getByRole('button', { name: '确认退出' }).click();
    await expect.poll(() => logoutMethod).toBe('POST');
  } finally {
    const cleanupResponses = await Promise.all([
      replacePreferences({
        headers: { 'x-dev-user-id': 'u_req' },
        data: originalReqPreferences,
      }),
      replacePreferences({
        headers: { 'x-dev-user-id': 'u_mgr' },
        data: originalMgrPreferences,
      }),
      page.request.patch('/api/admin/settings/notification', {
        headers: { 'x-dev-user-id': 'u_admin' },
        data: originalNotificationSettings,
      }),
    ]);
    expect(cleanupResponses.every((response) => response.ok())).toBe(true);
  }
});
