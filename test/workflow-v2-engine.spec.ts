import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { approvalTasks, notifications } from '../src/db/schema.js';
import { seedDefaultTemplates } from '../src/seed/seed-templates.js';
import { UserService } from '../src/workbench/user.service.js';

describe('Workflow v2 Engine, Approver Strategies & Field Permissions', () => {
  it('executes parallel Fork/Join, cross-restart recovery, CAS conflict, and CC dedupe', async () => {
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
      workbenchUserId: '100',
      displayName: 'Admin',
      role: 'admin',
    });
    const req = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: '101',
      displayName: '申请人',
    });
    const fin = users.upsertLocalUser({
      id: 'u_fin',
      workbenchUserId: '102',
      displayName: '财务',
    });
    const vp = users.upsertLocalUser({
      id: 'u_vp',
      workbenchUserId: '103',
      displayName: 'VP',
    });
    const hr = users.upsertLocalUser({
      id: 'u_hr',
      workbenchUserId: '104',
      displayName: 'HR',
    });
    const closer = users.upsertLocalUser({
      id: 'u_close',
      workbenchUserId: '105',
      displayName: '归档人',
    });

    const tpl = templates.saveDraft(admin.role, {
      code: 'v2_parallel_test',
      name: '并行加抄送测试',
      category: '财务管理',
      formSchema: {
        type: 'object',
        required: ['title', 'amount'],
        properties: {
          title: { type: 'string' },
          amount: { type: 'number' },
          taxAmount: { type: 'number' },
          approvedAmount: { type: 'number' },
          secretNote: { type: 'string' },
        },
        'x-oa': {
          formulas: [{ targetKey: 'taxAmount', feel: 'form.amount * 0.1' }],
        },
      },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'n_start', kind: 'start', data: { title: '发起' } },
          {
            id: 'n_parallel',
            kind: 'parallel_split',
            data: { title: '并行审批' },
            branches: [
              {
                id: 'b_fin',
                kind: 'parallel_branch',
                data: { title: '财务路径' },
                branches: [
                  {
                    id: 'stage_fin',
                    kind: 'handling',
                    data: {
                      title: '财务核定',
                      assigneeType: 'users',
                      assigneeIds: [fin.id],
                      mode: 'any',
                      fieldPermissions: {
                        title: 'readonly',
                        amount: 'readonly',
                        approvedAmount: 'editable',
                        secretNote: 'hidden',
                      },
                    },
                  },
                ],
              },
              {
                id: 'b_vp',
                kind: 'parallel_branch',
                data: { title: 'VP路径' },
                branches: [
                  {
                    id: 'stage_vp',
                    kind: 'approval',
                    data: {
                      title: 'VP审批',
                      assigneeType: 'users',
                      assigneeIds: [vp.id],
                      mode: 'any',
                    },
                  },
                ],
              },
            ],
          },
          {
            id: 'cc_hr',
            kind: 'cc',
            data: {
              title: '抄送HR',
              assigneeType: 'users',
              assigneeIds: [hr.id],
            },
          },
          {
            id: 'stage_close',
            kind: 'approval',
            data: {
              title: '归档确认',
              assigneeType: 'users',
              assigneeIds: [closer.id],
              mode: 'any',
              returnPolicy: 'return_to_stage',
              returnTargetStageId: 'stage_fin',
            },
          },
          { id: 'n_end', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

    const created = await approvals.createInstance(req.id, {
      templateId: tpl.id,
      formData: {
        title: '采购付款',
        amount: 6000,
        taxAmount: 1,
        approvedAmount: 6000,
        secretNote: '仅管理员可见',
      },
    });

    expect(created.instance.status).toBe('pending');
    expect(created.instance.formData.taxAmount).toBe(600);
    expect(created.tasks.filter((t) => t.status === 'pending')).toHaveLength(2);

    const finView = approvals.getInstance(fin.id, created.instance.id);
    expect(finView.instance.formData.secretNote).toBeUndefined();

    const finTask = created.tasks.find((t) => t.assigneeId === fin.id)!;
    const vpTask = created.tasks.find((t) => t.assigneeId === vp.id)!;

    await expect(
      approvals.decideTask(fin.id, {
        instanceId: created.instance.id,
        taskId: finTask.id,
        decision: 'approved',
        formDataPatch: { title: '篡改标题' },
      }),
    ).rejects.toThrow(ForbiddenException);

    const afterFin = await approvals.decideTask(fin.id, {
      instanceId: created.instance.id,
      taskId: finTask.id,
      decision: 'approved',
      formDataPatch: { approvedAmount: 5800 },
    });
    expect(afterFin.instance.status).toBe('pending');
    expect(afterFin.instance.formData.approvedAmount).toBe(5800);
    const originalTaskActivationIds = dbCtx.db
      .select({ id: approvalTasks.id, activationId: approvalTasks.activationId })
      .from(approvalTasks)
      .where(eq(approvalTasks.instanceId, created.instance.id))
      .all();
    expect(
      originalTaskActivationIds.find((task) => task.id === finTask.id)?.activationId,
    ).toBe(
      originalTaskActivationIds.find((task) => task.id === vpTask.id)?.activationId,
    );

    const module2 = await Test.createTestingModule({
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
    const approvals2 = module2.get(ApprovalService);

    const afterVp = await approvals2.decideTask(vp.id, {
      instanceId: created.instance.id,
      taskId: vpTask.id,
      decision: 'approved',
    });
    expect(afterVp.instance.status).toBe('pending');
    const closeTask = afterVp.tasks.find(
      (task) => task.status === 'pending' && task.assigneeId === closer.id,
    )!;
    const closeDetail = approvals2.getInstance(closer.id, created.instance.id);
    const finCandidate = closeDetail.returnCandidates?.find(
      (candidate) => candidate.targetStageId === 'stage_fin',
    );
    if (!finCandidate) throw new Error('Expected actual return candidate for stage_fin');

    await expect(
      approvals2.returnTask(closer.id, {
        instanceId: created.instance.id,
        taskId: closeTask.id,
        targetStageId: 'stage_fin',
        expectedLockVersion: closeDetail.instance.lockVersion - 1,
        expectedReopenedStageIds: finCandidate.reopenedStages.map((stage) => stage.stageId),
        comment: '过期的确认',
      }),
    ).rejects.toThrow(ConflictException);
    await expect(
      approvals2.returnTask(closer.id, {
        instanceId: created.instance.id,
        taskId: closeTask.id,
        targetStageId: 'stage_fin',
        expectedLockVersion: closeDetail.instance.lockVersion,
        expectedReopenedStageIds: ['stage_fin'],
        comment: '过期的影响范围',
      }),
    ).rejects.toThrow(ConflictException);

    const returned = await approvals2.returnTask(closer.id, {
      instanceId: created.instance.id,
      taskId: closeTask.id,
      targetStageId: 'stage_fin',
      expectedLockVersion: closeDetail.instance.lockVersion,
      expectedReopenedStageIds: finCandidate.reopenedStages.map((stage) => stage.stageId),
      comment: '并行节点需重新核对',
    });
    expect(returned.returnImpact?.reopenedStageIds).toContain('stage_fin');
    expect(returned.returnImpact?.reopenedStageIds).toContain('stage_vp');
    expect(
      returned.tasks.filter((task) => task.status === 'pending').map((task) => task.stageId).sort(),
    ).toEqual(['stage_fin', 'stage_vp']);

    const retryFin = returned.tasks.find(
      (task) => task.status === 'pending' && task.stageId === 'stage_fin',
    )!;
    const retryVp = returned.tasks.find(
      (task) => task.status === 'pending' && task.stageId === 'stage_vp',
    )!;
    const afterRetryFin = await approvals2.decideTask(fin.id, {
      instanceId: created.instance.id,
      taskId: retryFin.id,
      decision: 'approved',
      formDataPatch: { approvedAmount: 5700 },
    });
    const afterRetryVp = await approvals2.decideTask(vp.id, {
      instanceId: created.instance.id,
      taskId: retryVp.id,
      decision: 'approved',
    });
    const retryClose = afterRetryVp.tasks.find(
      (task) => task.status === 'pending' && task.assigneeId === closer.id,
    )!;
    const completed = await approvals2.decideTask(closer.id, {
      instanceId: created.instance.id,
      taskId: retryClose.id,
      decision: 'approved',
    });
    expect(completed.instance.status).toBe('approved');
    expect(afterRetryFin.instance.formData.approvedAmount).toBe(5700);

    const ccNotifs = dbCtx.db
      .select()
      .from(notifications)
      .where(eq(notifications.instanceId, created.instance.id))
      .all()
      .filter((n) => n.userId === hr.id && n.type === 'cc');
    expect(ccNotifs).toHaveLength(1);

    await module2.close();
    await moduleRef.close();
  });

  it('supports sequential approval, duplicate auto_pass, reject canceling siblings, and 6 seed templates', async () => {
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
      id: 'u_admin2',
      workbenchUserId: '200',
      displayName: 'Admin',
      role: 'admin',
    });
    const mgr = users.upsertLocalUser({
      id: 'u_mgr2',
      workbenchUserId: '201',
      displayName: '主管',
    });
    const req = users.upsertLocalUser({
      id: 'u_req2',
      workbenchUserId: '202',
      displayName: '发起人',
      managerId: mgr.id,
    });
    const fin = users.upsertLocalUser({
      id: 'u_fin2',
      workbenchUserId: '203',
      displayName: '财务',
    });

    await seedDefaultTemplates(templates, admin.role, mgr.id, fin.id);
    const published = templates.listPublishedTemplates();
    expect(published.length).toBe(6);

    const seqTpl = templates.saveDraft(admin.role, {
      code: 'seq_auto_test',
      name: '依次审批加去重',
      formSchema: {
        type: 'object',
        required: ['title'],
        properties: { title: { type: 'string' } },
      },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 's_start', kind: 'start', data: { title: '发起' } },
          {
            id: 'stage_seq',
            kind: 'approval',
            data: {
              title: '依次审批',
              assigneeType: 'users',
              assigneeIds: [mgr.id, fin.id],
              mode: 'sequential',
            },
          },
          {
            id: 'stage_dup',
            kind: 'approval',
            data: {
              title: '重复去重跳过',
              assigneeType: 'users',
              assigneeIds: [mgr.id],
              mode: 'any',
              duplicatePolicy: 'auto_pass',
            },
          },
          { id: 's_end', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, seqTpl.id, seqTpl.lockVersion);

    const inst = await approvals.createInstance(req.id, {
      templateId: seqTpl.id,
      formData: { title: '依次测试' },
    });
    expect(inst.tasks).toHaveLength(1);
    expect(inst.tasks[0].assigneeId).toBe(mgr.id);

    const afterMgr = await approvals.decideTask(mgr.id, {
      instanceId: inst.instance.id,
      taskId: inst.tasks[0].id,
      decision: 'approved',
    });
    const finTask = afterMgr.tasks.find((t) => t.status === 'pending')!;
    expect(finTask.assigneeId).toBe(fin.id);

    const afterFin = await approvals.decideTask(fin.id, {
      instanceId: inst.instance.id,
      taskId: finTask.id,
      decision: 'approved',
    });
    expect(afterFin.instance.status).toBe('approved');
    expect(
      afterFin.auditLogs.some((l) => l.action === 'stage_auto_passed'),
    ).toBe(true);

    const contractTpl = published.find((t) => t.code === 'contract_review')!;
    const cInst = await approvals.createInstance(req.id, {
      templateId: contractTpl.id,
      formData: { title: '保密协议', counterparty: '甲公司', contractAmount: 20000 },
    });
    expect(cInst.tasks.filter((t) => t.status === 'pending')).toHaveLength(2);
    const legalTask = cInst.tasks.find((t) => t.assigneeId === mgr.id)!;

    const afterReject = await approvals.decideTask(mgr.id, {
      instanceId: cInst.instance.id,
      taskId: legalTask.id,
      decision: 'rejected',
      comment: '条款风险过高',
    });
    expect(afterReject.instance.status).toBe('rejected');
    expect(afterReject.tasks.filter((t) => t.status === 'pending')).toHaveLength(0);
    expect(afterReject.tasks.some((t) => t.status === 'canceled')).toBe(true);

    await expect(
      approvals.decideTask(fin.id, {
        instanceId: cInst.instance.id,
        taskId: cInst.tasks.find((t) => t.assigneeId === fin.id)!.id,
        decision: 'approved',
      }),
    ).rejects.toThrow(ConflictException);

    await moduleRef.close();
  });
});
