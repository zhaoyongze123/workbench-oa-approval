import { z } from 'zod';
import type { ActionDefinitions } from './action-definition.js';

const id = z.string().min(1).max(100);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.number().int().nonnegative();
const role = z.enum(['admin', 'member']);
export const adminUserSearchSchema = z.object({
  search: z.string().trim().max(120).optional(),
  role: role.optional(), status: z.enum(['active', 'disabled']).optional(),
  limit: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().min(0).max(1000000).default(0),
}).strict();
export const adminUserGetSchema = z.object({ userId: id }).strict();
const common = {
  mode: z.enum(['plan', 'confirm']), userId: id,
  expectedDigest: digest.optional(), confirmedChangeDigest: digest.optional(),
};
export const adminRoleSchema = z.object({ ...common, role }).strict();
export const adminStatusSchema = z.object({ ...common, isActive: z.boolean(), reassignToUserId: id.optional() }).strict();
const user = z.object({
  id, displayName: z.string(), role: z.string(),
  departmentId: z.string().nullable(), managerId: z.string().nullable(),
  isActive: z.boolean(), platformActive: z.boolean(), updatedAt: z.string(),
});
const state = z.object({ role: z.string(), isActive: z.boolean(), platformActive: z.boolean() });
const result = z.union([
  z.object({ mode: z.literal('plan'), targetUserId: id, before: state, after: state,
    organizationImpact: z.object({ directReportCount: count, departmentHeadCount: count, groupMembershipCount: count, fixedTemplateVersionCount: count }),
    pendingTaskCount: count, affectedInstanceCount: count, successorId: z.string().nullable(),
    expectedDigest: digest, changeDigest: digest }),
  z.object({ mode: z.literal('confirm'), user }),
]);
export const accountAdminActionDefinitions = {
  'oa.admin.user.search': { summary: '管理员分页查询OA账号摘要', input: adminUserSearchSchema,
    output: z.object({ items: z.array(user.extend({ pendingTaskCount: count })), total: count, limit: count, offset: count, nextOffset: count.nullable() }), responseCode: 200 },
  'oa.admin.user.get': { summary: '管理员读取指定账号与业务计数', input: adminUserGetSchema,
    output: z.object({ user, stats: z.object({ initiatedCount: count, pendingTaskCount: count, handledCount: count }) }), responseCode: 200 },
  'oa.admin.user.role': { summary: '计划或确认管理员授权变更', input: adminRoleSchema, output: result, responseCode: 200 },
  'oa.admin.user.status': { summary: '计划或确认账号启停及待办承接', input: adminStatusSchema, output: result, responseCode: 200 },
} satisfies ActionDefinitions;
