import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { UserService } from '../src/workbench/user.service.js';

interface ExecutedQuery {
  sql: string;
  params: unknown[];
}

describe('SQLite Query Budget & Index Plan Guardrails', () => {
  it('executes bounded SQL queries (no N+1, no unbounded ID loading) and uses indexes', async () => {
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
    await templates.publishTemplate(admin.role, draft.id, draft.lockVersion);

    for (let i = 0; i < 30; i++) {
      await approvals.createInstance(requester.id, {
        templateId: draft.id,
        formData: { title: `申请单-${i}` },
        idempotencyKey: `qb-key-${i}`,
      });
    }

    const executed: ExecutedQuery[] = [];
    const origPrepare = dbCtx.sqlite.prepare.bind(dbCtx.sqlite);
    dbCtx.sqlite.prepare = ((sqlText: string) => {
      const stmt = origPrepare(sqlText);
      const origAll = stmt.all.bind(stmt);
      const origGet = stmt.get.bind(stmt);
      const origRun = stmt.run.bind(stmt);

      stmt.all = (...args: unknown[]) => {
        executed.push({ sql: sqlText, params: args });
        return origAll(...args);
      };
      stmt.get = (...args: unknown[]) => {
        executed.push({ sql: sqlText, params: args });
        return origGet(...args);
      };
      stmt.run = (...args: unknown[]) => {
        executed.push({ sql: sqlText, params: args });
        return origRun(...args);
      };
      return stmt;
    }) as typeof dbCtx.sqlite.prepare;

    let initiatedQueries: ExecutedQuery[];
    let todoQueries: ExecutedQuery[];
    try {
      executed.length = 0;
      const initiated = approvals.listInstances(requester.id, {
        scope: 'initiated',
        limit: 20,
        offset: 0,
      });
      initiatedQueries = [...executed];
      expect(initiated.items.length).toBe(20);
      expect(initiated.total).toBe(30);
      // Only count(*) + paginated select; zero approval_tasks pre-load
      expect(initiatedQueries.length).toBeLessThanOrEqual(2);
      expect(initiatedQueries.some((q) => q.sql.includes('approval_tasks'))).toBe(
        false,
      );

      executed.length = 0;
      const todo = approvals.listInstances(approver.id, {
        scope: 'todo',
        limit: 20,
        offset: 0,
      });
      todoQueries = [...executed];
      expect(todo.items.length).toBe(20);
      expect(todo.total).toBe(30);
      expect(todoQueries.length).toBeLessThanOrEqual(2);

      executed.length = 0;
      const summary = approvals.searchInstances(approver.id, { scope: 'todo', templateId: draft.id, limit: 10 });
      expect(summary.total).toBe(30);
      expect(summary.items).toHaveLength(10);
      expect(summary.nextOffset).toBe(10);
      expect(summary.items[0]).not.toHaveProperty('formData');
      expect(executed.length).toBeLessThanOrEqual(2);
      expect(executed.every((q) => !q.sql.includes('form_data_json') && !q.sql.includes('bpmn_state_json'))).toBe(true);
      const next = approvals.searchInstances(approver.id, { scope: 'todo', limit: 10, offset: 10 });
      expect(next.items.every((item) => !summary.items.some((first) => first.id === item.id))).toBe(true);

      executed.length = 0;
      const tasks = approvals.searchMyTodoTasks(approver.id, { limit: 5 });
      expect(tasks.total).toBe(30);
      expect(tasks.items).toHaveLength(5);
      expect(tasks.nextOffset).toBe(5);
      expect(executed.length).toBeLessThanOrEqual(2);
    } finally {
      dbCtx.sqlite.prepare = origPrepare;
    }

    // Verify EXPLAIN QUERY PLAN on the exact captured production SQL
    const initiatedSelect = initiatedQueries.find((q) =>
      q.sql.toLowerCase().includes('order by'),
    )!;
    const initiatedPlan = origPrepare(`EXPLAIN QUERY PLAN ${initiatedSelect.sql}`).all(
      ...initiatedSelect.params,
    ) as Array<{ detail: string }>;
    expect(
      initiatedPlan.some((r) => r.detail.includes('USING INDEX')),
    ).toBe(true);

    const todoSelect = todoQueries.find((q) =>
      q.sql.toLowerCase().includes('order by'),
    )!;
    const todoPlan = origPrepare(`EXPLAIN QUERY PLAN ${todoSelect.sql}`).all(
      ...todoSelect.params,
    ) as Array<{ detail: string }>;
    expect(
      todoPlan.some((r) => r.detail.includes('idx_tasks_assignee_status')),
    ).toBe(true);
    expect(
      todoPlan.some((r) => /\bSCAN\b/.test(r.detail)),
    ).toBe(false);

    await moduleRef.close();
  });
});
