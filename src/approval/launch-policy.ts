import { z } from 'zod';

export const TemplateLaunchPolicySchema = z.object({
  mode: z.enum(['all', 'restricted']),
  allowedUserIds: z.array(z.string().trim().min(1)).optional().default([]),
  allowedGroupIds: z.array(z.string().trim().min(1)).optional().default([]),
});

export type StrictTemplateLaunchPolicy = z.infer<typeof TemplateLaunchPolicySchema>;

/** 无法解析的策略必须拒绝发起，不能退化为全员开放。 */
export function parseLaunchPolicyStrict(
  raw: string | null | undefined,
): StrictTemplateLaunchPolicy | null {
  if (raw == null) return { mode: 'all', allowedUserIds: [], allowedGroupIds: [] };
  try {
    return TemplateLaunchPolicySchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function canLaunchWithPolicy(
  policy: StrictTemplateLaunchPolicy | null,
  userId: string,
  groupIds: ReadonlySet<string>,
): boolean {
  if (!policy) return false;
  if (policy.mode === 'all') return true;
  return (
    policy.allowedUserIds.includes(userId) ||
    policy.allowedGroupIds.some((groupId) => groupIds.has(groupId))
  );
}
