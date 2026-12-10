import { Inject, Injectable } from '@nestjs/common';
import AjvModule from 'ajv';
import addFormatsModule from 'ajv-formats';
import { and, eq, inArray } from 'drizzle-orm';
import { DB_CONTEXT } from '../db/context.js';
import type { DatabaseContext } from '../db/database.js';
import { departments, userGroupMembers, userGroups, users } from '../db/schema.js';
import {
  validateTemplateDesign,
  type DesignValidationIssue,
} from '../shared/workflow-validation/index.js';
import {
  FlowDefinitionV2Schema,
  type FlowDefinitionV2,
  type FlowNodeV2,
} from '../workflow/flow-model.js';
import { assertSafeBpmnXml } from '../workflow/bpmn-workflow.adapter.js';
import {
  compileFlowV2ToBpmn,
  type CompiledFlowV2Result,
} from '../workflow/flow-compiler-v2.js';

export interface TemplateValidationInput {
  formSchema: unknown;
  uiSchema?: unknown;
  flowDefinition: unknown;
}

export interface TemplateValidationWarning {
  code: string;
  path: string;
  message: string;
}

export interface TemplateValidationReport {
  valid: boolean;
  canPublish: boolean;
  errors: DesignValidationIssue[];
  warnings: TemplateValidationWarning[];
}

export interface TemplateValidationCompilation {
  report: TemplateValidationReport;
  compiled?: CompiledFlowV2Result;
  flowDefinition?: FlowDefinitionV2;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function flattenNodes(nodes: FlowNodeV2[]): FlowNodeV2[] {
  const result: FlowNodeV2[] = [];
  const stack = [...nodes];
  while (stack.length) {
    const node = stack.pop()!;
    result.push(node);
    if (node.branches) stack.push(...node.branches);
  }
  return result;
}

@Injectable()
export class TemplateValidationService {
  private readonly ajv: InstanceType<typeof AjvModule.default>;

  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext) {
    const AjvCtor =
      (AjvModule as unknown as { default: typeof AjvModule.default }).default ??
      AjvModule;
    const addFormats =
      (addFormatsModule as unknown as { default: typeof addFormatsModule.default })
        .default ?? addFormatsModule;
    // Validation must not mutate a caller's draft (for example by applying schema defaults).
    this.ajv = new AjvCtor({ allErrors: true, strict: false });
    this.ajv.addKeyword('x-oa');
    addFormats(this.ajv);
  }

  async validate(input: TemplateValidationInput): Promise<TemplateValidationReport> {
    return (await this.validateAndCompile(input)).report;
  }

  async validateAndCompile(
    input: TemplateValidationInput,
  ): Promise<TemplateValidationCompilation> {
    const errors = validateTemplateDesign(input);
    const warnings: TemplateValidationWarning[] = [];
    this.validateJsonSchema(input.formSchema, errors);

    const parsedFlow = FlowDefinitionV2Schema.safeParse(input.flowDefinition);
    if (!parsedFlow.success) {
      // The shared checker reports paths and Zod details; do not compile untrusted input.
      return this.result(errors, warnings);
    }

    this.validateResources(parsedFlow.data, errors, warnings);
    if (errors.length > 0) return this.result(errors, warnings, parsedFlow.data);

    try {
      const compiled = compileFlowV2ToBpmn(parsedFlow.data);
      await assertSafeBpmnXml(compiled.bpmnXml);
      return {
        report: { valid: true, canPublish: true, errors, warnings },
        compiled,
        flowDefinition: parsedFlow.data,
      };
    } catch (error) {
      errors.push({
        code: 'WORKFLOW_COMPILE_FAILED',
        path: 'flowDefinition',
        message: error instanceof Error ? error.message : String(error),
      });
      return this.result(errors, warnings, parsedFlow.data);
    }
  }

  validateFormData(
    formSchema: Record<string, unknown>,
    formData: Record<string, unknown>,
    path = 'formData',
  ): DesignValidationIssue[] {
    const errors: DesignValidationIssue[] = [];
    try {
      const validate = this.ajv.compile(formSchema);
      if (!validate(formData)) {
        for (const issue of validate.errors ?? []) {
          errors.push({
            code: 'FORM_DATA_INVALID',
            path: `${path}${issue.instancePath || ''}`,
            message: issue.message ?? '表单样例不符合 JSON Schema。',
          });
        }
      }
    } catch (error) {
      errors.push({
        code: 'FORM_SCHEMA_INVALID',
        path: 'formSchema',
        message: error instanceof Error ? error.message : '表单 Schema 无法编译。',
      });
    }
    return errors;
  }

  private result(
    errors: DesignValidationIssue[],
    warnings: TemplateValidationWarning[],
    flowDefinition?: FlowDefinitionV2,
  ): TemplateValidationCompilation {
    return {
      report: {
        valid: errors.length === 0,
        canPublish: errors.length === 0,
        errors,
        warnings,
      },
      ...(flowDefinition ? { flowDefinition } : {}),
    };
  }

  private validateJsonSchema(formSchema: unknown, errors: DesignValidationIssue[]): void {
    if (!isRecord(formSchema)) return;
    try {
      if (!this.ajv.validateSchema(formSchema)) {
        for (const issue of this.ajv.errors ?? []) {
          errors.push({
            code: 'FORM_SCHEMA_INVALID',
            path: `formSchema${issue.instancePath || ''}`,
            message: issue.message ?? 'JSON Schema 无效。',
          });
        }
        return;
      }
      this.ajv.compile(formSchema);
    } catch (error) {
      errors.push({
        code: 'FORM_SCHEMA_INVALID',
        path: 'formSchema',
        message: error instanceof Error ? error.message : 'JSON Schema 编译失败。',
      });
    }
  }

  /** 发布写事务内复查目录事实，封闭异步编译期间停用/删除资源的窗口。 */
  validateCurrentResources(flow: FlowDefinitionV2): TemplateValidationReport {
    const errors: DesignValidationIssue[] = [];
    const warnings: TemplateValidationWarning[] = [];
    this.validateResources(flow, errors, warnings);
    return {
      valid: errors.length === 0,
      canPublish: errors.length === 0,
      errors,
      warnings,
    };
  }

  private validateResources(
    flow: FlowDefinitionV2,
    errors: DesignValidationIssue[],
    warnings: TemplateValidationWarning[],
  ): void {
    const nodes = flattenNodes(flow.nodes);
    const userIds = new Set<string>();
    const groupIds = new Set<string>();
    const roles = new Set<string>();
    nodes.forEach((node) => {
      node.data.assigneeIds?.forEach((id) => userIds.add(id));
      if (node.data.fallbackUserId) userIds.add(node.data.fallbackUserId);
      node.data.assigneeGroupIds?.forEach((id) => groupIds.add(id));
      if (node.data.assigneeType === 'role' && node.data.assigneeRole)
        roles.add(node.data.assigneeRole);
    });

    const activeUsers = userIds.size
      ? this.dbCtx.db
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              inArray(users.id, [...userIds]),
              eq(users.isActive, 1),
              eq(users.platformActive, 1),
            ),
          )
          .all()
      : [];
    const activeUserSet = new Set(activeUsers.map((user) => user.id));
    for (const id of userIds) {
      if (!activeUserSet.has(id))
        errors.push({
          code: 'USER_RESOURCE_NOT_FOUND',
          path: 'flowDefinition',
          message: `成员「${id}」不存在或已停用。`,
        });
    }

    const groups = groupIds.size
      ? this.dbCtx.db
          .select({ id: userGroups.id })
          .from(userGroups)
          .where(inArray(userGroups.id, [...groupIds]))
          .all()
      : [];
    const knownGroups = new Set(groups.map((group) => group.id));
    const populatedGroups = new Set(
      groupIds.size
        ? this.dbCtx.db
            .select({ groupId: userGroupMembers.groupId })
            .from(userGroupMembers)
            .innerJoin(users, eq(userGroupMembers.userId, users.id))
            .where(
              and(
                inArray(userGroupMembers.groupId, [...groupIds]),
                eq(users.isActive, 1),
                eq(users.platformActive, 1),
              ),
            )
            .groupBy(userGroupMembers.groupId)
            .all()
            .map((row) => row.groupId)
        : [],
    );
    for (const id of groupIds) {
      if (!knownGroups.has(id))
        errors.push({
          code: 'USER_GROUP_RESOURCE_NOT_FOUND',
          path: 'flowDefinition',
          message: `用户组「${id}」不存在。`,
        });
      else if (!populatedGroups.has(id))
        warnings.push({
          code: 'USER_GROUP_EMPTY',
          path: 'flowDefinition',
          message: `用户组「${id}」当前没有有效成员，运行时将使用空审批人策略。`,
        });
    }

    for (const role of roles) {
      const member = this.dbCtx.db
        .select({ id: users.id })
        .from(users)
        .where(
          and(eq(users.role, role), eq(users.isActive, 1), eq(users.platformActive, 1)),
        )
        .get();
      if (!member)
        errors.push({
          code: 'ROLE_RESOURCE_NOT_FOUND',
          path: 'flowDefinition',
          message: `角色「${role}」下没有有效成员。`,
        });
    }

    const deptHeads = this.dbCtx.db
      .select({ id: departments.id, headUserId: departments.headUserId })
      .from(departments)
      .all();
    if (
      nodes.some((node) => node.data.assigneeType === 'dept_head') &&
      !deptHeads.some((dept) => dept.headUserId)
    ) {
      warnings.push({
        code: 'DEPARTMENT_HEADS_UNCONFIGURED',
        path: 'flowDefinition',
        message: '当前没有配置部门负责人；模拟结果依赖发起人的部门归属。',
      });
    }
  }
}
