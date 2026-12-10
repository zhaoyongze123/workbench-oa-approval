import { z } from 'zod';
const id = z.string().min(1).max(100);
const name = z.string().trim().min(1).max(80);
const members = z.array(id).max(100).refine(ids => new Set(ids).size === ids.length, '成员ID不能重复');
const departmentPatch = z.object({ name: name.optional(), parentId: id.nullable().optional(), headUserId: id.nullable().optional() }).strict();
const groupPatch = z.object({ name: name.optional(), description: z.string().trim().max(240).optional(), memberIds: members.optional() }).strict();
const orgPatch = z.object({ managerId: id.nullable().optional(), departmentId: id.nullable().optional() }).strict();
const nonempty = (patch: object) => Object.keys(patch).length > 0;

export const organizationChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('department.create'), patch: departmentPatch.extend({ name }) }).strict(),
  z.object({ kind: z.literal('department.update'), id, patch: departmentPatch.refine(nonempty) }).strict(),
  z.object({ kind: z.literal('department.delete'), id }).strict(),
  z.object({ kind: z.literal('group.create'), patch: groupPatch.extend({ name }) }).strict(),
  z.object({ kind: z.literal('group.update'), id, patch: groupPatch.refine(nonempty) }).strict(),
  z.object({ kind: z.literal('group.delete'), id }).strict(),
  z.object({ kind: z.literal('user.assign'), id, patch: orgPatch.refine(nonempty) }).strict(),
]);
export type OrganizationChange = z.infer<typeof organizationChangeSchema>;
