import { afterEach, describe, expect, it } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Post,
  Body,
} from '@nestjs/common';
import { APP_FILTER, NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import { AppModule } from '../src/app.module.js';
import { createDatabase } from '../src/db/database.js';
import { buildOaOpenApiContract } from '../src/workbench/contract.js';
import { validateContractManifest } from '../scripts/build-app-zip.mjs';
import { DiscoveryActionsController } from '../src/workbench/action-discovery.controller.js';
import { TemplateDesignService } from '../src/approval/template-design.service.js';
import { TemplateDesignCapabilitiesService } from '../src/approval/template-design-capabilities.service.js';
import { UserService } from '../src/workbench/user.service.js';
import { analyticsQuerySchema } from '../src/workbench/analytics-action-definitions.js';
import { ActionExceptionFilter } from '../src/common/action-exception.filter.js';
import { z } from 'zod';

function makeActor(userId: string, displayName: string, scopes: string[]) {
  return {
    userId: () => userId,
    getUserDisplayName: () => displayName,
    getScopes: () => scopes,
    hasScope: (s: string) => scopes.includes(s),
    getIdentityMode: () => 'user_delegated' as const,
  };
}

function sampleDefinition(approverId: string) {
  return {
    code: 'tpl_ax_unit',
    name: 'AX单元测试模板',
    description: '测试从零创建与草稿清理',
    category: '人事行政',
    formSchema: {
      type: 'object',
      required: ['reason', 'approver'],
      properties: {
        reason: { type: 'string', title: '事由' },
        approver: { type: 'string', title: '审批人' },
      },
    },
    uiSchema: { 'ui:order': ['reason', 'approver'] },
    flowDefinition: {
      schemaVersion: 2 as const,
      nodes: [
        { id: 'start', kind: 'start' as const, data: { title: '发起' } },
        {
          id: 'approve_1',
          kind: 'approval' as const,
          data: {
            title: '审批',
            mode: 'any' as const,
            assigneeType: 'users' as const,
            assigneeIds: [approverId],
          },
        },
        { id: 'end', kind: 'end' as const, data: { title: '结束' } },
      ],
    },
  };
}

describe('AX 全站契约、能力发现、草稿清理与结构化恢复', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  async function bootTestApp() {
    const dbCtx = createDatabase(':memory:');
    const app = await NestFactory.createApplicationContext(
      AppModule.register({
        workbench: { url: 'https://example.invalid', audience: 'oa-ax-test' },
        applicationId: '1',
        dbContext: dbCtx,
      }),
      { logger: false },
    );
    cleanups.push(async () => {
      await app.close();
      dbCtx.sqlite.close();
    });
    return { app, dbCtx };
  }

  it('全站 OpenAPI 契约无深层 $ref、无 header/cookie 参数、无 query anyOf/not、无空 body', async () => {
    const { app } = await bootTestApp();
    const contract = buildOaOpenApiContract(app.get(WorkbenchRegistry), 'oa.approval.v1');
    expect(() => validateContractManifest(contract)).not.toThrow();

    const schemas = (contract.components?.schemas ?? {}) as Record<string, Record<string, unknown>>;
    const listOp = contract.paths['/api/actions/approvals'].get;
    expect(listOp.parameters.some((p: { schema?: Record<string, unknown> }) => 'anyOf' in (p.schema ?? {}))).toBe(false);
    const createOp = contract.paths['/api/actions/approvals'].post;
    expect((createOp.parameters ?? []).some((p: { in?: string }) => p.in === 'header')).toBe(false);

    for (const p of ['/api/actions/template-design/save-draft', '/api/actions/template-design/patch', '/api/actions/template-design/validate']) {
      const rb = contract.paths[p].post.requestBody.content['application/json'].schema;
      const name = rb.$ref.split('/').pop();
      expect(Object.keys(schemas[name].properties as object).length).toBeGreaterThan(0);
    }
  });

  it('oa.capabilities 返回 5 个域与当前角色匹配权限并支持 domain 过滤', async () => {
    const { app, dbCtx } = await bootTestApp();
    const users = app.get(UserService);
    const admin = users.ensureByWorkbenchId('wb_admin_1', '管理员');
    dbCtx.sqlite.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);
    const member = users.ensureByWorkbenchId('wb_member_1', '普通员工');

    const discovery = app.get(DiscoveryActionsController);
    // Workbench 网关按单次 Action 签发最小 scope，调用 oa.capabilities 时仅携带 oa:read
    const gatewayScopes = ['oa:read'];

    const adminView = discovery.getCapabilities(makeActor('wb_admin_1', '管理员', gatewayScopes) as never, {});
    expect(adminView.domains).toHaveLength(5);
    expect(adminView.actor.role).toBe('admin');
    expect('grantedScopes' in adminView.actor).toBe(false);
    expect(adminView.scopeNote.length).toBeGreaterThan(0);
    const approvalDomain = adminView.domains.find((d) => d.domain === 'approval-operations')!;
    expect(approvalDomain.actions.find((a) => a.id === 'oa.approval.create')?.allowed).toBe(true);
    const designDomain = adminView.domains.find((d) => d.domain === 'template-design')!;
    expect(designDomain.actions.find((a) => a.id === 'oa.template.save-draft')?.allowed).toBe(true);
    expect(designDomain.actions.find((a) => a.id === 'oa.template.delete-draft')?.allowed).toBe(true);

    const memberFullView = discovery.getCapabilities(
      makeActor('wb_member_1', '普通员工', gatewayScopes) as never,
      {},
    );
    expect(member.role).toBe('member');
    expect(
      memberFullView.domains
        .find((d) => d.domain === 'approval-operations')!
        .actions.find((a) => a.id === 'oa.approval.create')?.allowed,
    ).toBe(true);

    const memberDesignView = discovery.getCapabilities(
      makeActor('wb_member_1', '普通员工', gatewayScopes) as never,
      { domain: 'template-design' },
    );
    expect(memberDesignView.domains).toHaveLength(1);
    expect(
      memberDesignView.domains[0].actions.find((a) => a.id === 'oa.template.save-draft')?.allowed,
    ).toBe(false);
  });

  it('oa.template.capabilities 返回现有分类与字段路径对照', async () => {
    const { app, dbCtx } = await bootTestApp();
    const users = app.get(UserService);
    const admin = users.ensureByWorkbenchId('wb_admin_caps', '管理员');
    dbCtx.sqlite.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);
    const caps = app.get(TemplateDesignCapabilitiesService).get(
      { id: admin.id, role: 'admin' },
      { includeModels: 'false' },
    );
    expect(caps.existingCategories).toContain('人事行政');
    expect(caps.namingGuide.patchPathPrefixes).toContain('/formSchema');
    expect(caps.namingGuide.getSections).toContain('form');
  });

  it('oa.template.delete-draft 支持安全删除未发布草稿并保护已发布模板', async () => {
    const { app, dbCtx } = await bootTestApp();
    const users = app.get(UserService);
    const admin = users.ensureByWorkbenchId('wb_admin_del', '管理员');
    dbCtx.sqlite.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);
    const actor = { id: admin.id, role: 'admin' };
    const designs = app.get(TemplateDesignService);

    const draft = await designs.save(actor, { definition: sampleDefinition(admin.id) });
    expect(() =>
      designs.deleteDraft(actor, {
        templateId: draft.templateId,
        expectedLockVersion: draft.lockVersion + 1,
      }),
    ).toThrow(ConflictException);

    const deleted = designs.deleteDraft(actor, {
      templateId: draft.templateId,
      expectedLockVersion: draft.lockVersion,
    });
    expect(deleted.deleted).toBe(true);

    const auditCount = dbCtx.sqlite
      .prepare("SELECT count(*) AS cnt FROM permission_audit_logs WHERE action = 'template.draft.deleted'")
      .get() as { cnt: number };
    expect(auditCount.cnt).toBe(1);

    const saved2 = await designs.save(actor, { definition: sampleDefinition(admin.id) });
    const val = await designs.validate(actor, {
      templateId: saved2.templateId,
      expectedLockVersion: saved2.lockVersion,
    });
    const pub = await designs.publish(actor, {
      templateId: saved2.templateId,
      expectedLockVersion: saved2.lockVersion,
      definitionDigest: val.definitionDigest,
      confirmedChangeDigest: val.publishConfirmationDigest!,
    });
    expect(() =>
      designs.deleteDraft(actor, {
        templateId: saved2.templateId,
        expectedLockVersion: pub.lockVersion,
      }),
    ).toThrow(ConflictException);
  });

  it('oa.analytics.query 兼容 +08:00 与 Z 时区偏移', () => {
    expect(() =>
      analyticsQuerySchema.parse({
        from: '2026-12-01T00:00:00+08:00',
        to: '2026-12-16T23:59:59+08:00',
      }),
    ).not.toThrow();
    expect(() =>
      analyticsQuerySchema.parse({
        from: '2026-12-01T00:00:00Z',
        to: '2026-12-16T23:59:59Z',
      }),
    ).not.toThrow();
  });

  it('ActionExceptionFilter 仅对 /api/actions/* 补充 code/retryable/recoveryHint', async () => {
    @Controller()
    class DummyController {
      @Post('api/actions/dummy-zod')
      zod(@Body() body: unknown) {
        return z.object({ count: z.number().int() }).parse(body);
      }

      @Post('api/actions/dummy-conflict')
      conflict() {
        throw new ConflictException('锁版本冲突');
      }

      @Get('api/web-dummy')
      webErr() {
        throw new BadRequestException('web bad');
      }
    }

    const modRef = await Test.createTestingModule({
      controllers: [DummyController],
      providers: [{ provide: APP_FILTER, useClass: ActionExceptionFilter }],
    }).compile();
    const httpApp = modRef.createNestApplication();
    await httpApp.init();
    cleanups.push(() => httpApp.close());

    const zodRes = await request(httpApp.getHttpServer())
      .post('/api/actions/dummy-zod')
      .send({ count: 'bad' })
      .expect(400);
    expect(zodRes.body.code).toBe('VALIDATION_ERROR');
    expect(zodRes.body.retryable).toBe(false);
    expect(zodRes.body.recoveryHint).toContain('errors');

    const conflictRes = await request(httpApp.getHttpServer())
      .post('/api/actions/dummy-conflict')
      .send({})
      .expect(409);
    expect(conflictRes.body.code).toBe('CONFLICT');
    expect(conflictRes.body.retryable).toBe(false);
    expect(conflictRes.body.recoveryHint).toContain('lockVersion');

    const webRes = await request(httpApp.getHttpServer()).get('/api/web-dummy').expect(400);
    expect(webRes.body.recoveryHint).toBeUndefined();
  });
});
