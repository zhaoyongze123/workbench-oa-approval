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
  idempotencyKey: z.string().min(1).max(128).optional(),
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

const pageInput = {
  limit: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().min(0).max(1000000).default(0),
};

const businessField = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/).max(100);
const businessFilter = z.object({
  field: businessField, operator: z.enum(['eq', 'gt', 'gte', 'lt', 'lte']),
  value: z.union([z.string().max(500), z.number().finite(), z.boolean()]),
}).strict().superRefine((v, ctx) => {
  if (v.operator !== 'eq' && typeof v.value !== 'number') ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: '范围筛选必须使用数值' });
});
export const approvalReadSchema = z.object({
  instanceId: z.string().min(1).max(100),
  section: z.enum(['summary', 'form', 'tasks', 'comments', 'audit', 'attachments', 'upcoming']),
  ...pageInput,
}).strict();

export const searchApprovalActionSchema = z.object({
  scope: z.enum(['all', 'initiated', 'todo', 'done', 'cc']).default('all'),
  status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']).optional(),
  templateId: z.string().min(1).max(100).optional(),
  requesterId: z.string().min(1).max(100).optional(),
  createdFrom: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe('ISO 8601 开始时间，支持 Z 或 +08:00 偏移'),
  createdTo: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe('ISO 8601 结束时间，支持 Z 或 +08:00 偏移'),
  order: z.enum(['asc', 'desc']).default('desc'),
  filters: z.array(businessFilter).max(5).optional(),
  sort: z.array(z.object({ field: businessField, direction: z.enum(['asc', 'desc']) }).strict()).max(1).optional(),
  dueBefore: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe('ISO 8601 截止时间，支持 Z 或 +08:00 偏移'),
  ...pageInput,
}).strict().superRefine((value, ctx) => {
  if ((value.filters?.length || value.sort?.length) && !value.templateId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templateId'], message: '业务字段筛选排序必须指定模板' });
  }
  if (value.createdFrom && value.createdTo && Date.parse(value.createdFrom) > Date.parse(value.createdTo)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['createdTo'], message: '结束时间不得早于开始时间' });
  }
});

export const searchTaskActionSchema = z.object({
  instanceId: z.string().min(1).max(100).optional(),
  ...pageInput,
}).strict();

export const notificationSearchSchema = z.object({
  category: z.enum(['all', 'task', 'result', 'cc', 'reminder']).default('all'),
  unreadOnly: z.boolean().default(false),
  ...pageInput,
}).strict();

export const notificationMarkReadSchema = z.object({
  all: z.boolean().optional(),
  ids: z.array(z.string().min(1).max(100)).min(1).max(100).optional(),
}).strict().superRefine((value, ctx) => {
  if ((value.all === true) === Boolean(value.ids)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: '必须且只能选择全部或指定消息ID' });
  }
  if (value.ids && new Set(value.ids).size !== value.ids.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ids'], message: '消息ID不能重复' });
  }
});

export const approvalPreviewActionSchema = z.object({
  templateId: z.string().min(1).max(100),
  formData: z.record(z.unknown()),
  selectedApprovers: z.record(z.array(z.string().min(1).max(100)).max(100)).optional(),
}).strict();

export const remindActionSchema = z.object({ idempotencyKey: z.string().min(1).max(128).optional() }).strict();

export const approvalRecoverSchema = z.object({
  kind: z.enum(['create', 'task', 'comment', 'remind', 'withdraw']),
  instanceId: z.string().min(1).max(100).optional(),
  taskId: z.string().min(1).max(100).optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
}).strict().superRefine((v, ctx) => {
  const valid = v.kind === 'create' ? Boolean(v.idempotencyKey && !v.instanceId && !v.taskId)
    : v.kind === 'task' ? Boolean(v.instanceId && v.taskId && !v.idempotencyKey)
    : v.kind === 'withdraw' ? Boolean(v.instanceId && !v.taskId && !v.idempotencyKey)
    : Boolean(v.instanceId && v.idempotencyKey && !v.taskId);
  if (!valid) ctx.addIssue({ code: z.ZodIssueCode.custom, message: '恢复查询参数与操作类型不匹配' });
});
