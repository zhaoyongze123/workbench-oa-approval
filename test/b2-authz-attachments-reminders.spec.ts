import fs from 'node:fs';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { AttachmentService } from '../src/attachment/attachment.service.js';
import { createDatabase } from '../src/db/database.js';
import { approvalTasks, attachments, notifications } from '../src/db/schema.js';
import { ReminderService } from '../src/scheduler/reminder.service.js';
import { UserAdminService } from '../src/users/user-admin.service.js';
import { UserService } from '../src/workbench/user.service.js';

describe('B2: Launch Policy, List/Post-Completion Masking, Attachments & Reminders', () => {
  it('enforces template launchPolicy, masks hidden fields in list & post-completion getInstance, handles attachments, and sends idempotent reminders', async () => {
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
    const userAdmin = moduleRef.get(UserAdminService);
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);
    const attachmentService = moduleRef.get(AttachmentService);
    const reminderService = moduleRef.get(ReminderService);

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: 'wb_admin',
      displayName: '管理员',
      role: 'admin',
    });
    const allowedUser = users.upsertLocalUser({
      id: 'u_allowed',
      workbenchUserId: 'wb_allowed',
      displayName: '授权员工',
      role: 'member',
    });
    const blockedUser = users.upsertLocalUser({
      id: 'u_blocked',
      workbenchUserId: 'wb_blocked',
      displayName: '未授权员工',
      role: 'member',
    });
    const approver = users.upsertLocalUser({
      id: 'u_approver',
      workbenchUserId: 'wb_approver',
      displayName: '审批人',
      role: 'member',
    });
    const outsider = users.upsertLocalUser({
      id: 'u_outsider',
      workbenchUserId: 'wb_outsider',
      displayName: '无关人员',
      role: 'member',
    });

    const grp = userAdmin.createUserGroup(admin.id, {
      name: '特定发起组',
      memberIds: [allowedUser.id],
    });

    // Create v2 template with hidden field `salarySecret` for approver stage
    const tpl = templates.saveDraft(admin.role, {
      code: 'b2_secret_tpl',
      name: '带隐藏字段与发起权限的模板',
      formSchema: {
        type: 'object',
        required: ['title', 'salarySecret'],
        properties: {
          title: { type: 'string', title: '标题' },
          salarySecret: { type: 'string', title: '薪资机密' },
          files: { type: 'array', title: '附件' },
          secretFiles: { type: 'array', title: '保密附件' },
        },
      },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_0', kind: 'start', data: { title: '发起' } },
          {
            id: 'stage_1',
            kind: 'approval',
            data: {
              title: '审批',
              assigneeType: 'users',
              assigneeIds: [approver.id],
              mode: 'any',
              timeoutHours: 1,
              fieldPermissions: {
                title: 'readonly',
                salarySecret: 'hidden',
                secretFiles: 'hidden',
              },
            },
          },
          { id: 'end_0', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);
    templates.setLaunchPolicy(admin.role, tpl.id, {
      mode: 'restricted',
      allowedGroupIds: [grp.id],
    });

    expect(() => userAdmin.deleteUserGroup(admin.id, grp.id)).toThrow(ConflictException);

    // 1. Launch policy filtering & enforcement
    expect(
      templates.listPublishedTemplates(blockedUser.id, blockedUser.role).length,
    ).toBe(0);
    expect(
      templates.listPublishedTemplates(allowedUser.id, allowedUser.role).length,
    ).toBe(1);

    await expect(
      approvals.createInstance(blockedUser.id, {
        templateId: tpl.id,
        formData: { title: '越权申请', salarySecret: '99999' },
        channel: 'web',
      }),
    ).rejects.toThrow(ForbiddenException);

    // 2. Attachment upload validation & linking
    expect(() =>
      attachmentService.saveUploadedFile(allowedUser.id, {
        originalname: 'malware.exe',
        mimetype: 'application/octet-stream',
        size: 100,
        buffer: Buffer.from('MZ'),
      }),
    ).toThrow(BadRequestException);

    const uploaded = attachmentService.saveUploadedFile(allowedUser.id, {
      originalname: 'contract.pdf',
      mimetype: 'application/pdf',
      size: 12,
      buffer: Buffer.from('%PDF-1.4-ok!'),
    });
    expect(uploaded.id).toBeTruthy();

    const privateFile = attachmentService.saveUploadedFile(allowedUser.id, {
      originalname: 'private.txt', mimetype: 'text/plain', size: 6, buffer: Buffer.from('secret'),
    });
    const foreignFile = attachmentService.saveUploadedFile(outsider.id, {
      originalname: 'foreign.txt', mimetype: 'text/plain', size: 5, buffer: Buffer.from('other'),
    });
    const before = dbCtx.sqlite.prepare('SELECT count(*) AS count FROM approval_instances').get();
    await expect(approvals.createInstance(allowedUser.id, {
      templateId: tpl.id, formData: { title: '非法绑定', salarySecret: 'secret', files: [uploaded, foreignFile] },
    })).rejects.toThrow(ForbiddenException);
    expect(dbCtx.sqlite.prepare('SELECT count(*) AS count FROM approval_instances').get()).toEqual(before);
    expect(dbCtx.sqlite.prepare('SELECT instance_id FROM attachments WHERE id = ?').get(uploaded.id)).toEqual({ instance_id: null });
    attachmentService.deleteAttachment(outsider.id, outsider.role, foreignFile.id);

    const created = await approvals.createInstance(allowedUser.id, {
      templateId: tpl.id,
      formData: {
        title: '合规申请',
        salarySecret: 'TOP_SECRET_888',
        files: [uploaded],
        secretFiles: [privateFile],
      },
      channel: 'web',
    });

    // 历史版本隐藏字段不能通过列表命中数泄露，发起人仍可检索本人数据。
    expect(approvals.listInstances(approver.id, { search: 'TOP_SECRET_888' }).total).toBe(0);
    expect(approvals.listInstances(approver.id, { search: 'salarySecret' }).total).toBe(0);
    expect(approvals.listInstances(approver.id, { search: '合规申请' }).total).toBe(1);
    expect(approvals.listInstances(allowedUser.id, { search: 'TOP_SECRET_888' }).total).toBe(1);
    expect(approvals.searchInstances(outsider.id, { templateId: tpl.id }).total).toBe(0);
    const hiddenFilter = { templateId: tpl.id, filters: [{ field: 'salarySecret', operator: 'eq' as const, value: 'TOP_SECRET_888' }] };
    expect(approvals.searchInstances(approver.id, hiddenFilter).total).toBe(0);
    expect(approvals.searchInstances(allowedUser.id, hiddenFilter).total).toBe(1);
    const fields = await approvals.readInstanceSection(approver.id, { instanceId: created.instance.id, section: 'form', limit: 20, offset: 0 });
    expect(JSON.stringify(fields)).not.toContain('TOP_SECRET_888');
    expect(JSON.stringify(fields)).not.toContain(privateFile.id);
    expect(JSON.stringify(approvals.getInstance(approver.id, created.instance.id).instance.formData)).not.toContain('TOP_SECRET_888');
    expect((await approvals.getInstanceWithUpcoming(approver.id, created.instance.id)).upcomingStatus.status).toBe('unavailable');
    const originalVersion = templates.getVersionById(created.instance.templateVersionId);
    dbCtx.sqlite.prepare('UPDATE approval_template_versions SET flow_rules_json = ? WHERE id = ?').run(JSON.stringify({ stage_1: { fieldPermissions: [] } }), originalVersion.id);
    try {
      expect(approvals.listInstances(approver.id, { search: '合规申请' }).total).toBe(0);
      expect(approvals.getInstance(approver.id, created.instance.id).instance.formData).toEqual({});
      expect((await approvals.readInstanceSection(approver.id, { instanceId: created.instance.id, section: 'form', limit: 20, offset: 0 })).items).toEqual([]);
      expect(attachmentService.searchMetadata(approver.id, { instanceId: created.instance.id, limit: 20, offset: 0 }).total).toBe(0);
    } finally {
      dbCtx.sqlite.prepare('UPDATE approval_template_versions SET flow_rules_json = ? WHERE id = ?').run(originalVersion.flowRulesJson, originalVersion.id);
    }
    const forecast = await approvals.readInstanceSection(approver.id, { instanceId: created.instance.id, section: 'upcoming', limit: 20, offset: 0 });
    expect(forecast.prediction?.status).toBe('unavailable');
    for (const section of ['summary', 'form', 'tasks', 'comments', 'audit', 'attachments', 'upcoming'] as const) {
      for (const denied of [outsider, admin]) {
        await expect(approvals.readInstanceSection(denied.id, { instanceId: created.instance.id, section, limit: 20, offset: 0 })).rejects.toThrow();
        expect(() => approvals.getInstance(denied.id, created.instance.id)).toThrow(ForbiddenException);
        expect(approvals.searchInstances(denied.id, { templateId: tpl.id }).total).toBe(0);
      }
      const visible = await approvals.readInstanceSection(approver.id, { instanceId: created.instance.id, section, limit: 20, offset: 0 });
      expect(JSON.stringify(visible)).not.toContain('TOP_SECRET_888');
      expect(JSON.stringify(visible)).not.toContain(privateFile.id);
    }
    approvals.addComment(allowedUser.id, created.instance.id, '幂等评论', 'gateway', 'retry-comment-1');
    approvals.addComment(allowedUser.id, created.instance.id, '幂等评论', 'gateway', 'retry-comment-1');
    expect(approvals.getInstance(allowedUser.id, created.instance.id).comments.filter(c => c.content === '幂等评论')).toHaveLength(1);
    expect(() => approvals.addComment(allowedUser.id, created.instance.id, '不同内容', 'gateway', 'retry-comment-1')).toThrow();
    expect(approvals.searchMyTodoTasks(outsider.id, { instanceId: created.instance.id }).total).toBe(0);

    // Attachment is now linked & authorized for approver, forbidden for outsider
    const dl = attachmentService.getAuthorizedAttachment(
      approver.id,
      approver.role,
      uploaded.id,
    );
    expect(fs.existsSync(dl.filePath)).toBe(true);
    expect(() =>
      attachmentService.getAuthorizedAttachment(
        outsider.id,
        outsider.role,
        uploaded.id,
      ),
    ).toThrow(ForbiddenException);

    await expect(approvals.createInstance(allowedUser.id, {
      templateId: tpl.id, formData: { title: '重复绑定其他审批', salarySecret: 'secret', files: [uploaded] },
    })).rejects.toThrow(ForbiddenException);
    expect(() => attachmentService.getAuthorizedAttachment(approver.id, approver.role, privateFile.id)).toThrow(ForbiddenException);
    expect(() => attachmentService.getAuthorizedAttachment(admin.id, admin.role, privateFile.id)).toThrow(ForbiddenException);
    expect(attachmentService.getAuthorizedAttachment(allowedUser.id, allowedUser.role, privateFile.id).record.id).toBe(privateFile.id);
    const page = attachmentService.searchMetadata(approver.id, { instanceId: created.instance.id, limit: 20, offset: 0 });
    expect(page.total).toBe(1);
    expect(page.items.map((item) => item.id)).toEqual([uploaded.id]);
    expect(attachmentService.searchMetadata(outsider.id, { instanceId: created.instance.id, limit: 20, offset: 0 }).total).toBe(0);
    expect(attachmentService.listAttachments(admin.id, admin.role, { scope: 'all', q: 'private.txt' }).total).toBe(0);

    // 3. List masking (Constraint #4): approver must NOT see salarySecret in listInstances
    const listForApprover = approvals.listInstances(approver.id, {
      scope: 'todo',
    });
    expect(listForApprover.items.length).toBe(1);
    expect(listForApprover.items[0].formData.salarySecret).toBeUndefined();
    expect(listForApprover.items[0].formData.title).toBe('合规申请');

    // 4. Overdue Reminder idempotency
    const taskRow = created.tasks[0];
    const pastDue = new Date(Date.now() - 60_000).toISOString();
    dbCtx.db
      .update(approvalTasks)
      .set({ dueAt: pastDue })
      .where(eq(approvalTasks.id, taskRow.id))
      .run();

    const sent1 = reminderService.scanAndSendOverdueReminders();
    const sent2 = reminderService.scanAndSendOverdueReminders();
    expect(sent1).toBe(1);
    expect(sent2).toBe(0); // Cooldown + dedupeKey prevent duplicates
    const reminderNotifs = dbCtx.db
      .select()
      .from(notifications)
      .where(eq(notifications.type, 'task_overdue_reminder'))
      .all();
    expect(reminderNotifs.length).toBe(1);

    // 5. Post-completion field masking (Constraint #4)
    await approvals.decideTask(approver.id, {
      instanceId: created.instance.id,
      taskId: taskRow.id,
      decision: 'approved',
      comment: '通过',
    });
    const postCompletion = approvals.getInstance(
      approver.id,
      created.instance.id,
    );
    expect(postCompletion.instance.status).toBe('approved');
    expect(postCompletion.instance.formData.salarySecret).toBeUndefined();

    // 6. Orphan attachment cleanup
    const orphan = attachmentService.saveUploadedFile(allowedUser.id, {
      originalname: 'orphan.txt',
      mimetype: 'text/plain',
      size: 5,
      buffer: Buffer.from('hello'),
    });
    dbCtx.db
      .update(attachments)
      .set({ createdAt: '2020-01-01T00:00:00.000Z' })
      .where(eq(attachments.id, orphan.id))
      .run();
    const cleaned = attachmentService.cleanupOrphanedAttachments(1000);
    expect(cleaned).toBe(1);
    expect(attachmentService.cleanupOrphanedAttachments(1000)).toBe(0);
    expect(fs.existsSync(attachmentService.getAuthorizedAttachment(allowedUser.id, allowedUser.role, uploaded.id).filePath)).toBe(true);
    await expect(approvals.createInstance(allowedUser.id, {
      templateId: tpl.id, formData: { title: '清理后不可关联', salarySecret: 'secret', files: [orphan] },
    })).rejects.toThrow(ForbiddenException);

    expect(() => attachmentService.deleteAttachment(admin.id, admin.role, uploaded.id)).toThrow(ForbiddenException);
    expect(() => attachmentService.deleteAttachment(admin.id, admin.role, privateFile.id)).toThrow(ForbiddenException);
    fs.unlinkSync(attachmentService.getAuthorizedAttachment(allowedUser.id, allowedUser.role, uploaded.id).filePath);
    fs.unlinkSync(attachmentService.getAuthorizedAttachment(allowedUser.id, allowedUser.role, privateFile.id).filePath);
  });
});
