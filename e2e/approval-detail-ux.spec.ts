import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.E2E_APPROVAL_DETAIL_SCREENSHOT_DIR ||
  path.join(process.cwd(), 'test-results', 'screenshots', 'approval-detail');

type ApiTask = { id: string; stageId: string; assigneeId: string; status: string };
type ApiInstance = {
  instance: {
    id: string;
    lockVersion: number;
    status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  };
  tasks: ApiTask[];
  returnCandidates?: Array<{
    targetStageId: string;
    reopenedStages: Array<{ stageId: string }>;
  }>;
};

async function apiJson<T>(
  page: Page,
  method: 'get' | 'post',
  url: string,
  userId: string,
  data?: unknown,
) {
  const response = await page.request[method](url, {
    headers: { 'x-dev-user-id': userId },
    data,
  });
  expect(
    response.ok(),
    `${method.toUpperCase()} ${url}: ${await response.text()}`,
  ).toBeTruthy();
  return (await response.json()) as T;
}

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

async function openInstance(
  page: Page,
  title: string,
  scope: 'todo' | 'initiated' = 'todo',
) {
  await page
    .getByRole('tab', { name: scope === 'todo' ? '待我审批' : '我发起的' })
    .click();
  await page.getByPlaceholder('搜索标题或单号…').fill(title);
  await page.getByText(title, { exact: true }).first().click();
  return page.getByRole('dialog', { name: title });
}

test.use({ actionTimeout: 10_000 });

test.describe('审批详情真实后端与浏览器验收', () => {
  test('snapshot readout, scrolling, permissions, and real detail actions across statuses and viewports', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const browserErrors: string[] = [];
    page.on('pageerror', (error) => browserErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') browserErrors.push(message.text());
    });

    const adminId = 'u_admin';
    const userResponse = await page.request.get('/api/users', {
      headers: { 'x-dev-user-id': adminId },
    });
    expect(userResponse.ok()).toBeTruthy();
    const directory = (await userResponse.json()) as {
      users: Array<{ id: string; displayName: string; role: string }>;
    };
    const userByName = (pattern: RegExp) => {
      const user = directory.users.find((candidate) =>
        pattern.test(candidate.displayName),
      );
      expect(user, `seed user matching ${pattern}`).toBeTruthy();
      return user!;
    };
    const requester = userByName(/李四/);
    const manager = userByName(/张伟/);
    const finance = userByName(/王芳/);

    const template = await apiJson<{ id: string; lockVersion: number }>(
      page,
      'post',
      '/api/templates',
      adminId,
      {
        code: `approval_detail_ux_${Date.now()}`,
        name: '审批详情专项验收',
        description: '用于验证详情版本快照、长字段、附件、子表和办理闭环。',
        category: '验收',
        formSchema: {
          type: 'object',
          required: ['subject', 'details'],
          properties: {
            subject: { type: 'string', title: '申请主题', minLength: 1 },
            details: { type: 'string', title: '申请说明', minLength: 1 },
            lineItems: {
              type: 'array',
              title: '采购明细',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string', title: '物品名称' },
                  specification: { type: 'string', title: '规格与用途说明' },
                  quantity: { type: 'number', title: '数量' },
                  unitPrice: { type: 'number', title: '含税单价' },
                },
              },
            },
            files: {
              type: 'array',
              title: '相关附件',
              items: { type: 'object' },
            },
            seatNo: { type: 'string', title: '办理结果工位号' },
          },
        },
        uiSchema: { files: { 'ui:widget': 'AttachmentWidget' } },
        flowDefinition: {
          schemaVersion: 2,
          nodes: [
            { id: 'start_detail_ux', kind: 'start', data: { title: '提交申请' } },
            {
              id: 'stage_detail_first',
              kind: 'approval',
              data: {
                title: '部门初审',
                assigneeType: 'users',
                assigneeIds: [manager.id],
                mode: 'any',
                returnPolicy: 'reject_end',
              },
            },
            {
              id: 'stage_detail_second',
              kind: 'approval',
              data: {
                title: '财务复核',
                assigneeType: 'users',
                assigneeIds: [finance.id],
                mode: 'any',
                returnPolicy: 'return_to_previous',
              },
            },
            {
              id: 'stage_detail_handling',
              kind: 'handling',
              data: {
                title: '行政办理',
                assigneeType: 'users',
                assigneeIds: [manager.id],
                mode: 'any',
                fieldPermissions: { seatNo: 'editable' },
              },
            },
            {
              id: 'stage_detail_cc',
              kind: 'cc',
              data: {
                title: '抄送申请人',
                assigneeType: 'users',
                assigneeIds: [requester.id],
              },
            },
            { id: 'end_detail_ux', kind: 'end', data: { title: '结束' } },
          ],
        },
      },
    );
    await apiJson(page, 'post', `/api/templates/${template.id}/publish`, adminId, {
      expectedLockVersion: template.lockVersion,
    });

    const uploadedFiles = [];
    for (const name of [
      '2026-east-china-r-and-d-equipment-refresh-budget-and-approval-basis-long-filename-年度预算依据.txt',
      'supplier-quotation-comparison-and-compliance-review-final-signed-version-供应商报价说明.csv',
    ]) {
      const upload = await page.request.post('/api/attachments', {
        headers: { 'x-dev-user-id': requester.id },
        multipart: {
          file: {
            name,
            mimeType: name.endsWith('.csv') ? 'text/csv' : 'text/plain',
            buffer: Buffer.from(
              name.endsWith('.csv')
                ? 'supplier,amount\n供应商甲,12800\n供应商乙,13600\n'
                : `测试附件：${name}\n预算口径：含税与到货验收。`,
            ),
          },
        },
      });
      expect(upload.ok(), `upload ${name}: ${await upload.text()}`).toBeTruthy();
      uploadedFiles.push(await upload.json());
    }

    const longDescription = Array.from(
      { length: 7 },
      (_, index) =>
        `第${index + 1}段：本次设备更新用于支持多个并行交付团队，申请需要保留完整的背景、采购边界、预算口径、供应商筛选过程和到货验收要求，以便审批人无需打开附件即可理解业务上下文。`,
    ).join('\n\n');
    const create = async (
      title: string,
      requesterId = requester.id,
      includeFiles = true,
    ) =>
      apiJson<ApiInstance>(page, 'post', '/api/approvals', requesterId, {
        templateId: template.id,
        idempotencyKey: `detail-${Date.now()}-${Math.random()}`,
        formData: {
          subject: title,
          details: longDescription,
          lineItems: [
            {
              id: 'equipment-1',
              name: '研发工作站显示器与扩展坞组合采购',
              specification: '超宽屏 34 英寸，含支架、线材、扩展坞及后续三年现场保修服务',
              quantity: 18,
              unitPrice: 4860,
            },
            {
              id: 'equipment-2',
              name: '会议室视频会议设备更新',
              specification: '含摄像头、麦克风阵列、安装调试与旧设备回收',
              quantity: 4,
              unitPrice: 12800,
            },
          ],
          files: includeFiles ? uploadedFiles : [],
        },
      });

    const pendingTitle = '详情验收：超长标题-2026华东研发中心设备采购与预算审批';
    const pending = await create(pendingTitle);
    const roundtripTitle = '详情验收：多轮退回与行政办理';
    const roundtrip = await create(roundtripTitle, requester.id, false);
    const rejectedTitle = '详情验收：驳回确认';
    const rejected = await create(rejectedTitle, requester.id, false);
    const withdrawnTitle = '详情验收：撤回确认';
    const withdrawn = await create(withdrawnTitle, requester.id, false);
    const approvedTitle = '详情验收：API已通过状态';
    const approved = await create(approvedTitle, requester.id, false);
    const adminTitle = '详情验收：管理员本人发起';
    await create(adminTitle, adminId, false);

    const pendingTask = (instance: ApiInstance, userId: string) => {
      const task = instance.tasks.find(
        (item) => item.status === 'pending' && item.assigneeId === userId,
      );
      expect(task, `pending task for ${userId}`).toBeTruthy();
      return task!;
    };
    const decide = async (
      instance: ApiInstance,
      userId: string,
      decision: 'approved' | 'rejected',
      comment = 'e2e 状态准备',
    ) =>
      apiJson<ApiInstance>(
        page,
        'post',
        `/api/approvals/${instance.instance.id}/decide`,
        userId,
        {
          taskId: pendingTask(instance, userId).id,
          decision,
          comment,
        },
      );

    let state = await decide(roundtrip, manager.id, 'approved');
    state = await apiJson<ApiInstance>(
      page,
      'get',
      `/api/approvals/${state.instance.id}`,
      finance.id,
    );
    state = await apiJson<ApiInstance>(
      page,
      'post',
      `/api/approvals/${state.instance.id}/return`,
      finance.id,
      {
        taskId: pendingTask(state, finance.id).id,
        expectedLockVersion: state.instance.lockVersion,
        expectedReopenedStageIds: state.returnCandidates![0].reopenedStages.map(
          (item) => item.stageId,
        ),
        comment: '第一轮退回，请补充采购明细。',
      },
    );
    state = await decide(state, manager.id, 'approved');
    state = await apiJson<ApiInstance>(
      page,
      'get',
      `/api/approvals/${state.instance.id}`,
      finance.id,
    );
    state = await apiJson<ApiInstance>(
      page,
      'post',
      `/api/approvals/${state.instance.id}/return`,
      finance.id,
      {
        taskId: pendingTask(state, finance.id).id,
        expectedLockVersion: state.instance.lockVersion,
        expectedReopenedStageIds: state.returnCandidates![0].reopenedStages.map(
          (item) => item.stageId,
        ),
        comment: '第二轮退回，请复核供应商材料。',
      },
    );
    state = await decide(state, manager.id, 'approved');
    expect(state.instance.status).toBe('pending');
    expect(state.tasks.filter((task) => task.status === 'returned')).toHaveLength(2);

    const approvedAfterDecision = await decide(approved, manager.id, 'approved');
    expect(approvedAfterDecision.instance.status).toBe('pending');
    const financeApproved = await decide(approvedAfterDecision, finance.id, 'approved');
    expect(
      financeApproved.tasks.some(
        (task) => task.status === 'pending' && task.stageId === 'stage_detail_handling',
      ),
    ).toBeTruthy();
    const handledStatus = await apiJson<ApiInstance>(
      page,
      'post',
      `/api/approvals/${financeApproved.instance.id}/decide`,
      manager.id,
      {
        taskId: pendingTask(financeApproved, manager.id).id,
        decision: 'approved',
        comment: 'API 状态夹具完成办理',
      },
    );
    expect(handledStatus.instance.status).toBe('approved');

    const approverRead = await page.request.get(`/api/approvals/${pending.instance.id}`, {
      headers: { 'x-dev-user-id': manager.id },
    });
    expect(approverRead.ok()).toBeTruthy();
    const adminDenied = await page.request.get(`/api/approvals/${pending.instance.id}`, {
      headers: { 'x-dev-user-id': adminId },
    });
    expect(adminDenied.status()).toBe(403);
    const requesterDetail = await apiJson<{
      definition: {
        formSchema: { properties: Record<string, { title?: string }> };
        stageNames: Record<string, string>;
      };
      upcomingStages?: Array<{ id: string; kind: string }>;
    }>(page, 'get', `/api/approvals/${pending.instance.id}`, requester.id);
    expect(requesterDetail.definition.formSchema.properties.subject.title).toBe(
      '申请主题',
    );
    expect(requesterDetail.definition.stageNames.stage_detail_first).toBe('部门初审');
    expect(
      requesterDetail.upcomingStages?.some(
        (stage) => stage.id === 'cc_stage_detail_cc' && stage.kind === 'cc',
      ),
    ).toBeTruthy();

    await page.goto('/');
    await switchDevUser(page, /李四/);
    const detail = await openInstance(page, pendingTitle, 'initiated');
    await expect(detail.getByRole('heading', { name: '申请信息' })).toBeVisible();
    await expect(detail.getByRole('heading', { name: '相关附件' })).toBeVisible();
    await expect(detail.getByRole('heading', { name: '审批进度' })).toBeVisible();
    await expect(detail.getByRole('heading', { name: '评论与沟通' })).toBeVisible();
    await expect(detail.locator('#approval-progress')).toBeVisible();
    await expect(detail.getByTestId('upcoming-stage-cc_stage_detail_cc')).toBeVisible();
    await expect(detail.getByTestId('detail-field-details')).toContainText('第7段');
    await expect(detail.getByTestId('detail-field-lineItems')).toContainText(
      '研发工作站显示器与扩展坞组合采购',
    );
    await expect(detail.getByTestId('detail-attachments')).toContainText(
      '2026-east-china-r-and-d-equipment-refresh-budget-and-approval-basis-long-filename-年度预算依据.txt',
    );
    await expect(detail.getByTestId('detail-attachments')).toContainText(
      'supplier-quotation-comparison-and-compliance-review-final-signed-version-供应商报价说明.csv',
    );

    const textFileName =
      '2026-east-china-r-and-d-equipment-refresh-budget-and-approval-basis-long-filename-年度预算依据.txt';
    await detail
      .getByRole('button', { name: `预览 ${textFileName}`, exact: true })
      .click();
    const preview = page.getByRole('dialog', { name: textFileName, exact: true });
    await expect(
      preview.getByText('预算口径：含税与到货验收。', { exact: false }),
    ).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'attachment-preview.png') });
    await preview.getByRole('button', { name: '关闭', exact: true }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      detail.getByRole('link', { name: `下载 ${textFileName}`, exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(textFileName);
    expect(await download.failure()).toBeNull();
    expect(
      await detail
        .getByTestId('detail-field-details')
        .evaluate(
          (node) =>
            node.getBoundingClientRect().width /
            node.parentElement!.getBoundingClientRect().width,
        ),
    ).toBeGreaterThan(0.95);

    for (const viewport of [
      { width: 1440, height: 900, label: '1440x900' },
      { width: 1280, height: 720, label: '1280x720' },
      { width: 390, height: 844, label: '390x844' },
      { width: 1920, height: 1080, label: '1920x1080' },
    ]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await expect(detail).toBeVisible();
      const body = detail.getByTestId('detail-scroll-body');
      const footer = detail.getByTestId('detail-actions');
      await expect(body).toBeVisible();
      await expect(footer).toBeVisible();
      const bodyBox = await body.boundingBox();
      const footerBox = await footer.boundingBox();
      expect(bodyBox).toBeTruthy();
      expect(footerBox).toBeTruthy();
      expect(footerBox!.y).toBeGreaterThan(bodyBox!.y);
      expect(bodyBox!.y + bodyBox!.height).toBeLessThanOrEqual(footerBox!.y + 1);
      expect(
        await detail.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      ).toBeTruthy();
      expect(
        await body.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      ).toBeTruthy();
      expect(footerBox!.y + footerBox!.height).toBeLessThanOrEqual(viewport.height + 1);
      await body.evaluate((node) => node.scrollTo({ top: 0, behavior: 'instant' }));
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `pending-${viewport.label}-top.png`),
      });
      await detail.getByTestId('detail-attachments').scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `pending-${viewport.label}-attachments.png`),
      });
      await detail.getByRole('heading', { name: '评论与沟通' }).scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `pending-${viewport.label}-comments.png`),
      });
      await body.evaluate((node) =>
        node.scrollTo({ top: node.scrollHeight, behavior: 'instant' }),
      );
      await expect(footer).toBeVisible();
    }

    await page.setViewportSize({ width: 390, height: 844 });
    const items = detail.getByTestId('detail-field-lineItems');
    const hasHorizontalOverflow = await items.evaluate((node) => {
      const candidates = [node, ...Array.from(node.querySelectorAll('*'))];
      return candidates.some((element) => {
        const overflowX = getComputedStyle(element).overflowX;
        return (
          (overflowX === 'auto' || overflowX === 'scroll') &&
          element.scrollWidth > element.clientWidth + 2
        );
      });
    });
    expect(
      hasHorizontalOverflow,
      'subtable should own its horizontal scroll area',
    ).toBeTruthy();
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 900 });

    // The member can reopen their request, add a comment, and later verify each stored status.
    const requesterContext = await page.context().newPage();
    await requesterContext.goto('/');
    await switchDevUser(requesterContext, /李四/);
    const pendingDetail = await openInstance(requesterContext, pendingTitle, 'initiated');
    const commentInput = pendingDetail.getByPlaceholder('发表评论…');
    await expect(commentInput).toBeVisible();
    await commentInput.fill('我已在详情中补充业务背景，请按预算附件复核。');
    await pendingDetail.getByRole('button', { name: '发送' }).click();
    await expect(
      pendingDetail.getByText('我已在详情中补充业务背景，请按预算附件复核。'),
    ).toBeVisible();
    await requesterContext.keyboard.press('Escape');
    await requesterContext.close();

    await page.goto('/');
    await switchDevUser(page, /系统管理员/);
    const adminDetail = await openInstance(page, adminTitle, 'initiated');
    await expect(adminDetail.getByRole('heading', { name: '申请信息' })).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'admin-owned-detail.png') });
    await adminDetail.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(adminDetail).not.toBeVisible();

    await switchDevUser(page, /张伟/);
    const managerDetail = await openInstance(page, pendingTitle);
    await expect(managerDetail.getByTestId('approve-btn')).toBeVisible();
    await managerDetail.getByTestId('approve-btn').click();
    await expect(managerDetail.getByTestId('approve-btn')).not.toBeVisible();
    // A focused tooltip can consume Escape before the parent drawer.
    await managerDetail.getByRole('button', { name: '关闭' }).first().click();
    await expect(managerDetail).not.toBeVisible();

    // Process the repeated-return request once more through the confirmation UI, then finish handling.
    await switchDevUser(page, /王芳/);
    const returnDetail = await openInstance(page, roundtripTitle);
    await returnDetail
      .getByPlaceholder('填写审批意见（驳回时必填）')
      .fill('第三轮退回，补充采购结果说明。');
    await returnDetail.getByTestId('return-btn').click();
    const returnConfirm = page.getByRole('dialog', { name: '确认退回审批' });
    await expect(returnConfirm).toBeVisible();
    await returnConfirm.getByRole('button', { name: '确认退回' }).click();
    await expect(returnConfirm).not.toBeVisible();
    await expect(returnDetail.getByTestId('return-btn')).not.toBeVisible();
    await returnDetail.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(returnDetail).not.toBeVisible();

    await switchDevUser(page, /张伟/);
    const reapprove = await openInstance(page, roundtripTitle);
    await reapprove.getByTestId('approve-btn').click();
    await expect(reapprove.getByTestId('approve-btn')).not.toBeVisible();
    await reapprove.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(reapprove).not.toBeVisible();
    await switchDevUser(page, /王芳/);
    const finalReview = await openInstance(page, roundtripTitle);
    await finalReview.getByTestId('approve-btn').click();
    await expect(finalReview.getByTestId('approve-btn')).not.toBeVisible();
    await finalReview.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(finalReview).not.toBeVisible();
    await switchDevUser(page, /张伟/);
    const handling = await openInstance(page, roundtripTitle);
    await expect(handling.getByText('行政办理', { exact: true }).first()).toBeVisible();
    const seatNo = handling.getByTestId('editable-field-seatNo');
    await expect(seatNo).toBeVisible();
    await seatNo.fill('E2E-A-208');
    await handling.getByRole('button', { name: '完成办理' }).click();
    await expect(handling.getByText('E2E-A-208')).toBeVisible();
    await expect(handling.getByText('已通过', { exact: true })).toBeVisible();
    await handling.locator('#approval-progress').scrollIntoViewIfNeeded();
    await expect(handling.locator('#approval-progress')).toContainText('第三轮退回');
    await expect(handling.locator('#approval-progress')).toContainText('已发送抄送');
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'completed-multiple-rounds-and-cc.png'),
    });
    await handling.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(handling).not.toBeVisible();

    await switchDevUser(page, /张伟/);
    const rejectDetail = await openInstance(page, rejectedTitle);
    await rejectDetail
      .getByPlaceholder('填写审批意见（驳回时必填）')
      .fill('预算超出部门授权额度');
    await rejectDetail.getByTestId('reject-btn').click();
    const rejectConfirm = page.getByRole('dialog', { name: '确认驳回审批' });
    await expect(rejectConfirm).toBeVisible();
    await rejectConfirm.getByRole('button', { name: '确认驳回' }).click();
    await expect(rejectConfirm).not.toBeVisible();
    await expect(rejectDetail.getByText('已驳回', { exact: true })).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'rejected-detail.png') });
    await rejectDetail.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(rejectDetail).not.toBeVisible();

    await switchDevUser(page, /李四/);
    const withdrawDetail = await openInstance(page, withdrawnTitle, 'initiated');
    await withdrawDetail.getByRole('button', { name: '撤回申请' }).click();
    const withdrawConfirm = page.getByRole('dialog', { name: '确认撤回申请' });
    await expect(withdrawConfirm).toBeVisible();
    await withdrawConfirm.getByRole('button', { name: '确认撤回' }).click();
    await expect(withdrawConfirm).not.toBeVisible();
    await expect(withdrawDetail.getByText('已撤回', { exact: true })).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'withdrawn-detail.png') });
    expect(browserErrors).toEqual([]);
  });
});
