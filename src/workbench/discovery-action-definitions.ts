import { z } from 'zod';
import type { ActionDefinitions } from './action-definition.js';
import { DirectorySearchSchema } from '../users/directory.schemas.js';
import {
  TemplateGetSchema,
  TemplateSearchSchema,
} from '../approval/template-query.schemas.js';

const nullableText = z.string().nullable();
const pageSchema = {
  total: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative().nullable(),
};

const personCandidateSchema = z.object({
  id: z.string(),
  name: z.string(),
  departmentId: nullableText,
  departmentName: nullableText,
  managerId: nullableText,
});
const departmentCandidateSchema = z.object({
  id: z.string(),
  name: z.string(),
  parentId: nullableText,
  parentName: nullableText,
  headUserId: nullableText,
});
const groupCandidateSchema = z.object({ id: z.string(), name: z.string() });

const directoryResultSchema = z.discriminatedUnion('kind', [
  z.object({
    index: z.number().int().nonnegative(),
    kind: z.literal('person'),
    items: z.array(personCandidateSchema),
    ...pageSchema,
  }),
  z.object({
    index: z.number().int().nonnegative(),
    kind: z.literal('department'),
    items: z.array(departmentCandidateSchema),
    ...pageSchema,
  }),
  z.object({
    index: z.number().int().nonnegative(),
    kind: z.literal('user_group'),
    items: z.array(groupCandidateSchema),
    ...pageSchema,
  }),
]);

const directoryOutputSchema = z.object({ results: z.array(directoryResultSchema) });

const templateSummarySchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string(),
  category: z.string(),
  status: z.enum(['draft', 'published']),
  enabled: z.boolean(),
  versionNo: z.number().int().nullable(),
  latestVersionNo: z.number().int().optional(),
  lockVersion: z.number().int().optional(),
});
const templateSearchOutputSchema = z.object({
  items: z.array(templateSummarySchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().min(1).max(100),
  offset: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative().nullable(),
});

const launchPolicySchema = z.object({
  mode: z.enum(['all', 'restricted']),
  allowedUserIds: z.array(z.string()).optional(),
  allowedGroupIds: z.array(z.string()).optional(),
});
const sectionValueSchema = z.record(z.unknown());
const sectionAvailabilitySchema = z.object({
  available: z.boolean(),
  reason: z.string().optional(),
  source: z.string().optional(),
  value: z.union([sectionValueSchema, launchPolicySchema]).optional(),
});
const templateMetadataSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string(),
  category: z.string(),
  status: z.enum(['draft', 'published']),
  enabled: z.boolean(),
  latestVersionNo: z.number().int().optional(),
  lockVersion: z.number().int().optional(),
  versionId: z.string().optional(),
  versionNo: z.number().int().optional(),
  publishedAt: z.string().optional(),
  metadataSource: z.enum(['design_snapshot', 'current-template']).optional(),
});
const templateGetOutputSchema = z.object({
  templateId: z.string(),
  view: z.enum(['draft', 'published', 'version']),
  version: z.object({ id: z.string(), versionNo: z.number().int() }).optional(),
  sections: z.object({
    metadata: templateMetadataSchema.optional(),
    form: z.union([sectionValueSchema, sectionAvailabilitySchema]).optional(),
    ui: z.union([sectionValueSchema, sectionAvailabilitySchema]).optional(),
    flow: z.union([sectionValueSchema, sectionAvailabilitySchema]).optional(),
    launchPolicy: sectionAvailabilitySchema.optional(),
  }),
});

export const capabilitiesOverviewQuerySchema = z
  .object({
    domain: z
      .enum([
        'approval-operations',
        'template-design',
        'business-analysis',
        'account-administration',
        'system-administration',
      ])
      .optional()
      .describe('可选，按业务域过滤能力列表'),
  })
  .strict();

const capabilitiesOverviewOutputSchema = z.object({
  actor: z.object({
    userId: z.string(),
    displayName: z.string(),
    role: z.enum(['admin', 'member']),
  }),
  scopeNote: z.string(),
  totalActions: z.number().int().nonnegative(),
  domains: z.array(
    z.object({
      domain: z.string(),
      skillKey: z.string(),
      summary: z.string(),
      actions: z.array(
        z.object({
          id: z.string(),
          method: z.string(),
          scope: z.string().nullable(),
          allowed: z.boolean(),
        }),
      ),
    }),
  ),
  workflows: z.array(
    z.object({
      goal: z.string(),
      steps: z.array(z.string()),
    }),
  ),
});

export const discoveryActionDefinitions = {
  'oa.capabilities': {
    summary: '一次获取OA全部业务域能力总览、OA内部角色可用性、所需scope与推荐调用链（平台scope授权由Workbench网关按单次Action校验）',
    input: capabilitiesOverviewQuerySchema,
    inputLocation: 'query',
    output: capabilitiesOverviewOutputSchema,
    responseCode: 200,
  },
  'oa.directory.search': {
    summary: '按条件批量查找有效人员、部门和用户组',
    input: DirectorySearchSchema,
    inputLocation: 'body',
    output: directoryOutputSchema,
    responseCode: 200,
  },
  'oa.template.search': {
    summary: '搜索本人可发起的模板或管理员可查看的模板摘要',
    input: TemplateSearchSchema,
    inputLocation: 'query',
    output: templateSearchOutputSchema,
    responseCode: 200,
  },
  'oa.template.get': {
    summary: '按权限读取指定模板和配置分区',
    input: TemplateGetSchema,
    inputLocation: 'body',
    output: templateGetOutputSchema,
    responseCode: 200,
  },
} satisfies ActionDefinitions;
