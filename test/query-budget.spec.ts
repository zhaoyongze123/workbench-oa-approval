import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { UserService } from '../src/workbench/user.service.js';

describe('SQLite Query Budget & Index Plan Guardrails', () => {
  it('keeps listInstances within query budget (no N+1) and uses SQLite indexes', async () => {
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
      id: 'u_qb_admin',
      workbenchUserId: 'qb-admin',
      displayName: 'QB Admin',
      role: 'admin',
    });
    const requester = users.upsertLocalUser({
      id: 'u_qb_req',
      workbenchUserId: 'qb-req',
      displayName: 'QB Requester',
    });
    const approver = users.upsertLocalUser({
      id: 'u_qb_app',
      workbenchUserId: 'qb-app',
      displayName: 'QB Approver',
    });

    const draft = templates.saveDraft(admin.role, {
      code: 'qb_test',
      name: '预算测试模板',
      description: '',
      formSchema: {
        type: 'object',
        required: ['title'],
        properties: { title: { type: 'string' } },
      },
      flowDefinition: {
        stages: [
          {
            id: 'stage_1',
            name: '一级审批',
            mode: 'any',
            assigneeType: 'users',
            assigneeIds: [approver.id],
          },
        ],
      },
    });
    await templates.publishTemplate(admin.role, draft.id);

    for (let i = 0; i < 30; i++) {
      await approvals.createInstance(requester.id, {
        templateId: draft.id,
        formData: { title: `申请单-${i}` },
        idempotencyKey: `qb-key-${i}`,
      });
    }

    let queryCount = 0;
    const origPrepare = dbCtx.sqlite.prepare.bind(dbCtx.sqlite);
    dbCtx.sqlite.prepare = ((sqlText: string) => {
      queryCount += 1;
      return origPrepare(sqlText);
    }) as typeof dbCtx.sqlite.prepare;

    try {
      queryCount = 0;
      const mine = approvals.listInstances(requester.id, {
        scope: 'mine',
        limit: 20,
        offset: 0,
      });
      expect(mine.items.length).toBe(20);
      expect(queryCount).toBeLessThanOrEqual(6);

      queryCount = 0;
      const todo = approvals.listInstances(approver.id, {
        scope: 'todo',
        limit: 20,
        offset: 0,
      });
      expect(todo.items.length).toBe(20);
      expect(queryCount).toBeLessThanOrEqual(6);
    } finally {
      dbCtx.sqlite.prepare = origPrepare;
    }

    const minePlan = origPrepare(
      `EXPLAIN QUERY PLAN SELECT id FROM approval_instances WHERE requester_id = ? AND status = ? ORDER BY created_at DESC LIMIT 20`,
    ).all(requester.id, 'pending') as Array<{ detail: string }>;
    expect(
      minePlan.some((row) =>
        row.detail.includes('USING INDEX idx_instances_requester_status_created'),
      ),
    ).toBe(true);

    const todoPlan = origPrepare(
      `EXPLAIN QUERY PLAN SELECT instance_id FROM approval_tasks WHERE assignee_id = ? AND status = ?`,
    ).all(approver.id, 'pending') as Array<{ detail: string }>;
    expect(
      todoPlan.some((row) => row.detail.includes('USING INDEX idx_tasks_assignee_status')),
    ).toBe(true);

    await moduleRef.close();
  });
});
