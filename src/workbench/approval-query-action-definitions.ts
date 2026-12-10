import { z } from 'zod';
import type { ActionDefinitions } from './action-definition.js';
import { searchApprovalActionSchema, searchTaskActionSchema } from './action-schemas.js';

const page = {
  total: z.number().int().nonnegative(),
  limit: z.number().int().min(1).max(100),
  offset: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative().nullable(),
};

export const approvalQueryActionDefinitions = {
  'oa.approval.search': {
    summary: '按本人权限分页查询审批摘要',
    input: searchApprovalActionSchema,
    output: z.object({
      ...page,
      items: z.array(z.object({
        id: z.string(),
        templateId: z.string(),
        templateVersionId: z.string(),
        requesterId: z.string(),
        status: z.string(),
        currentStageId: z.string().nullable(),
        lockVersion: z.number().int(),
        createdAt: z.string(),
        updatedAt: z.string(),
      })),
    }),
    responseCode: 200,
  },
  'oa.task.search': {
    summary: '分页查询本人待办任务，可指定审批单',
    input: searchTaskActionSchema,
    output: z.object({
      ...page,
      items: z.array(z.object({
        id: z.string(),
        instanceId: z.string(),
        stageId: z.string(),
        taskType: z.string(),
        status: z.string(),
        dueAt: z.string().nullable(),
        createdAt: z.string(),
      })),
    }),
    responseCode: 200,
  },
} satisfies ActionDefinitions;
