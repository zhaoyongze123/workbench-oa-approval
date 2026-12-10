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
