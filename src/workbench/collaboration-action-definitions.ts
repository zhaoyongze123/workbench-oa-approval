import { z } from 'zod';
import type { ActionDefinitions } from './action-definition.js';
import { approvalPreviewActionSchema, notificationMarkReadSchema, notificationSearchSchema } from './action-schemas.js';

const count = z.number().int().nonnegative();

export const collaborationActionDefinitions = {
  'oa.notification.search': {
    summary: '分页读取本人可见站内信',
    input: notificationSearchSchema,
    output: z.object({
      items: z.array(z.object({
        id: z.string(),
        instanceId: z.string(),
        type: z.string(),
        title: z.string(),
        content: z.string(),
        isRead: z.boolean(),
        createdAt: z.string(),
      })),
      total: count, unreadCount: count, limit: count, offset: count, nextOffset: count.nullable(),
    }),
    responseCode: 200,
  },
  'oa.notification.mark-read': {
    summary: '原子标记本人指定或全部可见消息为已读',
    input: notificationMarkReadSchema,
    output: z.object({ ok: z.literal(true), updatedCount: count }),
    responseCode: 200,
  },
  'oa.approval.preview': {
    summary: '发起前无副作用预测审批路径',
    input: approvalPreviewActionSchema,
    output: z.object({
      stages: z.array(z.object({
        id: z.string(), name: z.string(),
        kind: z.enum(['approval', 'handling', 'cc']),
        mode: z.enum(['all', 'any', 'sequential']).optional(),
        assigneeIds: z.array(z.string()),
        autoPassedReason: z.string().optional(),
        unresolved: z.boolean().optional(),
      })),
      status: z.enum(['complete', 'truncated', 'not_simulated']),
      truncated: z.boolean(),
      hasUnresolvedApprovers: z.boolean(),
      assumption: z.literal('all_approved'),
    }),
    responseCode: 200,
  },
} satisfies ActionDefinitions;
