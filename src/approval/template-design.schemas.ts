import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { FlowDefinitionV2Schema } from '../workflow/flow-model.js';

export const templateDefinitionSchema = z
  .object({
    code: z.string().min(1).max(60),
    name: z.string().trim().min(1).max(100),
    description: z.string().max(300).default(''),
    category: z.string().max(60).default('通用'),
    formSchema: z.record(z.unknown()),
    uiSchema: z.record(z.unknown()).default({}),
    flowDefinition: FlowDefinitionV2Schema,
  })
  .strict();
export type TemplateDefinition = z.infer<typeof templateDefinitionSchema>;

const id = z.string().min(1).max(128);
const lockVersion = z.number().int().nonnegative();
const draftSelectorSchema = z
  .object({ templateId: id, expectedLockVersion: lockVersion })
  .strict();
export const saveDraftSchema = z
  .object({
    templateId: id
      .optional()
      .describe('已有草稿模板ID；从零新建空白模板时请勿传此字段，更新已有草稿时与 expectedLockVersion 成对传入'),
    expectedLockVersion: lockVersion
      .optional()
      .describe('更新已有草稿时必填的读取锁版本；新建草稿时不传'),
    definition: templateDefinitionSchema.describe(
      '完整模板设计定义，包含 code、name、description、category、formSchema、uiSchema、flowDefinition（schemaVersion=2）',
    ),
    allowInvalidDraft: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.templateId === undefined) !== (value.expectedLockVersion === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '更新草稿必须同时提供模板ID和读取版本',
        path: ['expectedLockVersion'],
      });
    }
  });

const path = z
  .string()
  .min(1)
  .max(1000)
  .regex(
    /^\/(?:name|description|category|formSchema|uiSchema|flowDefinition)(?:\/|$)/,
    '只允许修改模板设计分区；ID、code、版本、生效状态和发起范围不可通过patch修改',
  )
  .describe('RFC 6902 JSON Pointer 路径，必须以 /name、/description、/category、/formSchema、/uiSchema 或 /flowDefinition 开头');
export const designPatchOperationSchema = z
  .object({
    op: z.enum(['add', 'replace', 'remove', 'test']).describe('RFC 6902 操作类型'),
    path,
    value: z.unknown().optional().describe('add/replace/test 操作的新值；remove 操作不得传此字段'),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.op === 'remove') {
      if (item.value !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['value'],
          message: 'remove操作不得提供value',
        });
      }
    } else if (item.value === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: '此操作必须提供value',
      });
    }
  });
export const patchDraftSchema = draftSelectorSchema
  .extend({
    operations: z.array(designPatchOperationSchema).min(1).max(100),
    allowInvalidDraft: z.boolean().default(false),
  })
  .strict();
export const validateDraftSchema = z
  .object({
    templateId: id
      .optional()
      .describe('校验已保存草稿时传入，须与 expectedLockVersion 成对使用；与 definition 互斥'),
    expectedLockVersion: lockVersion
      .optional()
      .describe('校验已保存草稿时的读取锁版本；与 definition 互斥'),
    definition: templateDefinitionSchema
      .optional()
      .describe('校验内联模板定义时传入；与 templateId/expectedLockVersion 互斥'),
  })
  .strict()
  .superRefine((input, ctx) => {
    const stored =
      input.templateId !== undefined && input.expectedLockVersion !== undefined;
    if (
      (input.definition !== undefined) === stored ||
      (input.templateId === undefined) !== (input.expectedLockVersion === undefined)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '请选择完整内联设计definition，或同时提供templateId与expectedLockVersion，不能混用',
      });
    }
  });
export const simulateDraftSchema = z
  .object({
    templateId: id.optional(),
    expectedLockVersion: lockVersion.optional(),
    definition: templateDefinitionSchema.optional(),
    scenarios: z
      .array(
        z
          .object({
            key: z.string().min(1).max(80),
            requesterId: id.optional(),
            formData: z.record(z.unknown()),
            selectedApprovers: z.record(z.array(id).max(100)).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    maxSteps: z.number().int().min(1).max(100).default(100),
  })
  .strict()
  .superRefine((input, ctx) => {
    const stored =
      input.templateId !== undefined && input.expectedLockVersion !== undefined;
    if (
      (input.definition !== undefined) === stored ||
      (input.templateId === undefined) !== (input.expectedLockVersion === undefined)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '请选择完整内联设计，或模板ID与读取版本，不能混用',
      });
    }
    if (
      new Set(input.scenarios.map((scenario) => scenario.key)).size !==
      input.scenarios.length
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scenarios'],
        message: '样例key必须唯一',
      });
    }
  });
export const diffDraftSchema = draftSelectorSchema
  .extend({
    operations: z.array(designPatchOperationSchema).min(1).max(100).optional(),
    definition: templateDefinitionSchema.optional(),
    versionId: id.optional(),
    restoreMode: z.enum(['full', 'form-only']).default('full'),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (
      [input.operations, input.definition, input.versionId].filter(
        (item) => item !== undefined,
      ).length !== 1
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '比较目标须唯一选择operations、definition或历史versionId',
      });
    }
  });
export const publishDraftSchema = draftSelectorSchema
  .extend({
    definitionDigest: z.string().regex(/^[a-f0-9]{64}$/),
    confirmedChangeDigest: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const restoreDraftSchema = draftSelectorSchema
  .extend({
    versionId: id,
    restoreMode: z.enum(['full', 'form-only']).default('full'),
    confirmedChangeDigest: z.string().regex(/^[a-f0-9]{64}$/),
    allowInvalidDraft: z.boolean().default(false),
  })
  .strict();
export const duplicateDraftSchema = z
  .object({
    sourceTemplateId: id,
    expectedSourceLockVersion: lockVersion,
    code: z.string().min(1).max(60),
    name: z.string().trim().min(1).max(100),
  })
  .strict();
export const deleteDraftSchema = draftSelectorSchema.describe(
  '仅用于清理从未发布且无审批实例引用的错误草稿，须携带读取锁版本',
);
export const templateVersionsSchema = z
  .object({
    templateId: id,
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();

/** Zod默认剔除未知键；新设计入口必须指出被剔除的配置，防止一次保存造成语义丢失。 */
function assertNoDroppedKeys(
  raw: unknown,
  parsed: unknown,
  path = 'definition.flowDefinition',
): void {
  if (!raw || typeof raw !== 'object') return;
  if (!parsed || typeof parsed !== 'object') return;
  for (const [key, original] of Object.entries(raw)) {
    if (!Object.hasOwn(parsed, key)) {
      throw new BadRequestException({
        code: 'UNSUPPORTED_DESIGN_PROPERTY',
        message: '配置包含当前模型不支持的属性',
        errors: [
          {
            code: 'UNSUPPORTED_DESIGN_PROPERTY',
            path: `${path}.${key}`,
            message: '保存将丢失此属性，已拒绝写入',
            suggestion: '查询设计能力契约并使用已支持的属性',
          },
        ],
      });
    }
    assertNoDroppedKeys(
      original,
      (parsed as Record<string, unknown>)[key],
      `${path}.${key}`,
    );
  }
}

export function parseTemplateDefinition(raw: unknown): TemplateDefinition {
  if (
    (raw as { flowDefinition?: { schemaVersion?: number } })?.flowDefinition
      ?.schemaVersion !== 2
  )
    throw new BadRequestException({
      code: 'LEGACY_DESIGN_READ_ONLY',
      message:
        '新设计入口只接受V2；历史V1可分区查询，请通过既有Web入口维护或显式新建V2，不自动转换。',
    });
  const parsed = templateDefinitionSchema.parse(raw);
  const original = (raw as { flowDefinition?: unknown }).flowDefinition;
  assertNoDroppedKeys(original, parsed.flowDefinition);
  return parsed;
}

export const configureTemplateSchema = draftSelectorSchema
  .extend({
    enabled: z.boolean().optional(),
    launchPolicy: z
      .object({
        mode: z.enum(['all', 'restricted']),
        allowedUserIds: z.array(id).max(200).default([]),
        allowedGroupIds: z.array(id).max(200).default([]),
      })
      .strict()
      .optional(),
    confirmedChangeDigest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict()
  .refine(
    (value) => value.enabled !== undefined || value.launchPolicy !== undefined,
    '必须选择启停或发起范围变更',
  );
