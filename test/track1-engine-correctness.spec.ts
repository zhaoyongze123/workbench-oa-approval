import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { AttachmentService } from '../src/attachment/attachment.service.js';
import { createDatabase } from '../src/db/database.js';
import { attachments, notifications } from '../src/db/schema.js';
import { UserService } from '../src/workbench/user.service.js';
import { UserPreferencesService } from '../src/users/user-preferences.service.js';

describe('Track-1: Approval Engine & Business Correctness', () => {
  it('enforces actionPermissions transfer/comment, propagates dueAt across stages/returns, links patch attachments, grants CC attachment access, and blocks batchApprove on handling', async () => {
    const dbCtx = createDatabase(':memory:');
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          workbench: {
            url: 'http://127.0.0.1:9999',
            audience: 'oa',
            allowInsecureLocalhost: true,
          },
          applicationId: '101',
          dbContext: dbCtx,
        }),
      ],
    }).compile();

    const users = moduleRef.get(UserService);
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);
    const attachmentService = moduleRef.get(AttachmentService);
    const userPreferences = moduleRef.get(UserPreferencesService);

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: 'wb_admin',
      displayName: '管理员',
      role: 'admin',
    });
    const stage1 = users.upsertLocalUser({
      id: 'u_s1',
      workbenchUserId: 'wb_s1',
      displayName: '初审人',
      role: 'member',
    });
    const handler = users.upsertLocalUser({
      id: 'u_handler',
      workbenchUserId: 'wb_handler',
      displayName: '办理人',
      role: 'member',
    });
    const ccUser = users.upsertLocalUser({
      id: 'u_cc',
      workbenchUserId: 'wb_cc',
      displayName: '抄送人',
      role: 'member',
    });
    const outsider = users.upsertLocalUser({
      id: 'u_out',
      workbenchUserId: 'wb_out',
      displayName: '无关人员',
      role: 'member',
    });
    const requester = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: 'wb_req',
      displayName: '发起人',
      role: 'member',
    });
    userPreferences.update(ccUser.id, {
      notifications: { task: true, result: true, cc: false, reminder: true },
      commonComments: [],
      defaultWorkbench: 'todo',
      favoriteTemplateIds: [],
    });

    const tpl = templates.saveDraft(admin.role, {
      code: 'track1_correctness',
      name: 'Track1正确性测试',
      formSchema: {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string', title: '标题' },
          handoverFiles: {
            type: 'array',
            title: '办理附件',
            items: { type: 'object' },
          },
        },
      },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_1', kind: 'start', data: { title: '发起' } },
          {
            id: 'stage_1',
            kind: 'approval',
            data: {
              title: '初审（禁转交/禁评论）',
              assigneeType: 'users',
              assigneeIds: [stage1.id],
              mode: 'any',
              timeoutHours: 12,
              actionPermissions: {
                approve: true,
                reject: true,
                transfer: false,
                comment: false,
              },
            },
          },
          {
            id: 'stage_handle',
            kind: 'handling',
            data: {
              title: '行政办理',
              assigneeType: 'users',
              assigneeIds: [handler.id],
              mode: 'any',
              timeoutHours: 24,
              returnPolicy: 'return_to_previous',
              fieldPermissions: {
                title: 'readonly',
                handoverFiles: 'editable',
              },
            },
          },
          {
            id: 'cc_1',
            kind: 'cc',
            data: {
              title: '抄送归档',
              assigneeType: 'users',
              assigneeIds: [ccUser.id],
            },
          },
          { id: 'end_1', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

    const created = await approvals.createInstance(requester.id, {
      templateId: tpl.id,
      formData: { title: '合同归档' },
    });
    const s1Task = created.tasks.find((t) => t.status === 'pending')!;
    expect(s1Task.dueAt).toBeTruthy();

    // 1. actionPermissions.transfer === false & comment === false enforced on backend
    expect(() =>
      approvals.transferTask(stage1.id, {
        instanceId: created.instance.id,
        taskId: s1Task.id,
        targetUserId: handler.id,
      }),
    ).toThrow(ForbiddenException);

    expect(() =>
      approvals.addComment(stage1.id, created.instance.id, '不允许评论'),
    ).toThrow(ForbiddenException);

    // 2. Stage 1 approves -> Stage 2 (handling) created with dueAt != null
    const afterS1 = await approvals.decideTask(stage1.id, {
      instanceId: created.instance.id,
      taskId: s1Task.id,
      decision: 'approved',
    });
    const handleTask = afterS1.tasks.find((t) => t.status === 'pending')!;
    expect(handleTask.stageId).toBe('stage_handle');
    expect(handleTask.taskType).toBe('handling');
    expect(handleTask.dueAt).toBeTruthy();

    // 3. batchApprove rejects handling tasks
    const batchRes = await approvals.batchApprove(handler.id, [
      { instanceId: created.instance.id, taskId: handleTask.id },
    ]);
    expect(batchRes.succeededCount).toBe(0);
    expect(batchRes.failedCount).toBe(1);
    expect(batchRes.results[0]?.error).toContain('办理节点');

    // 4. returnTask creates returned Stage 1 task with dueAt != null
    const afterReturn = await approvals.returnTask(handler.id, {
      instanceId: created.instance.id,
      taskId: handleTask.id,
      comment: '退回重审',
    });
    const s1Retry = afterReturn.tasks.find((t) => t.status === 'pending')!;
    expect(s1Retry.stageId).toBe('stage_1');
    expect(s1Retry.dueAt).toBeTruthy();

    // Re-approve Stage 1 -> back to handling
    const backToHandle = await approvals.decideTask(stage1.id, {
      instanceId: created.instance.id,
      taskId: s1Retry.id,
      decision: 'approved',
    });
    const handleRetry = backToHandle.tasks.find((t) => t.status === 'pending')!;

    // 5. Upload attachment during handling -> decideTaskV2 formDataPatch binds instanceId
    const uploaded = attachmentService.saveUploadedFile(handler.id, {
      originalname: 'handover.pdf',
      mimetype: 'application/pdf',
      size: 128,
      buffer: Buffer.from('%PDF-1.4 test'),
    });
    await approvals.decideTask(handler.id, {
      instanceId: created.instance.id,
      taskId: handleRetry.id,
      decision: 'approved',
      formDataPatch: {
        handoverFiles: [{ id: uploaded.id, name: uploaded.name, size: uploaded.size }],
      },
    });

    const attRow = dbCtx.db
      .select()
      .from(attachments)
      .where(eq(attachments.id, uploaded.id))
      .get();
    expect(attRow?.instanceId).toBe(created.instance.id);

    const ccAuthorization = dbCtx.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, ccUser.id))
      .all()
      .find((row) => row.instanceId === created.instance.id && row.type === 'cc');
    expect(ccAuthorization?.deliveryVisible).toBe(0);
    expect(approvals.listInstances(ccUser.id, { scope: 'cc' }).items.some((item) => item.id === created.instance.id)).toBe(true);
    expect(approvals.getInstance(ccUser.id, created.instance.id).instance.id).toBe(created.instance.id);
    expect(approvals.listNotificationsPaged(ccUser.id, { category: 'cc' }).notifications).toHaveLength(0);
    expect(approvals.listNotificationsPaged(ccUser.id).unreadCount).toBe(0);

    userPreferences.update(ccUser.id, {
      notifications: { task: true, result: true, cc: true, reminder: true },
      commonComments: [],
      defaultWorkbench: 'todo',
      favoriteTemplateIds: [],
    });
    expect(
      dbCtx.db.select().from(notifications).where(eq(notifications.userId, ccUser.id)).all()
        .filter((row) => row.instanceId === created.instance.id && row.type === 'cc'),
    ).toHaveLength(1);
    expect(approvals.listNotificationsPaged(ccUser.id, { category: 'cc' }).notifications).toHaveLength(0);

    // 6. CC recipient can access instance attachment; outsider cannot
    const ccAccess = attachmentService.getAuthorizedAttachment(
      ccUser.id,
      'member',
      uploaded.id,
    );
    expect(ccAccess.record.id).toBe(uploaded.id);
    expect(approvals.getInstance(ccUser.id, created.instance.id).instance.id).toBe(created.instance.id);
    expect(() =>
      attachmentService.getAuthorizedAttachment(outsider.id, 'member', uploaded.id),
    ).toThrow(ForbiddenException);
  });
});
