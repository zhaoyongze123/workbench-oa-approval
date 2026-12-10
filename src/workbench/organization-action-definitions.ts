import { z } from 'zod';
import { organizationChangeSchema } from '../users/organization-change.schemas.js';
import type { ActionDefinitions } from './action-definition.js';
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const organizationAdminSchema = z.object({
  mode: z.enum(['plan', 'confirm']),
  change: organizationChangeSchema,
  expectedDigest: digest.optional(),
  confirmedChangeDigest: digest.optional(),
}).strict();
export const organizationActionDefinitions = {
  'oa.admin.organization.change': {
    summary: '计划或确认部门、用户组、成员归属管理操作',
    input: organizationAdminSchema,
    output: z.union([
      z.object({ mode: z.literal('plan'), kind: z.string(), before: z.record(z.unknown()), after: z.record(z.unknown()), affectedMemberCount: z.number().int(), referencedTemplateCount: z.number().int(), expectedDigest: digest, changeDigest: digest }),
      z.object({ mode: z.literal('confirm'), id: z.string(), deleted: z.boolean() }),
    ]),
    responseCode: 200,
  },
} satisfies ActionDefinitions;
