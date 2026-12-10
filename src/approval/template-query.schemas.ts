import { z } from 'zod';

export const TemplateSearchSchema = z
  .object({
    mode: z.enum(['available', 'admin']).default('available'),
    query: z.string().trim().min(1).max(100).optional(),
    status: z.enum(['draft', 'published']).optional(),
    category: z.string().trim().min(1).max(40).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();

export const TemplateGetSchema = z
  .object({
    templateId: z.string().trim().min(1).max(100),
    view: z.enum(['draft', 'published', 'version']),
    versionId: z.string().trim().min(1).max(100).optional(),
    sections: z
      .array(z.enum(['metadata', 'form', 'ui', 'flow', 'launchPolicy']))
      .min(1)
      .max(5)
      .default(['metadata']),
  })
  .strict()
  .superRefine((input, ctx) => {
    if ((input.view === 'version') !== (input.versionId !== undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['versionId'],
        message: '历史版本视图必须提供版本 ID，其他视图不能提供版本 ID',
      });
    }
  });

export type TemplateSearchInput = z.infer<typeof TemplateSearchSchema>;
export type TemplateGetInput = z.infer<typeof TemplateGetSchema>;
