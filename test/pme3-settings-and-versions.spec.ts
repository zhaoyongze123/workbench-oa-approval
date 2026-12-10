import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { AttachmentService } from '../src/attachment/attachment.service.js';
import { createDatabase } from '../src/db/database.js';
import { approvalTasks } from '../src/db/schema.js';
import { ReminderService } from '../src/scheduler/reminder.service.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { UserService } from '../src/workbench/user.service.js';

describe('PME-3: Template Version Restore & Settings Backend Enforcement', () => {
  it('restores historical version to draft and enforces approval, file, and notification settings', async () => {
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
    const settings = moduleRef.get(SettingsService);
    const attachments = moduleRef.get(AttachmentService);
    const reminders = moduleRef.get(ReminderService);

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: 'wb_admin',
      displayName: '管理员',
      role: 'admin',
    });
    const approver = users.upsertLocalUser({
      id: 'u_app',
      workbenchUserId: 'wb_app',
      displayName: '审批人',
      role: 'member',
    });
    const requester = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: 'wb_req',
      displayName: '发起人',
      role: 'member',
    });

    // 1. Version snapshot & restore
    const tpl = templates.saveDraft(admin.role, {
      code: 'pme3_restore',
      name: '版本恢复测试',
      formSchema: {
        type: 'object',
        properties: { title: { type: 'string', title: 'v1标题' } },
      },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_1', kind: 'start', data: { title: '发起' } },
          {
            id: 'stage_1',
            kind: 'approval',
            data: {
              title: '审批',
              assigneeType: 'users',
              assigneeIds: [approver.id],
              mode: 'any',
            },
          },
          { id: 'end_1', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

    // Save & publish v2 with extra field
    const tplV2 = templates.saveDraft(admin.role, {
      templateId: tpl.id,
      expectedLockVersion: templates.getTemplateById(tpl.id).lockVersion,
      code: 'pme3_restore',
      name: '版本恢复测试',
      formSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', title: 'v2标题' },
          extra: { type: 'string', title: 'v2新增字段' },
        },
      },
      flowDefinition: tpl.flowConfig as never,
    });
    await templates.publishTemplate(admin.role, tpl.id, tplV2.lockVersion);

    const versions = templates.listTemplateVersions(admin.role, tpl.id);
    const v1 = versions.find((v) => v.versionNo === 1)!;
    const restored = templates.restoreVersionToDraft(
      admin.role,
      tpl.id,
      v1.id,
      templates.getTemplateById(tpl.id).lockVersion,
    );
    expect(Object.keys((restored.formSchema.properties ?? {}) as object)).toEqual([
      'title',
    ]);

    // 2. Settings enforcement: requireRejectComment & allowWithdraw
    const inst = await approvals.createInstance(requester.id, {
      templateId: tpl.id,
      formData: { title: '设置校验测试' },
    });
    const task = inst.tasks.find((t) => t.status === 'pending')!;

    await expect(
      approvals.decideTask(approver.id, {
        instanceId: inst.instance.id,
        taskId: task.id,
        decision: 'rejected',
      }),
    ).rejects.toThrow(BadRequestException);

    settings.updateCategory(admin.id, 'approval', { allowWithdraw: false });
    expect(() => approvals.withdrawInstance(requester.id, inst.instance.id)).toThrow(
      ForbiddenException,
    );

    // 3. Settings enforcement: file.maxSizeMb
    settings.updateCategory(admin.id, 'file', { maxSizeMb: 1 });
    expect(() =>
      attachments.saveUploadedFile(requester.id, {
        originalname: 'big.pdf',
        mimetype: 'application/pdf',
        size: 2 * 1024 * 1024,
        buffer: Buffer.alloc(10),
      }),
    ).toThrow(BadRequestException);

    // 4. Settings enforcement: notification.reminderEnabled = false
    dbCtx.db
      .update(approvalTasks)
      .set({ dueAt: '2020-01-01T00:00:00.000Z' })
      .run();
    settings.updateCategory(admin.id, 'notification', { reminderEnabled: false });
    expect(reminders.scanAndSendOverdueReminders()).toBe(0);
  });
});
