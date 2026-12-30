import { z } from 'zod';
import type { ActionDefinitions } from './action-definition.js';
import {
  saveDraftSchema,
  patchDraftSchema,
  validateDraftSchema,
  simulateDraftSchema,
  configureTemplateSchema,
  diffDraftSchema,
  publishDraftSchema,
  restoreDraftSchema,
  duplicateDraftSchema,
  deleteDraftSchema,
  templateVersionsSchema,
} from '../approval/template-design.schemas.js';
import { capabilitiesQuerySchema } from '../approval/template-design-capabilities.service.js';
const id = z.string();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const issue = z.object({
  code: z.string(),
  path: z.string(),
  message: z.string(),
  suggestion: z.string().optional(),
});
const validation = z.object({
  valid: z.boolean(),
  canPublish: z.boolean(),
  errors: z.array(issue),
  warnings: z.array(issue),
});
const saveResult = z.object({
  templateId: id,
  lockVersion: z.number().int(),
  definitionDigest: digest,
  validation,
});
const validationResult = validation.extend({
  definitionDigest: digest,
  templateId: id.optional(),
  lockVersion: z.number().int().optional(),
  publishConfirmationDigest: digest.optional(),
});
const branch = z.object({
  splitNodeId: id,
  branchNodeId: id,
  kind: z.enum(['parallel', 'condition']),
});
const simulationResult = z.object({
  definitionDigest: digest,
  valid: z.boolean(),
  canPublish: z.boolean(),
  validation,
  cases: z.array(
    z.object({
      key: id,
      status: z.enum(['completed', 'truncated', 'failed', 'unresolved']),
      stages: z.array(
        z.object({
          id,
          name: z.string(),
          kind: z.enum(['approval', 'handling', 'cc']),
          mode: z.enum(['all', 'any', 'sequential']).optional(),
          assigneeIds: z.array(id),
          branchPath: z.array(branch),
          autoPassedReason: z.string().optional(),
          unresolved: z.boolean().optional(),
        }),
      ),
      parallelGroups: z.array(
        z.object({
          splitNodeId: id,
          joinNodeId: id,
          branchNodeIds: z.array(id),
          stageIds: z.array(id),
        }),
      ),
      conditions: z.array(z.record(z.unknown())),
      assumptions: z.array(z.string()),
      errors: z.array(issue),
      budget: z.object({
        maxSteps: z.number().int(),
        usedSteps: z.number().int(),
        remainingStageIds: z.array(id),
      }),
    }),
  ),
});
const diffResult = z.object({
  templateId: id,
  lockVersion: z.number().int(),
  beforeDigest: digest,
  afterDigest: digest,
  operations: z.array(
    z.object({
      op: z.enum(['add', 'remove', 'replace', 'test', 'move', 'copy']),
      path: z.string(),
      value: z.unknown().optional(),
      from: z.string().optional(),
    }),
  ),
  validation,
  restoreConfirmationDigest: digest.optional(),
  restoreMode: z.enum(['full', 'form-only']).optional(),
  launchPolicyRestored: z.literal(false).optional(),
});
const publishResult = z.object({
  templateId: id,
  versionId: id,
  versionNo: z.number().int(),
  lockVersion: z.number().int(),
  definitionDigest: digest,
});
const restoreResult = saveResult.extend({
  restoreMode: z.enum(['full', 'form-only']),
  launchPolicyRestored: z.literal(false),
});
export const templateDesignActionDefinitions: ActionDefinitions = {
  'oa.template.save-draft': {
    summary: '保存完整模板草稿',
    input: saveDraftSchema,
    output: saveResult,
    responseCode: 200,
  },
  'oa.template.patch': {
    summary: '按RFC6902原子修改草稿',
    input: patchDraftSchema,
    output: saveResult,
    responseCode: 200,
  },
  'oa.template.validate': {
    summary: '校验模板设计并生成发布确认摘要',
    input: validateDraftSchema,
    output: validationResult,
    responseCode: 200,
  },
  'oa.template.simulate': {
    summary: '无副作用模拟草稿样例',
    input: simulateDraftSchema,
    output: simulationResult,
    responseCode: 200,
  },
  'oa.template.diff': {
    summary: '比较草稿修改或历史设计快照',
    input: diffDraftSchema,
    output: diffResult,
    responseCode: 200,
  },
  'oa.template.publish': {
    summary: '发布绑定读取版本和内容摘要的草稿',
    input: publishDraftSchema,
    output: publishResult,
    responseCode: 200,
  },
  'oa.template.restore': {
    summary: '按确认的历史差异恢复草稿',
    input: restoreDraftSchema,
    output: restoreResult,
    responseCode: 200,
  },
  'oa.template.duplicate': {
    summary: '以稳定code复制模板设计',
    input: duplicateDraftSchema,
    output: saveResult,
    responseCode: 200,
  },
  'oa.template.delete-draft': {
    summary: '安全清理从未发布且无实例引用的错误草稿',
    input: deleteDraftSchema,
    output: z.object({
      deleted: z.literal(true),
      templateId: id,
      code: z.string(),
      name: z.string(),
      deletedLockVersion: z.number().int(),
    }),
    responseCode: 200,
  },

  'oa.template.configure': {
    summary: '预览并确认模板启停或发起范围变更',
    input: configureTemplateSchema,
    responseCode: 200,
    output: z.object({
      applied: z.boolean(),
      templateId: id,
      lockVersion: z.number().int(),
      before: z.object({ enabled: z.boolean(), launchPolicy: z.record(z.unknown()) }),
      after: z.object({ enabled: z.boolean(), launchPolicy: z.record(z.unknown()) }),
      confirmedChangeDigest: digest,
    }),
  },
  'oa.template.versions': {
    summary: '分页读取模板历史版本摘要',
    input: templateVersionsSchema,
    inputLocation: 'query',
    output: z.object({
      templateId: id,
      items: z.array(
        z.object({
          id,
          versionNo: z.number().int(),
          publishedAt: z.string(),
          hasDesignSnapshot: z.boolean(),
        }),
      ),
      total: z.number().int(),
      limit: z.number().int(),
      offset: z.number().int(),
      nextOffset: z.number().int().nullable(),
    }),
  },
  'oa.template.capabilities': {
    summary: '读取实际设计器能力及可选模型契约',
    input: capabilitiesQuerySchema,
    inputLocation: 'query',
    output: z.object({
      schemaVersion: z.literal(2),
      existingCategories: z.array(z.string()),
      namingGuide: z.object({
        getSections: z.array(z.string()),
        definitionFields: z.array(z.string()),
        patchPathPrefixes: z.array(z.string()),
      }),
      controls: z.array(
        z.object({
          type: z.string(),
          label: z.string(),
          category: z.string(),
          deprecated: z.boolean().optional(),
        }),
      ),
      rules: z.object({
        operators: z.array(z.string()),
        actions: z.array(z.string()),
        hiddenValuePolicies: z.array(z.string()),
      }),
      flow: z.object({
        nodeKinds: z.array(z.string()),
        assigneeStrategies: z.array(z.string()),
        approvalModes: z.array(z.string()),
      }),
      limits: z.object({
        nodes: z.number(),
        depth: z.number(),
        scenarios: z.number(),
        patchOperations: z.number(),
        simulationSteps: z.number(),
      }),
      constraints: z.array(z.string()),
      models: z.record(z.unknown()).optional(),
    }),
  },
};
