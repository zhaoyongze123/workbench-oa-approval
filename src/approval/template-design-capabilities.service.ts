import { ForbiddenException, Inject, Injectable, Optional } from '@nestjs/common';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { DatabaseContext } from '../db/database.js';
import { approvalTemplates } from '../db/schema.js';
import { CONTROL_CATALOG } from '../shared/form-design-capabilities.js';
import {
  CONDITION_OPERATORS,
  FORM_RULE_ACTIONS,
  HIDDEN_POLICIES,
} from '../shared/workflow-validation/index.js';
import { FlowDefinitionV2Schema } from '../workflow/flow-model.js';
import { DB_CONTEXT } from './template.service.js';
import { templateDefinitionSchema } from './template-design.schemas.js';
import type { DesignActor } from './template-design.service.js';

export const capabilitiesQuerySchema = z
  .object({ includeModels: z.enum(['true', 'false']).default('false') })
  .strict();
@Injectable()
export class TemplateDesignCapabilitiesService {
  constructor(
    @Optional() @Inject(DB_CONTEXT) private readonly dbCtx?: DatabaseContext,
  ) {}

  private listCategories(): string[] {
    const defaults = ['通用', '人事行政', '财务采购'];
    if (!this.dbCtx) return defaults;
    const rows = this.dbCtx.db
      .selectDistinct({ category: approvalTemplates.category })
      .from(approvalTemplates)
      .all();
    const merged = new Set(defaults);
    for (const row of rows) {
      const cat = row.category?.trim();
      if (cat) merged.add(cat);
    }
    return [...merged];
  }

  get(actor: DesignActor, raw: unknown) {
    if (actor.role !== 'admin')
      throw new ForbiddenException('仅OA管理员可以读取设计能力');
    const input = capabilitiesQuerySchema.parse(raw);
    return {
      schemaVersion: 2 as const,
      existingCategories: this.listCategories(),
      namingGuide: {
        getSections: ['metadata', 'form', 'ui', 'flow', 'launchPolicy'],
        definitionFields: ['code', 'name', 'description', 'category', 'formSchema', 'uiSchema', 'flowDefinition'],
        patchPathPrefixes: ['/name', '/description', '/category', '/formSchema', '/uiSchema', '/flowDefinition'],
      },
      controls: CONTROL_CATALOG.map(({ type, label, category, deprecated }) => ({
        type,
        label,
        category,
        ...(deprecated ? { deprecated } : {}),
      })),
      rules: {
        operators: [...CONDITION_OPERATORS],
        actions: [...FORM_RULE_ACTIONS],
        hiddenValuePolicies: [...HIDDEN_POLICIES],
      },
      flow: {
        nodeKinds: [
          'start',
          'approval',
          'cc',
          'handling',
          'condition_split',
          'condition_branch',
          'parallel_split',
          'parallel_branch',
          'end',
        ],
        assigneeStrategies: [
          'users',
          'user_group',
          'manager',
          'multi_manager',
          'role',
          'dept_head',
          'form_user',
          'self_select',
        ],
        approvalModes: ['all', 'any', 'sequential'],
      },
      limits: {
        nodes: 100,
        depth: 20,
        scenarios: 20,
        patchOperations: 100,
        simulationSteps: 100,
      },
      constraints: [
        '新设计仅支持schemaVersion=2；历史V1可查询，不自动转换',
        '条件分支恰有一个空条件默认分支；conditionFeel为执行事实源',
        '发布需本地管理员身份、发布Scope、读取版本和本次校验的内容摘要',
        '完整保存是替换操作；局部修改使用RFC6902，不支持原型属性、move及copy',
        '历史快照缺失时仅可显式恢复表单，发起范围与生效状态须独立管理',
        '模拟按假定同意推进，不写审批单、任务、通知或审计；不代表真实平台模型验收',
      ],
      ...(input.includeModels === 'true'
        ? {
            models: {
              templateDefinition: zodToJsonSchema(templateDefinitionSchema, {
                name: 'TemplateDefinition',
                $refStrategy: 'root',
              }),
              flowDefinition: zodToJsonSchema(FlowDefinitionV2Schema, {
                name: 'FlowDefinitionV2',
                $refStrategy: 'root',
              }),
            },
          }
        : {}),
    };
  }
}
