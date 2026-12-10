import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB_CONTEXT } from '../db/context.js';
import type { DatabaseContext } from '../db/database.js';
import { users } from '../db/schema.js';
import type {
  FlowNodeV2,
  CompiledCcRuleV2,
  CompiledStageRuleV2,
} from '../workflow/flow-model.js';
import type { FeelEvaluationTrace } from '../shared/workflow-validation/feel.js';
import { ApproverResolver } from './approver-resolver.js';
import { FieldPermissionService } from './field-permission.service.js';
import {
  TemplateValidationService,
  type TemplateValidationInput,
  type TemplateValidationReport,
} from './template-validation.service.js';
import {
  BpmnWorkflowAdapter,
  type WorkflowStepV2Result,
} from '../workflow/bpmn-workflow.adapter.js';

export interface FlowSimulationScenarioInput {
  key: string;
  requesterId: string;
  formData: Record<string, unknown>;
  selectedApprovers?: Record<string, string[]>;
}

export interface FlowSimulationInput extends TemplateValidationInput {
  scenarios: FlowSimulationScenarioInput[];
  maxSteps?: number;
}

export interface FlowSimulationStage {
  id: string;
  name: string;
  kind: 'approval' | 'handling' | 'cc';
  mode?: 'all' | 'any' | 'sequential';
  assigneeIds: string[];
  branchPath: Array<{
    splitNodeId: string;
    branchNodeId: string;
    kind: 'condition' | 'parallel';
  }>;
  autoPassedReason?: string;
  unresolved?: boolean;
}

export interface FlowSimulationParallelGroup {
  splitNodeId: string;
  joinNodeId: string;
  branchNodeIds: string[];
  stageIds: string[];
}

export interface FlowSimulationCase {
  key: string;
  status: 'completed' | 'truncated' | 'failed' | 'unresolved';
  stages: FlowSimulationStage[];
  parallelGroups: FlowSimulationParallelGroup[];
  conditions: FeelEvaluationTrace[];
  assumptions: string[];
  errors: Array<{ code: string; path: string; message: string }>;
  budget: { maxSteps: number; usedSteps: number; remainingStageIds: string[] };
}

export interface FlowSimulationReport {
  valid: boolean;
  canPublish: boolean;
  validation: TemplateValidationReport;
  cases: FlowSimulationCase[];
}

interface BranchRef {
  splitNodeId: string;
  branchNodeId: string;
  kind: 'condition' | 'parallel';
}

@Injectable()
export class FlowSimulationService {
  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    private readonly validation: TemplateValidationService,
    private readonly fieldPermissions: FieldPermissionService,
    private readonly approverResolver: ApproverResolver,
    private readonly bpmn: BpmnWorkflowAdapter,
  ) {}

  async simulate(input: FlowSimulationInput): Promise<FlowSimulationReport> {
    const deadline = Date.now() + 10_000;
    const maxSteps = input.maxSteps ?? 100;
    const errors: Array<{ code: string; path: string; message: string }> = [];
    if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 100) {
      errors.push({
        code: 'SIMULATION_BUDGET_INVALID',
        path: 'maxSteps',
        message: '模拟 maxSteps 必须是 1 到 100 之间的整数。',
      });
    }
    if (
      !Array.isArray(input.scenarios) ||
      input.scenarios.length < 1 ||
      input.scenarios.length > 20
    ) {
      errors.push({
        code: 'SIMULATION_SCENARIOS_INVALID',
        path: 'scenarios',
        message: '模拟样例数量必须是 1 到 20。',
      });
    }
    const design = await this.validation.validateAndCompile(input);
    const cases: FlowSimulationCase[] = [];
    if (!design.compiled || !design.flowDefinition || errors.length > 0) {
      for (const scenario of Array.isArray(input.scenarios) ? input.scenarios : []) {
        cases.push(
          this.emptyCase(
            scenario.key,
            maxSteps,
            [...errors, ...design.report.errors],
            'failed',
          ),
        );
      }
      return {
        valid: design.report.valid && errors.length === 0,
        canPublish: design.report.canPublish,
        validation: design.report,
        cases,
      };
    }

    const reportErrors = [...errors];
    for (const scenario of input.scenarios) {
      cases.push(
        await this.simulateCase({
          scenario,
          maxSteps,
          deadline,
          formSchema: input.formSchema as Record<string, unknown>,
          compiledRules: design.compiled.flowRules,
          ccRules: design.compiled.ccRules,
          bpmnXml: design.compiled.bpmnXml,
          nodes: design.flowDefinition.nodes,
        }),
      );
    }
    return {
      valid:
        design.report.valid &&
        reportErrors.length === 0 &&
        cases.every((item) => item.status === 'completed'),
      canPublish:
        design.report.canPublish && cases.every((item) => item.status === 'completed'),
      validation: design.report,
      cases,
    };
  }

  private async simulateCase(params: {
    scenario: FlowSimulationScenarioInput;
    maxSteps: number;
    deadline: number;
    formSchema: Record<string, unknown>;
    compiledRules: Record<string, CompiledStageRuleV2>;
    ccRules: Record<string, CompiledCcRuleV2>;
    bpmnXml: string;
    nodes: FlowNodeV2[];
  }): Promise<FlowSimulationCase> {
    const {
      scenario,
      maxSteps,
      deadline,
      formSchema,
      compiledRules,
      ccRules,
      bpmnXml,
      nodes,
    } = params;
    if (Date.now() >= deadline)
      return this.emptyCase(
        scenario.key,
        maxSteps,
        [
          {
            code: 'SIMULATION_TIME_BUDGET',
            path: `scenarios.${scenario.key}`,
            message: '整批模拟超过10秒预算，请减少样例或流程复杂度。',
          },
        ],
        'truncated',
      );
    const result: FlowSimulationCase = {
      key: scenario.key,
      status: 'completed',
      stages: [],
      parallelGroups: [],
      conditions: [],
      assumptions: ['模拟按审批/办理节点通过推进流程；不会创建实际审批业务数据。'],
      errors: [],
      budget: { maxSteps, usedSteps: 0, remainingStageIds: [] },
    };

    const requester = this.dbCtx.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, scenario.requesterId),
          eq(users.isActive, 1),
          eq(users.platformActive, 1),
        ),
      )
      .get();
    if (!requester) {
      result.status = 'unresolved';
      result.errors.push({
        code: 'REQUESTER_RESOURCE_NOT_FOUND',
        path: `scenarios.${scenario.key}.requesterId`,
        message: '样例发起人不存在或已停用。',
      });
      return result;
    }

    const unknownFields = this.findUnknownFormFields(formSchema, scenario.formData);
    if (unknownFields.length) {
      result.status = 'failed';
      result.errors.push(
        ...unknownFields.map((path) => ({
          code: 'FORM_DATA_UNKNOWN_FIELD',
          path: `scenarios.${scenario.key}.formData${path}`,
          message: `样例包含 Schema 未声明的字段「${path.replace(/^\./, '')}」。`,
        })),
      );
      return result;
    }

    let prepared: ReturnType<FieldPermissionService['evaluateAuthoritativeForm']>;
    try {
      prepared = this.fieldPermissions.evaluateAuthoritativeForm(
        formSchema,
        scenario.formData,
        { phase: 'submit' },
      );
    } catch (error) {
      result.status = 'failed';
      result.errors.push({
        code: 'FORM_PREPROCESSING_FAILED',
        path: `scenarios.${scenario.key}.formData`,
        message: error instanceof Error ? error.message : '表单规则预处理失败。',
      });
      return result;
    }
    const formErrors = this.validation.validateFormData(
      prepared.effectiveSchema,
      prepared.formData,
      `scenarios.${scenario.key}.formData`,
    );
    if (formErrors.length) {
      result.status = 'failed';
      result.errors.push(...formErrors);
      return result;
    }

    const stageBranchPaths = this.buildBranchPaths(nodes);
    const parallelGroups = this.buildParallelGroups(nodes);
    const trace = result.conditions;
    const queue: Array<{ id: string; priorApprovedUserIds: Set<string> }> = [];
    const scheduled = new Set<string>();
    const priorApprovedUserIds = new Set<string>([scenario.requesterId]);
    let step: WorkflowStepV2Result;

    try {
      step = await this.bpmn.startProcessV2(
        bpmnXml,
        {
          form: prepared.formData,
          requesterId: scenario.requesterId,
        },
        Math.max(1, deadline - Date.now()),
        trace,
      );
    } catch (error) {
      result.status = 'failed';
      result.errors.push({
        code: 'SIMULATION_ENGINE_FAILED',
        path: `scenarios.${scenario.key}`,
        message: error instanceof Error ? error.message : String(error),
      });
      return result;
    }

    const captureCcs = (ccIds: string[]) => {
      for (const id of ccIds) {
        const rule = ccRules[id];
        if (!rule || result.stages.some((stage) => stage.id === id)) continue;
        let assigneeIds: string[] = [];
        let unresolved = false;
        try {
          assigneeIds = this.approverResolver.resolveCcRecipients(
            rule,
            scenario.requesterId,
            prepared.formData,
          );
        } catch {
          unresolved = true;
        }
        result.stages.push({
          id,
          name: rule.name,
          kind: 'cc',
          assigneeIds,
          branchPath: stageBranchPaths.get(id) ?? [],
          ...(unresolved ? { unresolved: true } : {}),
        });
        if (unresolved) result.status = 'unresolved';
      }
    };

    const scheduleWaiting = (waitingIds: string[], priorApproved: Set<string>) => {
      for (const id of waitingIds) {
        if (scheduled.has(id)) continue;
        scheduled.add(id);
        queue.push({ id, priorApprovedUserIds: new Set(priorApproved) });
      }
    };
    captureCcs(step.ccTriggeredIds);
    scheduleWaiting(step.waitingStageIds, priorApprovedUserIds);

    while (step.status === 'waiting' && queue.length > 0) {
      const pending = queue.shift()!;
      const stageId = pending.id;
      const rule = compiledRules[stageId];
      if (!rule) {
        result.errors.push({
          code: 'COMPILED_STAGE_RULE_MISSING',
          path: `flowDefinition.${stageId}`,
          message: `引擎等待节点「${stageId}」缺少审批规则。`,
        });
        result.status = 'failed';
        break;
      }
      if (Date.now() >= deadline) {
        result.status = 'truncated';
        result.errors.push({
          code: 'SIMULATION_TIME_BUDGET',
          path: `scenarios.${scenario.key}`,
          message: '整批模拟超过10秒预算。',
        });
        result.budget.remainingStageIds = [stageId, ...queue.map((entry) => entry.id)];
        break;
      }
      if (result.budget.usedSteps >= maxSteps) {
        result.status = 'truncated';
        result.budget.remainingStageIds = [stageId, ...queue.map((entry) => entry.id)];
        break;
      }

      let resolved;
      try {
        resolved = this.approverResolver.resolveStageApprovers({
          rule,
          requesterId: scenario.requesterId,
          formData: prepared.formData,
          selectedApprovers: scenario.selectedApprovers,
          priorApprovedUserIds: pending.priorApprovedUserIds,
        });
      } catch (error) {
        result.status = 'unresolved';
        result.errors.push({
          code: 'APPROVER_RESOLUTION_FAILED',
          path: `flowDefinition.${stageId}`,
          message: error instanceof Error ? error.message : '审批人解析失败。',
        });
        result.budget.remainingStageIds = [stageId, ...queue.map((entry) => entry.id)];
        break;
      }

      const branchPath = stageBranchPaths.get(stageId) ?? [];
      const stage: FlowSimulationStage = {
        id: stageId,
        name: rule.name,
        kind: rule.taskType,
        mode: rule.mode,
        assigneeIds: resolved.assigneeIds,
        branchPath,
        ...(resolved.autoPassedReason
          ? { autoPassedReason: resolved.autoPassedReason }
          : {}),
      };
      result.stages.push(stage);
      if (
        rule.assigneeType === 'self_select' &&
        !scenario.selectedApprovers?.[stageId]?.length
      ) {
        stage.unresolved = true;
        result.status = 'unresolved';
        result.errors.push({
          code: 'SELF_SELECT_INPUT_REQUIRED',
          path: `scenarios.${scenario.key}.selectedApprovers.${stageId}`,
          message: `节点「${rule.name}」需要提供样例自选审批人。`,
        });
        result.budget.remainingStageIds = [stageId, ...queue.map((entry) => entry.id)];
        break;
      }
      for (const ref of branchPath.filter((path) => path.kind === 'parallel')) {
        const group = parallelGroups.get(ref.splitNodeId)!;
        if (!group.branchNodeIds.includes(ref.branchNodeId))
          group.branchNodeIds.push(ref.branchNodeId);
        if (!group.stageIds.includes(stageId)) group.stageIds.push(stageId);
        parallelGroups.set(ref.splitNodeId, group);
      }
      if (!resolved.autoPassedReason && resolved.assigneeIds.length === 0) {
        stage.unresolved = true;
        result.status = 'unresolved';
        result.errors.push({
          code: 'APPROVER_INPUT_REQUIRED',
          path: `scenarios.${scenario.key}.selectedApprovers.${stageId}`,
          message: `节点「${rule.name}」尚未解析出审批人。`,
        });
        result.budget.remainingStageIds = [stageId, ...queue.map((entry) => entry.id)];
        break;
      }
      resolved.assigneeIds.forEach((id) => priorApprovedUserIds.add(id));

      try {
        step = await this.bpmn.signalStageV2(
          step.stateJson,
          stageId,
          {
            approved: true,
            outcome: 'approved',
            form: prepared.formData,
          },
          Math.max(1, deadline - Date.now()),
          trace,
        );
      } catch (error) {
        result.status = 'failed';
        result.errors.push({
          code: 'SIMULATION_ENGINE_FAILED',
          path: `flowDefinition.${stageId}`,
          message: error instanceof Error ? error.message : String(error),
        });
        result.budget.remainingStageIds = [stageId, ...queue.map((entry) => entry.id)];
        break;
      }
      result.budget.usedSteps += 1;
      captureCcs(step.ccTriggeredIds);
      scheduleWaiting(step.waitingStageIds, priorApprovedUserIds);
      if (step.status === 'completed') result.budget.remainingStageIds = [];
    }

    if (
      step.status === 'waiting' &&
      queue.length === 0 &&
      result.status === 'completed'
    ) {
      // A waiting token without a queued rule indicates an unsupported engine state.
      const known = new Set(result.stages.map((stage) => stage.id));
      const missing = step.waitingStageIds.filter((id) => !known.has(id));
      if (missing.length) {
        result.status = 'unresolved';
        result.budget.remainingStageIds = missing;
        result.errors.push({
          code: 'SIMULATION_WAITING_STAGE_UNRESOLVED',
          path: `scenarios.${scenario.key}`,
          message: `仍有未处理的流程节点：${missing.join(', ')}。`,
        });
      }
    }
    if (
      result.status === 'completed' &&
      step.status !== 'completed' &&
      result.budget.usedSteps >= maxSteps &&
      queue.length > 0
    ) {
      result.status = 'truncated';
      result.budget.remainingStageIds = queue.map((entry) => entry.id);
    }
    result.parallelGroups = [...parallelGroups.values()];
    return result;
  }

  private buildParallelGroups(
    nodes: FlowNodeV2[],
  ): Map<string, FlowSimulationParallelGroup> {
    const groups = new Map<string, FlowSimulationParallelGroup>();
    const visit = (items: FlowNodeV2[]) => {
      for (const node of items) {
        if (node.kind === 'parallel_split') {
          groups.set(node.id, {
            splitNodeId: node.id,
            joinNodeId: `pgw_join_${node.id}`,
            branchNodeIds: (node.branches ?? []).map((branch) => branch.id),
            stageIds: [],
          });
        }
        if (node.branches)
          node.branches.forEach((branch) => visit(branch.branches ?? []));
      }
    };
    visit(nodes);
    return groups;
  }

  private findUnknownFormFields(
    schema: Record<string, unknown>,
    data: unknown,
    path = '',
  ): string[] {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
    const properties = schema.properties;
    if (!properties || typeof properties !== 'object' || Array.isArray(properties))
      return [];
    const propertyMap = properties as Record<string, unknown>;
    const unknown: string[] = [];
    for (const [key, value] of Object.entries(data)) {
      const property = propertyMap[key];
      if (property === undefined) {
        unknown.push(`${path}.${key}`);
        continue;
      }
      if (!property || typeof property !== 'object' || Array.isArray(property)) continue;
      const nestedSchema = property as Record<string, unknown>;
      if (
        Array.isArray(value) &&
        nestedSchema.items &&
        typeof nestedSchema.items === 'object'
      ) {
        const itemSchema = nestedSchema.items as Record<string, unknown>;
        value.forEach((item, index) =>
          unknown.push(
            ...this.findUnknownFormFields(itemSchema, item, `${path}.${key}[${index}]`),
          ),
        );
      } else {
        unknown.push(
          ...this.findUnknownFormFields(nestedSchema, value, `${path}.${key}`),
        );
      }
    }
    return unknown;
  }

  private buildBranchPaths(nodes: FlowNodeV2[]): Map<string, BranchRef[]> {
    const result = new Map<string, BranchRef[]>();
    const visit = (items: FlowNodeV2[], inherited: BranchRef[]) => {
      for (const node of items) {
        if (node.kind === 'approval' || node.kind === 'handling' || node.kind === 'cc') {
          result.set(
            node.id.startsWith('cc_') && node.kind === 'cc'
              ? `cc_${node.id.replace(/^cc_/, '')}`
              : node.id,
            inherited,
          );
        }
        if (node.kind !== 'condition_split' && node.kind !== 'parallel_split') continue;
        for (const branch of node.branches ?? []) {
          const kind = node.kind === 'parallel_split' ? 'parallel' : 'condition';
          visit(branch.branches ?? [], [
            ...inherited,
            { splitNodeId: node.id, branchNodeId: branch.id, kind },
          ]);
        }
      }
    };
    visit(nodes, []);
    return result;
  }

  private emptyCase(
    key: string,
    maxSteps: number,
    errors: Array<{ code: string; path: string; message: string }>,
    status: FlowSimulationCase['status'],
  ): FlowSimulationCase {
    return {
      key,
      status,
      stages: [],
      parallelGroups: [],
      conditions: [],
      assumptions: [],
      errors,
      budget: { maxSteps, usedSteps: 0, remainingStageIds: [] },
    };
  }
}
