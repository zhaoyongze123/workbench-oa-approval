import { z } from 'zod';
import type { ActionDefinitions } from './action-definition.js';

export const attachmentSearchSchema = z.object({
  instanceId: z.string().min(1).max(100).optional(),
  limit: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().min(0).max(1000000).default(0),
}).strict();

export const attachmentActionDefinitions = {
  'oa.attachment.search': {
    summary: '分页查询本人上传或指定本人可访问审批单的授权附件元数据',
    input: attachmentSearchSchema,
    output: z.object({
      items: z.array(z.object({
        id: z.string(), instanceId: z.string().nullable(), name: z.string(),
        size: z.number().int().nonnegative(), type: z.string(), createdAt: z.string(),
      })),
      total: z.number().int().nonnegative(), limit: z.number().int(), offset: z.number().int(),
      nextOffset: z.number().int().nonnegative().nullable(),
    }),
    responseCode: 200,
  },
} satisfies ActionDefinitions;
