import { z } from 'zod';
import type { ActionDefinitions } from './action-definition.js';

const queryShape = {
  from: z
    .string()
    .datetime({ offset: true })
    .describe('ISO 8601 开始时间，支持 Z 或 +08:00 偏移，例如 2026-12-01T00:00:00+08:00'),
  to: z
    .string()
    .datetime({ offset: true })
    .describe('ISO 8601 结束时间，支持 Z 或 +08:00 偏移，例如 2026-12-16T23:59:59+08:00'),
  templateId: z.string().min(1).max(100).optional(),
  metricField: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/).max(100).optional(),
  groupBy: z.enum(['overview', 'day', 'week', 'month', 'template', 'user', 'stage']).default('overview'),
  limit: z.number().int().min(1).max(100).default(20),
};
const validatePeriod = (value: { from: string; to: string; templateId?: string; metricField?: string }, ctx: z.RefinementCtx) => {
  const span = Date.parse(value.to) - Date.parse(value.from);
  if (!Number.isFinite(span) || span < 0 || span > 366 * 86400000) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: '时间范围必须有效且不超过366天' });
  }
  if (value.metricField && !value.templateId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templateId'], message: '业务字段统计必须指定模板' });
  }
};
export const analyticsQuerySchema = z.object(queryShape).strict().superRefine(validatePeriod);
export const analyticsCapabilitiesSchema = z.object({ templateId: z.string().min(1).max(100).optional() }).strict();
export const analyticsExportSchema = z.object({ ...queryShape, format: z.enum(['json', 'csv']).default('json') }).strict().superRefine(validatePeriod);

const count = z.number().int().nonnegative();
const overview = z.object({
  total: count, completed: count, approved: count, rejected: count, pending: count, withdrawn: count,
  completionRate: z.number(), approvalRate: z.number(),
  avgDurationHours: z.number(), medianDurationHours: z.number(), p95DurationHours: z.number(),
  overduePendingCount: count, totalReminders: count, webCount: count, gatewayCount: count,
});
const trend = z.object({ bucket: z.string(), total: count, approved: count, rejected: count, pending: count });
const template = z.object({
  templateId: z.string(), code: z.string(), name: z.string(), total: count, completed: count,
  approved: count, rejected: count, completionRate: z.number(), rejectionRate: z.number(),
});

const taskMetrics = z.object({ handledCount: count, pendingCount: count, durationSampleCount: count, avgHandleHours: z.number() });
const user = taskMetrics.extend({ userId: z.string(), displayName: z.string(), initiatedCount: count });
const stage = taskMetrics.extend({ templateId: z.string(), templateVersionId: z.string(), stageId: z.string() });

export const analyticsActionDefinitions = {
  'oa.analytics.capabilities': {
    summary: '统计口径、维度和指定模板可统计数值字段',
    input: analyticsCapabilitiesSchema,
    output: z.object({ timezone: z.literal('UTC'), cohort: z.literal('instance_created_at'), maxDays: count, maxGroups: count,
      groupBy: z.array(z.string()), metrics: z.array(z.object({ key: z.string(), unit: z.string(), definition: z.string() })),
      templateId: z.string().nullable(), numericFields: z.array(z.object({ key: z.string(), title: z.string() })), fieldsTruncated: z.boolean(),
      reportFormats: z.array(z.string()), platformFileHandoff: z.literal('not_available') }),
    responseCode: 200,
  },
  'oa.analytics.export': {
    summary: '生成不含原始表单的有界聚合报告（内联JSON或CSV）',
    input: analyticsExportSchema,
    output: z.object({ filename: z.string(), mimeType: z.string(), content: z.string(), bytes: count, truncated: z.literal(false), delivery: z.literal('inline') }),
    responseCode: 200,
  },
  'oa.analytics.query': {
    summary: '按审批发起时间进行授权的有界业务统计',
    input: analyticsQuerySchema,
    output: z.object({
      period: z.object({ from: z.string(), to: z.string(), timezone: z.literal('UTC'), cohort: z.literal('instance_created_at') }),
      overview,
      durationSampleCount: count,
      durationExcludedCount: count,
      businessMetric: z.object({
        templateId: z.string(), fieldKey: z.string(), count, sum: z.number(), avg: z.number(), max: z.number(),
      }).nullable(),
      groupBy: z.enum(['overview', 'day', 'week', 'month', 'template', 'user', 'stage']),
      groups: z.array(z.union([trend, template, user, stage])),
      truncated: z.boolean(),
      limit: count,
    }),
    responseCode: 200,
  },
} satisfies ActionDefinitions;
