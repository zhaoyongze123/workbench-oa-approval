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

    const inst2 = await approvals.createInstance(emp.id, {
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

    // 固定日期的跨期业务指标、SLA、渠道与人员口径保持一致。
    dbCtx.sqlite.prepare('UPDATE approval_instances SET created_at = ?, updated_at = ? WHERE id = ?').run(
      '2020-01-01T00:00:00.000Z', '2020-01-01T03:00:00.000Z', inst1.instance.id,
    );
    dbCtx.sqlite.prepare('UPDATE approval_instances SET created_at = ? WHERE id = ?').run(
      '2021-01-01T00:00:00.000Z', inst2.instance.id,
    );
    const recent = analytics.query({
      from: '2021-01-01T00:00:00.000Z', to: '2021-12-31T23:59:59.999Z',
      templateId: tpl.id, metricField: 'amount', groupBy: 'day', limit: 1,
    });
    expect(recent.overview.total).toBe(1);
    expect(recent.overview.webCount).toBe(0);
    expect(recent.overview.gatewayCount).toBe(1);
    expect(recent.businessMetric?.sum).toBe(2500);
    expect(recent.durationSampleCount).toBe(0);
    expect(recent.groups).toHaveLength(1);
    expect(recent.truncated).toBe(false);
    expect(analytics.capabilities(tpl.id).numericFields.map(field => field.key)).toEqual(['amount']);
    const userGroups = analytics.query({ from: '2020-01-01T00:00:00.000Z', to: '2021-12-31T23:59:59.999Z', groupBy: 'user', templateId: tpl.id, limit: 10 });
    expect(userGroups.groups).toContainEqual(expect.objectContaining({ userId: admin.id, handledCount: 1, pendingCount: 1 }));
    const stageGroups = analytics.query({ from: '2020-01-01T00:00:00.000Z', to: '2021-12-31T23:59:59.999Z', groupBy: 'stage', templateId: tpl.id, limit: 10 });
    expect(stageGroups.groups).toContainEqual(expect.objectContaining({ templateId: tpl.id, stageId: 'stage_1', handledCount: 1 }));
    const report = analytics.exportReport({ from: '2021-01-01T00:00:00.000Z', to: '2021-12-31T23:59:59.999Z', groupBy: 'overview', templateId: tpl.id, limit: 10 }, 'json');
    expect(JSON.parse(report.content).overview.total).toBe(1);
    expect(report.delivery).toBe('inline'); expect(report.content).not.toContain('secretNote');
    const full = analytics.query({
      from: '2019-01-01T00:00:00.000Z', to: '2022-01-01T00:00:00.000Z',
      groupBy: 'day', limit: 1,
    });
    expect(full.overview.total).toBe(2);
    expect(full.overview.avgDurationHours).toBe(3);
    expect(full.overview.p95DurationHours).toBe(3);
    expect(full.durationSampleCount).toBe(1);
    expect(full.truncated).toBe(true);

    // 新版本取消隐藏也不能绕过历史版本保护。
    const current = templates.getTemplateById(tpl.id);
    const revised = templates.saveDraft(admin.role, {
      templateId: tpl.id, expectedLockVersion: current.lockVersion,
      code: current.code, name: current.name, formSchema: current.formSchema,
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_0', kind: 'start', data: { title: '发起' } },
          { id: 'stage_1', kind: 'approval', data: { title: '审批', assigneeType: 'users', assigneeIds: [admin.id], mode: 'any', fieldPermissions: { amount: 'readonly', secretNote: 'readonly' } } },
          { id: 'end_0', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, revised.id, revised.lockVersion);
    expect(() => analytics.getDashboard({ templateId: tpl.id, metricField: 'secretNote' })).toThrow(ForbiddenException);

    // CSV & JSON export
    const csv = analytics.exportInstances({ format: 'csv' });
    expect(csv.content.startsWith('\uFEFF')).toBe(true);
    expect(csv.content).toContain('B3 报销统计');
  });
});
