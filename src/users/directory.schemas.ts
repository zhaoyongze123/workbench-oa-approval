import { z } from 'zod';

const optionalId = z.string().trim().min(1).max(100);

export const DirectorySearchItemSchema = z
  .object({
    kind: z.enum(['person', 'department', 'user_group']),
    query: z.string().trim().min(1).max(100).optional(),
    id: optionalId.optional(),
    departmentId: optionalId.optional(),
    managerId: optionalId.optional(),
    groupId: optionalId.optional(),
    limit: z.number().int().min(1).max(20).optional(),
    offset: z.number().int().min(0).max(1_000_000).optional(),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (
      !item.query &&
      !item.id &&
      !item.departmentId &&
      !item.managerId &&
      !item.groupId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['query'],
        message: '查询必须包含名称、资源 ID 或至少一个筛选条件',
      });
    }
    if (item.kind !== 'person' && (item.departmentId || item.managerId || item.groupId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['kind'],
        message: '部门或用户组查询不能使用人员筛选条件',
      });
    }
  });

export const DirectorySearchSchema = z
  .object({
    queries: z.array(DirectorySearchItemSchema).min(1).max(20),
  })
  .strict()
  .superRefine((input, ctx) => {
    const requested = input.queries.reduce((sum, item) => sum + (item.limit ?? 5), 0);
    if (requested > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['queries'],
        message: '批次候选总上限为 100 条',
      });
    }
  });

export type DirectorySearchInput = z.infer<typeof DirectorySearchSchema>;
export type DirectorySearchItem = z.infer<typeof DirectorySearchItemSchema>;
