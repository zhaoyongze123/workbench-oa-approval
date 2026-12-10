import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { UserService } from '../src/workbench/user.service.js';

describe('PME-2: Workflow Studio Depth & Return-to-Stage', () => {
  it('supports fallback_user, return_to_previous, return_to_stage, and rejects return when reject_end', async () => {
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
    const stage1User = users.upsertLocalUser({
      id: 'u_s1',
      workbenchUserId: 'wb_s1',
      displayName: '初审人',
      role: 'member',
    });
    const stage2User = users.upsertLocalUser({
      id: 'u_s2',
      workbenchUserId: 'wb_s2',
      displayName: '复审人',
      role: 'member',
    });
    const fallbackUser = users.upsertLocalUser({
      id: 'u_fallback',
      workbenchUserId: 'wb_fallback',
      displayName: '兜底审批人',
      role: 'member',
    });
    const requester = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: 'wb_req',
      displayName: '发起人',
      role: 'member',
    });

    const tpl = templates.saveDraft(admin.role, {
      code: 'pme2_return_flow',
      name: '退回测试流程',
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
              title: '初审',
              assigneeType: 'users',
              assigneeIds: [stage1User.id],
              mode: 'any',
              returnPolicy: 'reject_end',
            },
          },
          {
            id: 'stage_2',
            kind: 'approval',
            data: {
              title: '复审',
              assigneeType: 'users',
              assigneeIds: [stage2User.id],
              mode: 'any',
              returnPolicy: 'return_to_previous',
            },
          },
          {
            id: 'stage_3',
            kind: 'approval',
            data: {
              title: '终审兜底',
              assigneeType: 'manager',
              emptyApproverPolicy: 'fallback_user',
              fallbackUserId: fallbackUser.id,
              mode: 'any',
              returnPolicy: 'return_to_stage',
              returnTargetStageId: 'stage_1',
            },
          },
          { id: 'end_1', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

    const created = await approvals.createInstance(requester.id, {
      templateId: tpl.id,
      formData: { title: '退回与兜底测试' },
    });
    const s1Task = created.tasks.find((t) => t.status === 'pending')!;
    expect(s1Task.assigneeId).toBe(stage1User.id);

    // Stage 1 has returnPolicy: 'reject_end' -> cannot return
    await expect(
      approvals.returnTask(stage1User.id, {
        instanceId: created.instance.id,
        taskId: s1Task.id,
        comment: '不允许退回',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Stage 1 approves -> moves to Stage 2
    const afterS1 = await approvals.decideTask(stage1User.id, {
      instanceId: created.instance.id,
      taskId: s1Task.id,
      decision: 'approved',
    });
    const s2Task = afterS1.tasks.find((t) => t.status === 'pending')!;
    expect(s2Task.stageId).toBe('stage_2');
    expect(
      approvals.getInstance(stage2User.id, created.instance.id).returnPolicy,
    ).toBe('return_to_previous');

    // Stage 2 returns to previous (Stage 1)
    const afterReturn1 = await approvals.returnTask(stage2User.id, {
      instanceId: created.instance.id,
      taskId: s2Task.id,
      comment: '请补充附件后重审',
    });
    expect(afterReturn1.instance.status).toBe('pending');
    expect(afterReturn1.instance.currentStageId).toBe('stage_1');
    expect(
      afterReturn1.tasks.find((t) => t.id === s2Task.id)?.status,
    ).toBe('returned');

    // Stage 1 re-approves -> moves back to Stage 2 -> Stage 2 approves -> moves to Stage 3 (fallbackUser!)
    const s1RetryTask = afterReturn1.tasks.find((t) => t.status === 'pending')!;
    const afterS1Retry = await approvals.decideTask(stage1User.id, {
      instanceId: created.instance.id,
      taskId: s1RetryTask.id,
      decision: 'approved',
    });
    const s2RetryTask = afterS1Retry.tasks.find((t) => t.status === 'pending')!;
    const afterS2 = await approvals.decideTask(stage2User.id, {
      instanceId: created.instance.id,
      taskId: s2RetryTask.id,
      decision: 'approved',
    });
    const s3Task = afterS2.tasks.find((t) => t.status === 'pending')!;
    expect(s3Task.stageId).toBe('stage_3');
    // requester has no manager -> fallbackUser resolved!
    expect(s3Task.assigneeId).toBe(fallbackUser.id);

    // Stage 3 returns directly to stage_1 (return_to_stage)
    const afterReturn2 = await approvals.returnTask(fallbackUser.id, {
      instanceId: created.instance.id,
      taskId: s3Task.id,
      comment: '退回初审重新核对',
    });
    expect(afterReturn2.instance.currentStageId).toBe('stage_1');
  });
});
