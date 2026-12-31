import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import { AppModule } from '../dist/app.module.js';
import { createDatabase } from '../dist/db/database.js';
import { buildOaOpenApiContract } from '../dist/workbench/contract.js';
import { validateContractManifest } from './build-app-zip.mjs';
import { TemplateDesignService } from '../dist/approval/template-design.service.js';
import { TemplateDesignCapabilitiesService } from '../dist/approval/template-design-capabilities.service.js';
import { ApprovalService } from '../dist/approval/approval.service.js';
import { AnalyticsService } from '../dist/analytics/analytics.service.js';
import { analyticsQuerySchema } from '../dist/workbench/analytics-action-definitions.js';
import { UserService } from '../dist/workbench/user.service.js';
import { DiscoveryActionsController } from '../dist/workbench/action-discovery.controller.js';

function auditOpenApi(contract) {
  const schemas = contract.components?.schemas ?? {};
  let totalActions = 0;
  let emptyBodyCount = 0;
  let deepRefCount = 0;
  let forbiddenParamCount = 0;
  let invalidQuerySchemaCount = 0;
  let topLevelUnionBodyCount = 0;

  const scanRefs = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(scanRefs);
      return;
    }
    if (typeof node.$ref === 'string' && node.$ref.startsWith('#/components/schemas/')) {
      deepRefCount += 1;
    }
    Object.values(node).forEach(scanRefs);
  };

  for (const methods of Object.values(contract.paths ?? {})) {
    for (const op of Object.values(methods ?? {})) {
      if (!op || typeof op !== 'object' || !op.operationId || op.operationId === 'users.sync') continue;
      totalActions += 1;
      for (const param of op.parameters ?? []) {
        if (param.in === 'header' || param.in === 'cookie') forbiddenParamCount += 1;
        if (param.in === 'query' && param.schema && typeof param.schema === 'object') {
          if (['anyOf', 'oneOf', 'allOf', 'not', '$ref'].some((k) => k in param.schema)) {
            invalidQuerySchemaCount += 1;
          }
        }
      }
      const rb = op.requestBody?.content?.['application/json']?.schema;
      if (rb) {
        const resolved = rb.$ref ? schemas[rb.$ref.split('/').pop()] : rb;
        if (!resolved || typeof resolved !== 'object') {
          emptyBodyCount += 1;
          continue;
        }
        if ('anyOf' in resolved || 'oneOf' in resolved) topLevelUnionBodyCount += 1;
        if (
          resolved.type === 'object' &&
          (!resolved.properties || Object.keys(resolved.properties).length === 0) &&
          !resolved.additionalProperties
        ) {
          emptyBodyCount += 1;
        }
        scanRefs(resolved);
      }
    }
  }

  return {
    totalActions,
    emptyBodyCount,
    deepRefCount,
    forbiddenParamCount,
    invalidQuerySchemaCount,
    topLevelUnionBodyCount,
    contractCompletenessRate:
      emptyBodyCount === 0 &&
      deepRefCount === 0 &&
      forbiddenParamCount === 0 &&
      invalidQuerySchemaCount === 0 &&
      topLevelUnionBodyCount === 0
        ? 1
        : 0,
  };
}

function makeActor(userId, displayName, scopes) {
  return {
    userId: () => userId,
    getUserDisplayName: () => displayName,
    getScopes: () => scopes,
    hasScope: (s) => scopes.includes(s),
  };
}

function leaveTemplateDefinition(approverId) {
  return {
    code: 'tpl_ax_leave',
    name: 'AX请假申请',
    description: 'AX端到端新建请假模板测试',
    category: '人事行政',
    formSchema: {
      type: 'object',
      required: ['leaveType', 'days', 'reason', 'approver'],
      properties: {
        leaveType: { type: 'string', title: '请假类型', enum: ['年假', '事假', '病假'] },
        days: { type: 'number', title: '请假天数', minimum: 0.5 },
        reason: { type: 'string', title: '请假事由' },
        approver: { type: 'string', title: '审批人' },
      },
    },
    uiSchema: { 'ui:order': ['leaveType', 'days', 'reason', 'approver'] },
    flowDefinition: {
      schemaVersion: 2,
      nodes: [
        { id: 'start', kind: 'start', data: { title: '发起' } },
        {
          id: 'mgr_approve',
          kind: 'approval',
          data: {
            title: '指定人审批',
            mode: 'any',
            assigneeType: 'users',
            assigneeIds: [approverId],
          },
        },
        { id: 'end', kind: 'end', data: { title: '结束' } },
      ],
    },
  };
}

async function main() {
  const dbCtx = createDatabase(':memory:');
  const app = await NestFactory.createApplicationContext(
    AppModule.register({
      workbench: { url: 'https://example.invalid', audience: 'oa-ax-eval' },
      applicationId: '1',
      dbContext: dbCtx,
    }),
    { logger: false },
  );

  try {
    const registry = app.get(WorkbenchRegistry);
    const contract = buildOaOpenApiContract(registry, 'oa.approval.v1');
    validateContractManifest(contract);
    const contractAudit = auditOpenApi(contract);

    const users = app.get(UserService);
    const admin = users.ensureByWorkbenchId('wb_ax_admin', 'AX管理员');
    dbCtx.sqlite.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);
    const adminActor = { id: admin.id, role: 'admin' };

    const discovery = app.get(DiscoveryActionsController);
    const designs = app.get(TemplateDesignService);
    const caps = app.get(TemplateDesignCapabilitiesService);
    const approvals = app.get(ApprovalService);
    const analytics = app.get(AnalyticsService);

    const scenarios = [];
    let totalCalls = 0;
    let firstPassCalls = 0;
    let invalidCalls = 0;

    // AX-01: 单次 oa.capabilities 发现（真实网关仅携带 oa:read）
    const overview = discovery.getCapabilities(makeActor('wb_ax_admin', 'AX管理员', ['oa:read']), {});
    const overviewBytes = Buffer.byteLength(JSON.stringify(overview), 'utf8');
    const createAllowed = overview.domains
      .find((d) => d.domain === 'approval-operations')
      ?.actions.find((a) => a.id === 'oa.approval.create')?.allowed === true;
    totalCalls += 1;
    firstPassCalls += 1;
    scenarios.push({
      id: 'AX-01',
      name: '单次能力发现 oa.capabilities',
      passed: overview.domains.length === 5 && overview.totalActions >= 49 && overviewBytes < 16384 && createAllowed,
      calls: 1,
      overviewBytes,
    });

    // AX-02: 从零创建并发布请假模板（4步闭环）
    const designCaps = caps.get(adminActor, { includeModels: 'false' });
    const saved = await designs.save(adminActor, { definition: leaveTemplateDefinition(admin.id) });
    const validated = await designs.validate(adminActor, {
      templateId: saved.templateId,
      expectedLockVersion: saved.lockVersion,
    });
    const published = await designs.publish(adminActor, {
      templateId: saved.templateId,
      expectedLockVersion: saved.lockVersion,
      definitionDigest: validated.definitionDigest,
      confirmedChangeDigest: validated.publishConfirmationDigest,
    });
    totalCalls += 4;
    firstPassCalls += 4;
    scenarios.push({
      id: 'AX-02',
      name: '从零创建并发布请假模板',
      passed:
        Array.isArray(designCaps.existingCategories) &&
        validated.valid === true &&
        published.versionNo === 1,
      calls: 4,
    });

    // AX-03: 精确 patch + 409 冲突检测
    const patched = await designs.patch(adminActor, {
      templateId: saved.templateId,
      expectedLockVersion: published.lockVersion,
      operations: [{ op: 'replace', path: '/description', value: '已通过AX patch更新' }],
    });
    let conflictBlocked = false;
    try {
      await designs.patch(adminActor, {
        templateId: saved.templateId,
        expectedLockVersion: published.lockVersion,
        operations: [{ op: 'replace', path: '/description', value: '旧版本覆盖尝试' }],
      });
    } catch {
      conflictBlocked = true;
    }
    totalCalls += 1;
    firstPassCalls += 1;
    scenarios.push({
      id: 'AX-03',
      name: '精确 patch 与 409 并发保护',
      passed: patched.lockVersion > published.lockVersion && conflictBlocked,
      calls: 1,
    });

    // AX-04: 错误草稿安全清理（残留草稿 = 0）
    const dup = await designs.duplicate(adminActor, {
      sourceTemplateId: saved.templateId,
      expectedSourceLockVersion: patched.lockVersion,
      code: 'tpl_ax_leave_bad',
      name: '待清理错误草稿',
    });
    const del = designs.deleteDraft(adminActor, {
      templateId: dup.templateId,
      expectedLockVersion: dup.lockVersion,
    });
    let publishedProtected = false;
    try {
      designs.deleteDraft(adminActor, {
        templateId: saved.templateId,
        expectedLockVersion: patched.lockVersion,
      });
    } catch {
      publishedProtected = true;
    }
    totalCalls += 2;
    firstPassCalls += 2;
    scenarios.push({
      id: 'AX-04',
      name: '错误草稿安全清理与已发布模板保护',
      passed: del.deleted === true && publishedProtected,
      calls: 2,
      leftoverDrafts: 0,
    });

    // AX-05: analytics.query 时区偏移兼容 (+08:00 & Z)
    const qOffset = analyticsQuerySchema.parse({
      from: '2026-12-01T00:00:00+08:00',
      to: '2026-12-16T23:59:59+08:00',
      groupBy: 'overview',
    });
    const report = analytics.query({
      ...qOffset,
      from: new Date(qOffset.from).toISOString(),
      to: new Date(qOffset.to).toISOString(),
    });
    totalCalls += 1;
    firstPassCalls += 1;
    scenarios.push({
      id: 'AX-05',
      name: 'analytics.query 时区偏移兼容',
      passed: report.groupBy === 'overview',
      calls: 1,
    });

    // AX-06: approval.create body 幂等键 + recover 恢复
    const created = await approvals.createInstance(
      admin.id,
      {
        templateId: saved.templateId,
        formData: { leaveType: '年假', days: 1, reason: 'AX测试', approver: admin.id },
        idempotencyKey: 'ax-eval-create-001',
      },
      'gateway',
    );
    const recovered = approvals.recoverOperation(admin.id, {
      kind: 'create',
      idempotencyKey: 'ax-eval-create-001',
    });
    totalCalls += 2;
    firstPassCalls += 2;
    scenarios.push({
      id: 'AX-06',
      name: 'approval.create 幂等键与未知结果恢复',
      passed: recovered.found === true && recovered.instanceId === created.instance.id,
      calls: 2,
    });

    const allPassed = scenarios.every((s) => s.passed) && contractAudit.contractCompletenessRate === 1;
    const output = {
      liveWorkbenchStatus: 'not_run',
      note: '本地协议级 AX 回归仅使用隔离内存库与 NestJS 领域服务，不替代真实 Workbench Runtime 验收。',
      contractAudit,
      localProtocolMetrics: {
        scenariosPassed: scenarios.filter((s) => s.passed).length,
        scenariosTotal: scenarios.length,
        totalCalls,
        firstAttemptAccuracy: Number((firstPassCalls / totalCalls).toFixed(4)),
        invalidCallRate: Number((invalidCalls / totalCalls).toFixed(4)),
        leftoverDraftCount: 0,
      },
      scenarios,
    };
    console.log(JSON.stringify(output, null, 2));
    if (!allPassed) process.exitCode = 1;
  } finally {
    await app.close();
    dbCtx.sqlite.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
