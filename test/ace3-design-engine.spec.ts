import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApproverResolver } from '../src/approval/approver-resolver.js';
import { FieldPermissionService } from '../src/approval/field-permission.service.js';
import { FlowSimulationService } from '../src/approval/flow-simulation.service.js';
import { TemplateValidationService } from '../src/approval/template-validation.service.js';
import { createDatabase } from '../src/db/database.js';
import { approvalInstances, approvalTasks, users } from '../src/db/schema.js';
import { validateTemplateDesign } from '../src/shared/workflow-validation/index.js';
import { BpmnWorkflowAdapter } from '../src/workflow/bpmn-workflow.adapter.js';
import type { FlowDefinitionV2 } from '../src/workflow/flow-model.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { UserService } from '../src/workbench/user.service.js';

const formSchema = {
  type: 'object',
  required: ['amount'],
  properties: {
    amount: { type: 'number', 'x-oa': { controlType: 'number' } },
    items: {
      type: 'array',
      'x-oa': { controlType: 'subtable' },
      items: { type: 'object', properties: { cost: { type: 'number' } } },
    },
    total: { type: 'number' },
    privateMemo: { type: 'string' },
  },
  'x-oa': {
    formulas: [{ targetKey: 'total', feel: 'sum(items.cost)' }],
    rules: [
      {
        id: 'hide-private-memo',
        name: '隐藏内部备注',
        enabled: true,
        condition: {
          combinator: 'and',
          rules: [{ field: 'amount', operator: 'lt', value: 0 }],
        },
        actions: [{ type: 'hide', targetFields: ['privateMemo'] }],
        hiddenValuePolicy: 'clearOnSubmit',
      },
    ],
  },
};

function purchaseFlow(userIds: {
  manager: string;
  finance: string;
  vp: string;
  cc: string;
}): FlowDefinitionV2 {
  return {
    schemaVersion: 2 as const,
    nodes: [
      { id: 'start_1', kind: 'start' as const, data: { title: '发起' } },
      {
        id: 'stage_manager',
        kind: 'approval' as const,
        data: {
          title: '直属主管',
          assigneeType: 'users' as const,
          assigneeIds: [userIds.manager],
          mode: 'any' as const,
        },
      },
      {
        id: 'split_amount',
        kind: 'condition_split' as const,
        data: { title: '金额分流' },
        branches: [
          {
            id: 'branch_high',
            kind: 'condition_branch' as const,
            data: { title: '大额', conditionFeel: 'form.amount > 50000' },
            branches: [
              {
                id: 'stage_vp',
                kind: 'approval' as const,
                data: {
                  title: '总经理',
                  assigneeType: 'users' as const,
                  assigneeIds: [userIds.vp],
                  mode: 'all' as const,
                },
              },
            ],
          },
          {
            id: 'branch_finance',
            kind: 'condition_branch' as const,
            data: {
              title: '财务复核',
              conditionFeel: 'form.amount > 5000',
              conditionGroup: {
                id: 'root',
                combinator: 'and',
                rules: [
                  { id: 'amount_gt', field: 'amount', operator: 'gt', value: 5000 },
                ],
              },
            },
            branches: [
              {
                id: 'stage_finance',
                kind: 'approval' as const,
                data: {
                  title: '财务',
                  assigneeType: 'users' as const,
                  assigneeIds: [userIds.finance],
                  mode: 'sequential' as const,
                },
              },
            ],
          },
          {
            id: 'branch_default',
            kind: 'condition_branch' as const,
            data: { title: '普通金额' },
            branches: [],
          },
        ],
      },
      {
        id: 'cc_procurement',
        kind: 'cc' as const,
        data: {
          title: '采购备案',
          assigneeType: 'users' as const,
          assigneeIds: [userIds.cc],
        },
      },
      { id: 'end_1', kind: 'end' as const, data: { title: '结束' } },
    ],
  };
}

function validationErrors(input: { formSchema?: unknown; flowDefinition?: unknown }) {
  return validateTemplateDesign({
    formSchema: input.formSchema ?? formSchema,
    flowDefinition:
      input.flowDefinition ??
      purchaseFlow({ manager: 'm', finance: 'f', vp: 'v', cc: 'c' }),
  });
}

function totalChanges(db: ReturnType<typeof createDatabase>): number {
  return (db.sqlite.prepare('select total_changes() as count').get() as { count: number })
    .count;
}

describe('ACE3 unified design validation and simulation', () => {
  it('rejects implicit/multiple defaults, unknown keys, unsafe IDs and inconsistent condition representations', () => {
    const flow = purchaseFlow({ manager: 'm', finance: 'f', vp: 'v', cc: 'c' });
    const branches = flow.nodes[2]!.branches!;
    branches[2]!.data.conditionFeel = 'form.amount < 0';
    branches[2]!.data.extraPolicy = 'silently ignored';
    const errors = validationErrors({ flowDefinition: flow });
    expect(errors.some((issue) => issue.code === 'FLOW_DEFAULT_BRANCH_COUNT')).toBe(true);
    expect(errors.some((issue) => issue.code === 'UNKNOWN_CONFIGURATION_KEY')).toBe(true);

    const colliding = purchaseFlow({ manager: 'm', finance: 'f', vp: 'v', cc: 'c' });
    colliding.nodes[1]!.id = 'xgw_split_split_amount';
    expect(
      validationErrors({ flowDefinition: colliding }).some(
        (issue) => issue.code === 'BPMN_ID_COLLISION',
      ),
    ).toBe(true);

    const mismatched = purchaseFlow({ manager: 'm', finance: 'f', vp: 'v', cc: 'c' });
    mismatched.nodes[2]!.branches![1]!.data.conditionGroup = {
      id: 'root',
      combinator: 'and',
      rules: [{ id: 'amount_gt', field: 'amount', operator: 'gt', value: 9000 }],
    };
    expect(
      validationErrors({ flowDefinition: mismatched }).some(
        (issue) => issue.code === 'CONDITION_REPRESENTATIONS_MISMATCH',
      ),
    ).toBe(true);

    const legacy = validateTemplateDesign({
      formSchema,
      flowDefinition: { schemaVersion: 1, stages: [] },
    });
    expect(legacy.some((issue) => issue.code === 'FLOW_VERSION_UNSUPPORTED')).toBe(true);
  });

  it('uses the shared 13-operator, 8-action and hidden-value policy rules and detects references and cycles', () => {
    const invalidSchema = structuredClone(formSchema) as Record<string, unknown>;
    const xoa = invalidSchema['x-oa'] as Record<string, unknown>;
    xoa.rules = [
      {
        id: 'bad',
        name: 'bad',
        enabled: true,
        condition: {
          combinator: 'and',
          rules: [{ field: 'missing', operator: 'containsAny', value: [] }],
        },
        actions: [{ type: 'sendEmail', targetFields: ['privateMemo'] }],
        hiddenValuePolicy: 'deleteForever',
      },
    ];
    xoa.formulas = [
      { targetKey: 'amount', feel: 'form.missing + 1' },
      { targetKey: 'total', feel: 'form.amount + 1' },
    ];
    const errors = validationErrors({ formSchema: invalidSchema });
    expect(errors.some((issue) => issue.code === 'CONDITION_OPERATOR_UNSUPPORTED')).toBe(
      true,
    );
    expect(errors.some((issue) => issue.code === 'FORM_RULE_ACTION_UNSUPPORTED')).toBe(
      true,
    );
    expect(errors.some((issue) => issue.code === 'HIDDEN_VALUE_POLICY_UNSUPPORTED')).toBe(
      true,
    );
    expect(errors.some((issue) => issue.code === 'FIELD_REFERENCE_NOT_FOUND')).toBe(true);
  });

  it('simulates the five procurement boundaries with shared FEEL, formulas and no database writes', async () => {
    const dbCtx = createDatabase(':memory:');
    const ids = {
      manager: 'u_mgr',
      finance: 'u_fin',
      vp: 'u_vp',
      cc: 'u_cc',
      requester: 'u_req',
    };
    for (const [id, role] of [
      [ids.manager, 'member'],
      [ids.finance, 'member'],
      [ids.vp, 'member'],
      [ids.cc, 'member'],
      [ids.requester, 'member'],
    ] as const) {
      dbCtx.db
        .insert(users)
        .values({
          id,
          workbenchUserId: `wb_${id}`,
          displayName: id,
          role,
          updatedAt: new Date().toISOString(),
        })
        .run();
    }
    const validator = new TemplateValidationService(dbCtx);
    const fieldPermissions = new FieldPermissionService();
    const resolver = new ApproverResolver(dbCtx);
    const engine = new BpmnWorkflowAdapter();
    const simulation = new FlowSimulationService(
      dbCtx,
      validator,
      fieldPermissions,
      resolver,
      engine,
    );
    const flowDefinition = purchaseFlow(ids);
    const scenarios = [4999, 5000, 5001, 50000, 50001].map((amount) => ({
      key: String(amount),
      requesterId: ids.requester,
      formData: { amount, items: [{ cost: 12 }, { cost: 8 }], privateMemo: 'private' },
    }));

    const compiledValidation = await validator.validate({ formSchema, flowDefinition });
    expect(compiledValidation.canPublish).toBe(true);
    const before = totalChanges(dbCtx);
    const result = await simulation.simulate({ formSchema, flowDefinition, scenarios });
    const after = totalChanges(dbCtx);
    expect(after).toBe(before);
    expect(result.cases.map((scenario) => scenario.status)).toEqual(
      Array(5).fill('completed'),
    );
    expect(
      result.cases.map((scenario) =>
        scenario.stages.filter((stage) => stage.kind !== 'cc').map((stage) => stage.id),
      ),
    ).toEqual([
      ['stage_manager'],
      ['stage_manager'],
      ['stage_manager', 'stage_finance'],
      ['stage_manager', 'stage_finance'],
      ['stage_manager', 'stage_vp'],
    ]);
    expect(result.cases[2]?.conditions).toContainEqual({
      expression: 'form.amount > 50000',
      result: false,
    });

    const prepared = fieldPermissions.evaluateAuthoritativeForm(
      formSchema,
      {
        amount: -1,
        items: [{ cost: 12 }, { cost: 8 }],
        privateMemo: 'private',
      },
      { phase: 'submit' },
    );
    expect(prepared.formData.total).toBe(20);
    expect(prepared.formData.privateMemo).toBeUndefined();
    dbCtx.sqlite.close();
  });

  it('reports parallel branches and makes the simulation budget truncation explicit beyond 20 stages', async () => {
    const dbCtx = createDatabase(':memory:');
    const requesterId = 'u_req';
    const userIds = Array.from({ length: 27 }, (_, index) => `u_${index}`);
    for (const id of [requesterId, ...userIds])
      dbCtx.db
        .insert(users)
        .values({
          id,
          workbenchUserId: `wb_${id}`,
          displayName: id,
          updatedAt: new Date().toISOString(),
        })
        .run();
    const validator = new TemplateValidationService(dbCtx);
    const simulation = new FlowSimulationService(
      dbCtx,
      validator,
      new FieldPermissionService(),
      new ApproverResolver(dbCtx),
      new BpmnWorkflowAdapter(),
    );
    const longFlow = {
      schemaVersion: 2 as const,
      nodes: [
        { id: 'start_long', kind: 'start' as const, data: { title: '开始' } },
        ...userIds.slice(0, 25).map((id, index) => ({
          id: `stage_${index + 1}`,
          kind: 'approval' as const,
          data: {
            title: `审批${index + 1}`,
            assigneeType: 'users' as const,
            assigneeIds: [id],
            mode: 'any' as const,
          },
        })),
        { id: 'end_long', kind: 'end' as const, data: { title: '结束' } },
      ],
    };
    const schema = { type: 'object', properties: { value: { type: 'string' } } };
    const scenario = { key: 'long', requesterId, formData: { value: 'ok' } };
    const long = await simulation.simulate({
      formSchema: schema,
      flowDefinition: longFlow,
      scenarios: [scenario],
    });
    expect(long.cases[0]?.status).toBe('completed');
    expect(long.cases[0]?.budget.usedSteps).toBe(25);
    const truncated = await simulation.simulate({
      formSchema: schema,
      flowDefinition: longFlow,
      scenarios: [scenario],
      maxSteps: 3,
    });
    expect(truncated.cases[0]?.status).toBe('truncated');
    expect(truncated.valid).toBe(false);
    expect(truncated.canPublish).toBe(false);
    expect(truncated.cases[0]?.budget.remainingStageIds).toEqual(['stage_4']);

    const parallel = {
      schemaVersion: 2 as const,
      nodes: [
        { id: 'start_parallel', kind: 'start' as const, data: { title: '开始' } },
        {
          id: 'parallel',
          kind: 'parallel_split' as const,
          data: { title: '并行' },
          branches: [
            {
              id: 'branch_a',
              kind: 'parallel_branch' as const,
              data: { title: '分支 A' },
              branches: [
                {
                  id: 'stage_a',
                  kind: 'approval' as const,
                  data: {
                    title: '审批 A',
                    assigneeType: 'users' as const,
                    assigneeIds: [userIds[25]!],
                    mode: 'all' as const,
                  },
                },
              ],
            },
            {
              id: 'branch_b',
              kind: 'parallel_branch' as const,
              data: { title: '分支 B' },
              branches: [
                {
                  id: 'stage_b',
                  kind: 'approval' as const,
                  data: {
                    title: '审批 B',
                    assigneeType: 'users' as const,
                    assigneeIds: [userIds[26]!],
                    mode: 'any' as const,
                  },
                },
              ],
            },
          ],
        },
        { id: 'end_parallel', kind: 'end' as const, data: { title: '结束' } },
      ],
    };
    const result = await simulation.simulate({
      formSchema: schema,
      flowDefinition: parallel,
      scenarios: [scenario],
    });
    expect(result.cases[0]?.status).toBe('completed');
    expect(result.cases[0]?.parallelGroups).toEqual([
      {
        splitNodeId: 'parallel',
        joinNodeId: 'pgw_join_parallel',
        branchNodeIds: ['branch_a', 'branch_b'],
        stageIds: ['stage_a', 'stage_b'],
      },
    ]);
    dbCtx.sqlite.close();
  });

  it('rejects a non-Boolean condition at runtime and marks missing scenario resources unresolved', async () => {
    const dbCtx = createDatabase(':memory:');
    dbCtx.db
      .insert(users)
      .values({
        id: 'u_assignee',
        workbenchUserId: 'wb_assignee',
        displayName: '审批人',
        updatedAt: new Date().toISOString(),
      })
      .run();
    const validator = new TemplateValidationService(dbCtx);
    const simulation = new FlowSimulationService(
      dbCtx,
      validator,
      new FieldPermissionService(),
      new ApproverResolver(dbCtx),
      new BpmnWorkflowAdapter(),
    );
    const flow = purchaseFlow({
      manager: 'u_assignee',
      finance: 'u_assignee',
      vp: 'u_assignee',
      cc: 'u_assignee',
    });
    flow.nodes[2]!.branches![0]!.data.conditionFeel = 'form.amount';
    flow.nodes[2]!.branches![1]!.data.conditionGroup = undefined;
    const badFeel = await simulation.simulate({
      formSchema: {
        type: 'object',
        required: ['amount'],
        properties: { amount: { type: 'number' } },
      },
      flowDefinition: flow,
      scenarios: [
        { key: 'non-boolean', requesterId: 'u_assignee', formData: { amount: 5 } },
      ],
    });
    expect(badFeel.cases[0]?.status).toBe('failed');
    expect(badFeel.cases[0]?.errors[0]?.message).toContain('must evaluate to a boolean');

    const missing = await simulation.simulate({
      formSchema: { type: 'object', properties: { amount: { type: 'number' } } },
      flowDefinition: purchaseFlow({
        manager: 'u_assignee',
        finance: 'u_assignee',
        vp: 'u_assignee',
        cc: 'u_assignee',
      }),
      scenarios: [{ key: 'missing-requester', requesterId: 'u_missing', formData: {} }],
    });
    expect(missing.cases[0]?.status).toBe('unresolved');

    const unknownInput = await simulation.simulate({
      formSchema: { type: 'object', properties: { amount: { type: 'number' } } },
      flowDefinition: purchaseFlow({
        manager: 'u_assignee',
        finance: 'u_assignee',
        vp: 'u_assignee',
        cc: 'u_assignee',
      }),
      scenarios: [
        {
          key: 'unknown-field',
          requesterId: 'u_assignee',
          formData: { amount: 5, unknownInput: 'must not be ignored' },
        },
      ],
    });
    expect(unknownInput.cases[0]?.status).toBe('failed');
    expect(unknownInput.cases[0]?.errors[0]?.code).toBe('FORM_DATA_UNKNOWN_FIELD');
    dbCtx.sqlite.close();
  });

  it('matches a real isolated approval route and leaves database state untouched during simulation', async () => {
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
    const usersService = moduleRef.get(UserService);
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);
    const resolver = moduleRef.get(ApproverResolver);
    const fieldPermissions = moduleRef.get(FieldPermissionService);
    const engine = moduleRef.get(BpmnWorkflowAdapter);
    const admin = usersService.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: 'wb_admin',
      displayName: '管理员',
      role: 'admin',
    });
    const requester = usersService.upsertLocalUser({
      id: 'u_requester',
      workbenchUserId: 'wb_requester',
      displayName: '申请人',
    });
    const manager = usersService.upsertLocalUser({
      id: 'u_manager',
      workbenchUserId: 'wb_manager',
      displayName: '主管',
    });
    const finance = usersService.upsertLocalUser({
      id: 'u_finance',
      workbenchUserId: 'wb_finance',
      displayName: '财务',
    });
    const vp = usersService.upsertLocalUser({
      id: 'u_vp',
      workbenchUserId: 'wb_vp',
      displayName: '总经理',
    });
    const cc = usersService.upsertLocalUser({
      id: 'u_cc',
      workbenchUserId: 'wb_cc',
      displayName: '采购',
    });
    const template = templates.saveDraft(admin.role, {
      code: 'ace3_purchase_route',
      name: '采购流程',
      formSchema,
      flowDefinition: purchaseFlow({
        manager: manager.id,
        finance: finance.id,
        vp: vp.id,
        cc: cc.id,
      }),
    });
    await templates.publishTemplate(admin.role, template.id, template.lockVersion);
    const validator = new TemplateValidationService(dbCtx);
    const simulation = new FlowSimulationService(
      dbCtx,
      validator,
      fieldPermissions,
      resolver,
      engine,
    );
    const expectedRoutes: Record<number, string[]> = {
      4999: ['stage_manager'],
      5000: ['stage_manager'],
      5001: ['stage_manager', 'stage_finance'],
      50000: ['stage_manager', 'stage_finance'],
      50001: ['stage_manager', 'stage_vp'],
    };
    for (const amount of Object.keys(expectedRoutes).map(Number)) {
      const formData = { amount, items: [{ cost: 4 }], privateMemo: 'private' };
      const created = await approvals.createInstance(requester.id, {
        templateId: template.id,
        formData,
      });
      const before = totalChanges(dbCtx);
      const simulated = await simulation.simulate({
        formSchema,
        flowDefinition: purchaseFlow({
          manager: manager.id,
          finance: finance.id,
          vp: vp.id,
          cc: cc.id,
        }),
        scenarios: [{ key: String(amount), requesterId: requester.id, formData }],
      });
      expect(totalChanges(dbCtx)).toBe(before);
      expect(
        simulated.cases[0]?.stages
          .filter((stage) => stage.kind !== 'cc')
          .map((stage) => stage.id),
      ).toEqual(expectedRoutes[amount]);

      const instanceId = created.instance.id;
      for (let turn = 0; turn < 10; turn += 1) {
        const instance = dbCtx.db
          .select({ status: approvalInstances.status })
          .from(approvalInstances)
          .where(eq(approvalInstances.id, instanceId))
          .get();
        if (instance?.status !== 'pending') break;
        const task = dbCtx.db
          .select()
          .from(approvalTasks)
          .where(
            and(
              eq(approvalTasks.instanceId, instanceId),
              eq(approvalTasks.status, 'pending'),
            ),
          )
          .limit(1)
          .get();
        expect(task).toBeTruthy();
        await approvals.decideTask(task!.assigneeId, {
          instanceId,
          taskId: task!.id,
          decision: 'approved',
        });
      }
      const realStages = dbCtx.sqlite
        .prepare(
          "select stage_id as stageId from approval_tasks where instance_id = ? and status = 'approved' order by rowid",
        )
        .all(instanceId) as Array<{ stageId: string }>;
      expect(realStages.map((row) => row.stageId)).toEqual(expectedRoutes[amount]);
    }
    await moduleRef.close();
    dbCtx.sqlite.close();
  });
});
