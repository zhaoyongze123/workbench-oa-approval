import { z } from 'zod';
import { settingsSchemas, writableSettingsCategorySchema } from '../settings/settings-schema.js';
import type { ActionDefinitions } from './action-definition.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.number().int().nonnegative();
const noInput = z.object({}).strict();
const settingsSnapshot = z.object({
  settings: z.object(settingsSchemas),
  digests: z.record(digest),
  writableCategories: z.array(writableSettingsCategorySchema),
});

export const settingsUpdateActionSchema = z.object({
  mode: z.enum(['plan', 'confirm']),
  category: writableSettingsCategorySchema,
  patch: z.record(z.unknown()),
  expectedDigest: digest.optional(),
  confirmedChangeDigest: digest.optional(),
}).strict().superRefine((value, ctx) => {
  if (value.mode === 'confirm' && (!value.expectedDigest || !value.confirmedChangeDigest)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: '确认需要读取摘要和已确认变更摘要' });
  }
  if (value.mode === 'plan' && (value.expectedDigest || value.confirmedChangeDigest)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: '计划阶段不得携带确认参数' });
  }
});

export const auditSearchActionSchema = z.object({
  confirmationDigest: digest.optional(),
  targetType: z.string().trim().min(1).max(100).optional(),
  targetId: z.string().min(1).max(100).optional(),
  actorId: z.string().min(1).max(100).optional(),
  action: z.string().min(1).max(100).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().min(0).max(1000000).default(0),
}).strict().superRefine((value, ctx) => {
  if (value.from && value.to && Date.parse(value.from) > Date.parse(value.to)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: '结束时间不得早于开始时间' });
  }
});

export const systemActionDefinitions = {
  'oa.settings.get': {
    summary: '读取白名单配置、内容摘要和可修改分类',
    input: noInput, inputLocation: 'query', output: settingsSnapshot,
  },
  'oa.settings.update': {
    summary: '计划或确认执行白名单系统配置修改',
    input: settingsUpdateActionSchema,
    output: z.union([
      z.object({
        mode: z.literal('plan'), category: writableSettingsCategorySchema,
        before: z.record(z.unknown()), after: z.record(z.unknown()), patch: z.record(z.unknown()),
        expectedDigest: digest, changeDigest: digest, changedKeys: z.array(z.string()),
      }),
      settingsSnapshot.extend({ mode: z.literal('confirm'), changedKeys: z.array(z.string()) }),
    ]),
    responseCode: 200,
  },
  'oa.audit.search': {
    summary: '分页读取授权审计事件元信息，不返回任意变更快照',
    input: auditSearchActionSchema,
    output: z.object({
      items: z.array(z.object({
        id: z.string(), actorId: z.string(), actorName: z.string().nullable(),
        targetType: z.string(), targetId: z.string(), action: z.string(), createdAt: z.string(),
      })),
      total: count, limit: count, offset: count, nextOffset: count.nullable(),
    }),
    responseCode: 200,
  },
  'oa.system.status': {
    summary: '读取本地服务及数据库状态，不代表平台连通性',
    input: noInput, inputLocation: 'query',
    output: z.object({
      localDatabaseReadable: z.literal(true), version: z.string(), uptimeSeconds: count,
      counts: z.object({ users: count, templates: count, instances: count, attachments: count }),
      lastSyncedAt: z.string().nullable(), configuredScopes: z.array(z.string()),
      platformConnectivity: z.literal('not_checked'),
    }),
  },
} satisfies ActionDefinitions;
