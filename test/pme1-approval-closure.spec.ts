import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { UserService } from '../src/workbench/user.service.js';

describe('PME-1: Approval Core Experience Closure', () => {
  it('supports previewFlow, upcomingStages, scope=cc + CC access, templateId filter, remindInstance cooldown, and batchApprove', async () => {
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
    const manager = users.upsertLocalUser({
      id: 'u_mgr',
      workbenchUserId: 'wb_mgr',
      displayName: '张主管',
      role: 'member',
    });
    const finance = users.upsertLocalUser({
      id: 'u_fin',
      workbenchUserId: 'wb_fin',
      displayName: '王财务',
      role: 'member',
    });
    const ccUser = users.upsertLocalUser({
      id: 'u_cc',
      workbenchUserId: 'wb_cc',
      displayName: '抄送专员',
      role: 'member',
    });
    const requester = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: 'wb_req',
      displayName: '李发起',
      role: 'member',
      managerId: manager.id,
    });

    const expenseTpl = templates.saveDraft(admin.role, {
      code: 'pme1_expense',
      name: '费用报销',
      formSchema: {
        type: 'object',
        required: ['title', 'amount'],
        properties: {
          title: { type: 'string', title: '报销事由' },
          amount: { type: 'number', title: '金额' },
        },
      },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_1', kind: 'start', data: { title: '发起' } },
          {
            id: 'stage_mgr',
            kind: 'approval',
            data: {
              title: '直属主管审批',
              assigneeType: 'manager',
              mode: 'any',
            },
          },
          {
            id: 'split_1',
            kind: 'condition_split',
            data: { title: '金额条件' },
            branches: [
              {
                id: 'branch_high',
                kind: 'condition_branch',
                data: {
                  title: '大额',
                  conditionFeel: 'form.amount > 5000',
                },
                branches: [
                  {
                    id: 'stage_fin',
                    kind: 'approval',
                    data: {
                      title: '财务复核',
                      assigneeType: 'users',
                      assigneeIds: [finance.id],
                      mode: 'any',
                    },
                  },
                ],
              },
              {
                id: 'branch_default',
                kind: 'condition_branch',
                data: { title: '小额' },
                branches: [],
              },
            ],
          },
          {
            id: 'cc_1',
            kind: 'cc',
            data: {
              title: '抄送备案',
              assigneeType: 'users',
              assigneeIds: [ccUser.id],
            },
          },
          { id: 'end_1', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, expenseTpl.id, expenseTpl.lockVersion);

    const leaveTpl = templates.saveDraft(admin.role, {
      code: 'pme1_leave',
      name: '请假申请',
      formSchema: {
        type: 'object',
        required: ['title'],
        properties: { title: { type: 'string', title: '事由' } },
      },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_2', kind: 'start', data: { title: '发起' } },
          {
            id: 'stage_leave_mgr',
            kind: 'approval',
            data: {
              title: '主管审批',
              assigneeType: 'users',
              assigneeIds: [manager.id],
              mode: 'any',
            },
          },
          { id: 'end_2', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, leaveTpl.id, leaveTpl.lockVersion);

    const beforePreview = dbCtx.sqlite.prepare('SELECT count(*) AS count FROM approval_instances').get();
    // 1. previewFlow reflects conditional branch dynamically
    const smallPreview = await approvals.previewFlow(requester.id, {
      templateId: expenseTpl.id,
      formData: { title: '打车费', amount: 200 },
    });
    expect(smallPreview.stages.map((s) => s.id)).toEqual(['stage_mgr', 'cc_1']);

    const largePreview = await approvals.previewFlow(requester.id, {
      templateId: expenseTpl.id,
      formData: { title: '设备采购', amount: 8000 },
    });
    expect(largePreview.stages.map((s) => s.id)).toEqual([
      'stage_mgr',
      'stage_fin',
      'cc_1',
    ]);
    expect(largePreview.stages[1]?.assigneeIds).toEqual([finance.id]);

    expect(largePreview.status).toBe('complete');
    expect(dbCtx.sqlite.prepare('SELECT count(*) AS count FROM approval_instances').get()).toEqual(beforePreview);

    // 2. Create large expense -> getInstanceWithUpcoming shows stage_fin + cc_1
    const inst1 = await approvals.createInstance(requester.id, {
      templateId: expenseTpl.id,
      formData: { title: '服务器采购', amount: 8000 },
    });
    const detailWithUpcoming = await approvals.getInstanceWithUpcoming(
      requester.id,
      inst1.instance.id,
    );
    expect(detailWithUpcoming.upcomingStages.map((s) => s.id)).toEqual([
      'stage_fin',
      'cc_1',
    ]);

    // 3. remindInstance + 5-min cooldown
    const remindRes = approvals.remindInstance(requester.id, inst1.instance.id, 'gateway', 'remind-1');
    expect(approvals.remindInstance(requester.id, inst1.instance.id, 'gateway', 'remind-1')).toEqual(remindRes);
    expect(approvals.recoverOperation(requester.id, { kind: 'remind', instanceId: inst1.instance.id, idempotencyKey: 'remind-1' })).toMatchObject({ found: true, action: 'instance_reminded' });
    expect(approvals.recoverOperation(finance.id, { kind: 'remind', instanceId: inst1.instance.id, idempotencyKey: 'remind-1' })).toEqual({ found: false });
    expect(remindRes.remindedUserIds).toEqual([manager.id]);
    const mgrNotifs = approvals.listNotifications(manager.id);
    expect(mgrNotifs.some((n) => n.type === 'reminder')).toBe(true);
    expect(() =>
      approvals.remindInstance(requester.id, inst1.instance.id),
    ).toThrow(BadRequestException);

    // 4. Create second instance (leave) + test templateId filter & batchApprove
    const inst2 = await approvals.createInstance(requester.id, {
      templateId: leaveTpl.id,
      formData: { title: '年假两天' },
    });
    const filteredList = approvals.listInstances(manager.id, {
      scope: 'todo',
      templateId: leaveTpl.id,
    });
    expect(filteredList.total).toBe(1);
    expect(filteredList.items[0]?.id).toBe(inst2.instance.id);
    expect(filteredList.items[0]?.myPendingTaskId).toBeTruthy();

    const todoAll = approvals.listInstances(manager.id, { scope: 'todo' });
    expect(todoAll.total).toBe(2);
    const batchRes = await approvals.batchApprove(
      manager.id,
      todoAll.items.map((item) => ({
        instanceId: item.id,
        taskId: item.myPendingTaskId!,
      })),
      '批量同意',
    );
    expect(batchRes.succeededCount).toBe(2);
    expect(batchRes.failedCount).toBe(0);
    const originalItems = todoAll.items.map(item => ({ instanceId: item.id, taskId: item.myPendingTaskId! }));
    const replayBatch = await approvals.batchApprove(manager.id, originalItems, '批量同意');
    expect(replayBatch.succeededCount).toBe(2);
    expect((await approvals.batchApprove(manager.id, originalItems, '不同意见')).failedCount).toBe(2);
    for (const item of originalItems) {
      expect(approvals.recoverOperation(manager.id, { kind: 'task', ...item }))
        .toMatchObject({ found: true, action: 'task_approved', taskStatus: 'approved' });
      expect(approvals.recoverOperation(finance.id, { kind: 'task', ...item })).toEqual({ found: false });
    }

    // 5. Finance approves inst1 -> CC notification sent -> ccUser can list scope=cc & view detail
    const finTask = approvals
      .getInstance(finance.id, inst1.instance.id)
      .tasks.find((t) => t.status === 'pending' && t.assigneeId === finance.id)!;
    await approvals.decideTask(finance.id, {
      instanceId: inst1.instance.id,
      taskId: finTask.id,
      decision: 'approved',
      channel: 'gateway',
    });

    const ccList = approvals.listInstances(ccUser.id, { scope: 'cc' });
    expect(ccList.total).toBe(1);
    expect(ccList.items[0]?.id).toBe(inst1.instance.id);
    const ccView = approvals.getInstance(ccUser.id, inst1.instance.id);
    expect(ccView.instance.status).toBe('approved');
    expect(ccView.auditLogs.some(log => log.action === 'cc_sent' && log.channel === 'gateway' && log.actorId === finance.id)).toBe(true);
  });
});
