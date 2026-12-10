import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AnalyticsService } from '../src/analytics/analytics.service.js';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { notifications } from '../src/db/schema.js';
import { UserService } from '../src/workbench/user.service.js';

describe('PME-4: Notifications Filter/Pagination & Analytics Approver Leaderboard', () => {
  it('filters/paginates notifications by category and computes approverLeaderboard + date range', async () => {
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
    const analytics = moduleRef.get(AnalyticsService);

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: 'wb_admin',
      displayName: '管理员',
      role: 'admin',
    });
    const approver = users.upsertLocalUser({
      id: 'u_app',
      workbenchUserId: 'wb_app',
      displayName: '张审批',
      role: 'member',
    });
    const requester = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: 'wb_req',
      displayName: '李发起',
      role: 'member',
    });

    const tpl = templates.saveDraft(admin.role, {
      code: 'pme4_tpl',
      name: 'PME4测试模板',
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

    const inst = await approvals.createInstance(requester.id, {
      templateId: tpl.id,
      formData: { title: '效率统计测试单' },
    });
    const task = inst.tasks.find((t) => t.status === 'pending')!;
    await approvals.decideTask(approver.id, {
      instanceId: inst.instance.id,
      taskId: task.id,
      decision: 'approved',
    });

    // Seed mixed notification types for requester
    const now = new Date().toISOString();
    dbCtx.db
      .insert(notifications)
      .values([
        {
          id: randomUUID(),
          userId: requester.id,
          instanceId: inst.instance.id,
          type: 'cc',
          title: '抄送通知',
          content: 'cc content',
          isRead: 0,
          createdAt: now,
        },
        {
          id: randomUUID(),
          userId: requester.id,
          instanceId: inst.instance.id,
          type: 'reminder',
          title: '催办通知',
          content: 'reminder content',
          isRead: 1,
          createdAt: now,
        },
      ])
      .run();

    const ccPaged = approvals.listNotificationsPaged(requester.id, {
      category: 'cc',
      limit: 10,
      offset: 0,
    });
    expect(ccPaged.total).toBe(1);
    expect(ccPaged.notifications[0]?.type).toBe('cc');

    const unreadPaged = approvals.listNotificationsPaged(requester.id, {
      unreadOnly: true,
      limit: 1,
      offset: 0,
    });
    expect(unreadPaged.notifications).toHaveLength(1);
    expect(unreadPaged.unreadCount).toBeGreaterThanOrEqual(2);

    const commentId = randomUUID();
    const hiddenId = randomUUID();
    const otherId = randomUUID();
    dbCtx.db.insert(notifications).values([
      { id: commentId, userId: requester.id, instanceId: inst.instance.id, type: 'comment', title: '评论', content: '正文', createdAt: now },
      { id: hiddenId, userId: requester.id, instanceId: inst.instance.id, type: 'cc', title: '隐藏', content: '隐藏', deliveryVisible: 0, createdAt: now },
      { id: otherId, userId: approver.id, instanceId: inst.instance.id, type: 'comment', title: '其他用户', content: '正文', createdAt: now },
    ]).run();
    expect(approvals.listNotificationsPaged(requester.id, { category: 'task' }).notifications.some((n) => n.id === commentId)).toBe(true);
    expect(() => approvals.markNotificationsRead(requester.id, [commentId, otherId])).toThrow();
    expect(() => approvals.markNotificationsRead(requester.id, [commentId, hiddenId])).toThrow();
    expect(approvals.listNotificationsPaged(requester.id, { unreadOnly: true }).notifications.some((n) => n.id === commentId)).toBe(true);
    expect(approvals.markNotificationsRead(requester.id, [commentId]).updatedCount).toBe(1);
    expect(approvals.markNotificationsRead(requester.id, [commentId]).updatedCount).toBe(0);
    approvals.markNotificationsRead(requester.id);
    expect(approvals.listNotificationsPaged(requester.id).unreadCount).toBe(0);
    expect(dbCtx.sqlite.prepare('SELECT is_read FROM notifications WHERE id = ?').get(hiddenId)).toEqual({ is_read: 0 });
    expect(dbCtx.sqlite.prepare('SELECT is_read FROM notifications WHERE id = ?').get(otherId)).toEqual({ is_read: 0 });

    const dashboard = analytics.getDashboard();
    expect(dashboard.approverLeaderboard.length).toBeGreaterThanOrEqual(1);
    const top = dashboard.approverLeaderboard.find(
      (a) => a.userId === approver.id,
    );
    expect(top?.handledCount).toBe(1);
    expect(top?.approvedCount).toBe(1);

    // Future date filter yields 0
    const futureDashboard = analytics.getDashboard({
      from: '2099-01-01T00:00:00.000Z',
    });
    expect(futureDashboard.overview.total).toBe(0);
    expect(futureDashboard.approverLeaderboard).toHaveLength(0);
  });
});
