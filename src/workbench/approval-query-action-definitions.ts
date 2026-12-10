import { z } from 'zod';
import type { ActionDefinitions } from './action-definition.js';
import { approvalRecoverSchema, approvalReadSchema, searchApprovalActionSchema, searchTaskActionSchema } from './action-schemas.js';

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
  'oa.approval.read': {
    summary: '按需读取审批摘要、授权表单字段、任务、评论、审计元信息、附件及后续预测',
    input: approvalReadSchema,
    output: z.object({
      ...page,
      summary: z.object({ id: z.string(), requesterId: z.string(), templateId: z.string(), templateVersionId: z.string(), status: z.string(), currentStageId: z.string().nullable(), lockVersion: z.number().int(), createdAt: z.string(), updatedAt: z.string() }),
      section: z.enum(['summary', 'form', 'tasks', 'comments', 'audit', 'attachments', 'upcoming']),
      items: z.array(z.record(z.unknown())),
      prediction: z.record(z.unknown()).optional(),
    }),
    responseCode: 200,
  },
  'oa.approval.recover': {
    summary: '查询本人写操作提交凭据与当前业务终态；未找到凭据不代表未执行',
    input: approvalRecoverSchema,
    output: z.object({ found: z.boolean(), instanceId: z.string().optional(), currentStatus: z.string().optional(),
      action: z.string().optional(), taskId: z.string().optional(), taskStatus: z.string().optional(),
      occurredAt: z.string().optional(), newTaskId: z.string().optional() }),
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
