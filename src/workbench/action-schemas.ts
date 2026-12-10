import { z } from 'zod';

export const listActionSchema = z.object({
  scope: z.enum(['all', 'initiated', 'todo', 'done', 'cc']).optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']).optional(),
  search: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const summaryActionSchema = z.object({}).strict();

export const createActionSchema = z.object({
  templateId: z.string().min(1),
  formData: z.record(z.unknown()),
  idempotencyKey: z.string().min(1).max(128).optional(),
  selectedApprovers: z.record(z.array(z.string().min(1))).optional(),
});

export const decideActionSchema = z.object({
  taskId: z.string().min(1),
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().max(1000).optional(),
  formDataPatch: z.record(z.unknown()).optional(),
});

export const transferActionSchema = z.object({
  taskId: z.string().min(1),
  targetUserId: z.string().min(1),
  comment: z.string().max(1000).optional(),
});

export const commentActionSchema = z.object({
  content: z.string().trim().min(1).max(2000),
});

// 退回必须绑定读取版本与已确认的重开节点，避免 Agent 绕过 Web 端确认直接退回。
export const returnActionSchema = z.object({
  taskId: z.string().min(1),
  targetStageId: z.string().min(1).optional(),
  expectedLockVersion: z.number().int().min(0),
  expectedReopenedStageIds: z.array(z.string().min(1)).min(1).max(100),
  comment: z.string().trim().min(1).max(1000),
});

export const batchApproveActionSchema = z.object({
  items: z
    .array(
      z.object({
        instanceId: z.string().min(1),
        taskId: z.string().min(1),
      }),
    )
    .min(1)
    .max(50),
  comment: z.string().max(1000).optional(),
});
