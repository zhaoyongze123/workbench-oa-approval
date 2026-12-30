import { Test } from '@nestjs/testing';
import { WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import { describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { workbenchEventOutbox } from '../src/db/schema.js';
import { buildOaOpenApiContract } from '../src/workbench/contract.js';
import { UserService } from '../src/workbench/user.service.js';
import { WorkbenchEventPublisherService } from '../src/workbench/workbench-event-publisher.service.js';

describe('OA Workbench Event Center Publisher', () => {
  it('registers x-workbench-events in OpenAPI, enqueues outbox atomically, and flushes with idempotent retry', async () => {
    const dbCtx = createDatabase(':memory:');
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          workbench: {
            url: 'https://dev.workbench.aos.work',
            audience: 'oa-approval-api',
            credentials: {
              clientId: 'oa-client-id',
              clientSecret: 'oa-client-secret',
            },
          },
          applicationId: '391157324536107008',
          dbContext: dbCtx,
        }),
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    try {
      const registry = app.get(WorkbenchRegistry);
      const contract = buildOaOpenApiContract(registry) as Record<string, unknown>;
      const events = contract['x-workbench-events'] as Array<{
        key: string;
        version: number;
        payloadSchema: {
          type: string;
          required: string[];
          additionalProperties: boolean;
          properties: Record<string, { type: string }>;
        };
      }>;
      expect(events.map((e) => `${e.key}@${e.version}`)).toEqual([
        'approval.created@1',
        'approval.approved@1',
        'approval.rejected@1',
        'approval.withdrawn@1',
      ]);
      for (const ev of events) {
        expect(ev.payloadSchema.type).toBe('object');
        expect(ev.payloadSchema.required).toEqual(['approvalId']);
        expect(ev.payloadSchema.additionalProperties).toBe(false);
        expect(Object.keys(ev.payloadSchema.properties)).toEqual([
          'approvalId',
          'templateId',
          'templateCode',
          'category',
        ]);
      }

      const userSvc = app.get(UserService);
      const tplSvc = app.get(TemplateService);
      const approvalSvc = app.get(ApprovalService);
      const publisher = app.get(WorkbenchEventPublisherService);

      const req = userSvc.ensureByWorkbenchId('1001', '申请人');
      const mgr = userSvc.ensureByWorkbenchId('1002', '审批主管');
      const tpl = tplSvc.saveDraft('admin', {
        code: 'tpl_it_pay',
        name: 'IT 付款审批',
        category: 'IT',
        formSchema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            secretNote: { type: 'string' },
          },
          required: ['title'],
        },
        uiSchema: {},
        flowDefinition: {
          stages: [
            {
              id: 'stage_mgr',
              name: '主管审批',
              mode: 'all',
              approverType: 'user',
              assigneeIds: [mgr.id],
            },
          ],
        },
      });
      await tplSvc.publishTemplate('admin', tpl.id, tpl.lockVersion);

      const created = await approvalSvc.createInstance(req.id, {
        templateId: tpl.id,
        formData: { title: '服务器续费', secretNote: '绝密备注不能外泄' },
        channel: 'gateway',
      });
      const decided = await approvalSvc.decideTask(mgr.id, {
        instanceId: created.instance.id,
        taskId: created.tasks[0].id,
        decision: 'approved',
        comment: '同意',
        channel: 'gateway',
      });
      expect(decided.instance.status).toBe('approved');

      const created2 = await approvalSvc.createInstance(req.id, {
        templateId: tpl.id,
        formData: { title: '撤回测试' },
        channel: 'web',
      });
      approvalSvc.withdrawInstance(req.id, created2.instance.id, 'web');

      const outboxRows = dbCtx.db.select().from(workbenchEventOutbox).all();
      expect(outboxRows.map((r) => r.eventKey)).toEqual([
        'approval.created',
        'approval.approved',
        'approval.created',
        'approval.withdrawn',
      ]);
      for (const row of outboxRows) {
        expect(row.payloadJson).not.toContain('绝密备注');
        expect(row.payloadJson).not.toContain('服务器续费');
        const parsed = JSON.parse(row.payloadJson) as Record<string, string>;
        expect(parsed.templateCode).toBe('tpl_it_pay');
        expect(parsed.category).toBe('IT');
        expect(parsed.approvalId).toBeTruthy();
      }

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 500 }), { status: 503 }),
        )
        .mockImplementation(
          async () =>
            new Response(
              JSON.stringify({
                code: 0,
                data: {
                  eventId: 'evt-9001',
                  acceptedAt: '2026-12-30T09:00:00.000Z',
                },
              }),
              { status: 200 },
            ),
        );

      const firstPassCount = await publisher.flushPending(
        fetchMock as unknown as typeof fetch,
      );
      expect(firstPassCount).toBe(3);

      const afterFirst = dbCtx.db.select().from(workbenchEventOutbox).all();
      const failedRow = afterFirst.find((r) => r.status === 'failed');
      expect(failedRow).toBeDefined();
      expect(failedRow?.attempts).toBe(1);

      // Move nextRetryAt into the past and verify exact payload/key reuse on retry
      dbCtx.db
        .update(workbenchEventOutbox)
        .set({ nextRetryAt: new Date(Date.now() - 1000).toISOString() })
        .run();

      const secondPassCount = await publisher.flushPending(
        fetchMock as unknown as typeof fetch,
      );
      expect(secondPassCount).toBe(1);

      const firstCallBody = JSON.parse(
        String((fetchMock.mock.calls[0]?.[1] as RequestInit).body),
      ) as { input: Record<string, unknown> };
      const retryCallBody = JSON.parse(
        String((fetchMock.mock.calls[4]?.[1] as RequestInit).body),
      ) as { input: Record<string, unknown> };
      expect(retryCallBody.input.idempotencyKey).toBe(
        firstCallBody.input.idempotencyKey,
      );
      expect(retryCallBody.input.occurredAt).toBe(firstCallBody.input.occurredAt);
      expect(retryCallBody.input.data).toEqual(firstCallBody.input.data);

      const afterRetry = dbCtx.db.select().from(workbenchEventOutbox).all();
      expect(afterRetry.every((r) => r.status === 'published')).toBe(true);
    } finally {
      await app.close();
    }
  });
});
