import { z } from 'zod';
import type { ActionDefinitions } from './action-definition.js';

export const analyticsQuerySchema = z.object({
  from: z.string().datetime(),
  to: z.string().datetime(),
  templateId: z.string().min(1).max(100).optional(),
  metricField: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/).max(100).optional(),
  groupBy: z.enum(['overview', 'day', 'week', 'month', 'template']).default('overview'),
  limit: z.number().int().min(1).max(100).default(20),
}).strict().superRefine((value, ctx) => {
  const span = Date.parse(value.to) - Date.parse(value.from);
  if (!Number.isFinite(span) || span < 0 || span > 366 * 86400000) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: '时间范围必须有效且不超过366天' });
  }
  if (value.metricField && !value.templateId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templateId'], message: '业务字段统计必须指定模板' });
  }
});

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

export const analyticsActionDefinitions = {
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
      groupBy: z.enum(['overview', 'day', 'week', 'month', 'template']),
      groups: z.array(z.union([trend, template])),
      truncated: z.boolean(),
      limit: count,
    }),
    responseCode: 200,
  },
} satisfies ActionDefinitions;
