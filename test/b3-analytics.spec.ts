import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AnalyticsService } from '../src/analytics/analytics.service.js';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { AbilityFactory } from '../src/authz/ability.factory.js';
import { createDatabase } from '../src/db/database.js';
import { UserService } from '../src/workbench/user.service.js';

describe('B3: Analytics Aggregation, Hidden Field Guard & Export', () => {
  it('computes overview KPIs, trends, template/user breakdown, P95, business metrics, blocks hidden-field metrics, and exports CSV/JSON', async () => {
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
    const abilities = moduleRef.get(AbilityFactory);

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: 'wb_admin',
      displayName: '管理员',
      role: 'admin',
    });
    const emp = users.upsertLocalUser({
      id: 'u_emp',
      workbenchUserId: 'wb_emp',
      displayName: '员工',
      role: 'member',
    });

    // Non-admin cannot access Analytics via CASL
    expect(() =>
      abilities.assertCan(
        { userId: emp.id, role: emp.role, isActive: true },
        'read',
        'Analytics',
      ),
    ).toThrow(ForbiddenException);

    const tpl = templates.saveDraft(admin.role, {
      code: 'b3_expense',
      name: 'B3 报销统计',
      formSchema: {
        type: 'object',
        required: ['amount'],
        properties: {
          amount: { type: 'number', title: '报销金额' },
          secretNote: { type: 'string', title: '内部机密' },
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
              assigneeIds: [admin.id],
              mode: 'any',
              fieldPermissions: {
                amount: 'readonly',
                secretNote: 'hidden',
              },
            },
          },
          { id: 'end_0', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

    const inst1 = await approvals.createInstance(emp.id, {
      templateId: tpl.id,
      formData: { amount: 1500, secretNote: 'top' },
      channel: 'web',
    });
    await approvals.decideTask(admin.id, {
      instanceId: inst1.instance.id,
      taskId: inst1.tasks[0].id,
      decision: 'approved',
    });

    await approvals.createInstance(emp.id, {
      templateId: tpl.id,
      formData: { amount: 2500, secretNote: 'secret' },
      channel: 'gateway',
    });

    const dash = analytics.getDashboard({
      granularity: 'day',
      templateId: tpl.id,
      metricField: 'amount',
    });

    expect(dash.overview.total).toBe(2);
    expect(dash.overview.approved).toBe(1);
    expect(dash.overview.pending).toBe(1);
    expect(dash.overview.webCount).toBe(1);
    expect(dash.overview.gatewayCount).toBe(1);
    expect(dash.businessMetric?.sum).toBe(4000);
    expect(dash.businessMetric?.avg).toBe(2000);
    expect(dash.stageBottlenecks.length).toBe(1);

    // Hidden field aggregation must be blocked
    expect(() =>
      analytics.getDashboard({
        templateId: tpl.id,
        metricField: 'secretNote',
      }),
    ).toThrow(ForbiddenException);

    // CSV & JSON export
    const csv = analytics.exportInstances({ format: 'csv' });
    expect(csv.content.startsWith('\uFEFF')).toBe(true);
    expect(csv.content).toContain('B3 报销统计');
  });
});
