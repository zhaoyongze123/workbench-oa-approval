import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { notifications } from '../src/db/schema.js';
import { UserService } from '../src/workbench/user.service.js';

describe('Track-3: Employee Workbench & Collaboration', () => {
  it('returns accurate workbench tab summary counts and sends comment notifications to pending approver & requester', async () => {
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

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: 'wb_admin',
      displayName: '管理员',
      role: 'admin',
    });
    const requester = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: 'wb_req',
      displayName: '申请人',
      role: 'member',
    });
    const approver = users.upsertLocalUser({
      id: 'u_app',
      workbenchUserId: 'wb_app',
      displayName: '审批人',
      role: 'member',
    });

    const tpl = templates.saveDraft(admin.role, {
      code: 'track3_collab_test',
      name: '工作台协同测试模板',
      formSchema: {
        type: 'object',
        required: ['title'],
        properties: { title: { type: 'string', title: '标题' } },
      },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_1', kind: 'start', data: { title: '发起' } },
          {
            id: 'stage_1',
            kind: 'approval',
            data: {
              title: '主管审批',
              assigneeType: 'users',
              assigneeIds: [approver.id],
              mode: 'any',
              timeoutHours: 2,
            },
          },
          { id: 'end_1', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

    const created = await approvals.createInstance(requester.id, {
      templateId: tpl.id,
      formData: { title: '工作台协同申请' },
    });

    // 1. Summary counts
    expect(approvals.getWorkbenchSummary(approver.id)).toEqual({
      todo: 1,
      done: 0,
      initiated: 0,
      cc: 0,
      unreadNotifications: 1,
    });
    expect(approvals.getWorkbenchSummary(requester.id)).toEqual({
      todo: 0,
      done: 0,
      initiated: 1,
      cc: 0,
      unreadNotifications: 0,
    });

    // 2. listInstances(todo) exposes myPendingDueAt
    const todoList = approvals.listInstances(approver.id, { scope: 'todo' });
    expect(todoList.items[0].myPendingDueAt).toBeTruthy();

    // 3. Requester adds comment -> approver receives 'comment' notification
    approvals.addComment(requester.id, created.instance.id, '请帮忙加急看一下');
    const commentNotifs = dbCtx.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, approver.id),
          eq(notifications.type, 'comment'),
        ),
      )
      .all();
    expect(commentNotifs).toHaveLength(1);
    expect(commentNotifs[0].content).toContain('请帮忙加急看一下');
    expect(approvals.getWorkbenchSummary(approver.id).unreadNotifications).toBe(2);
    approvals.markNotificationRead(approver.id, commentNotifs[0].id);
    expect(approvals.getWorkbenchSummary(approver.id).unreadNotifications).toBe(1);


    await moduleRef.close();
  });
});
