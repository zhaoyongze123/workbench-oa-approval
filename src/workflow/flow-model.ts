import { z } from 'zod';

const FieldPermissionLevelSchema = z.enum(['editable', 'readonly', 'hidden']);
export type FieldPermissionLevel = z.infer<typeof FieldPermissionLevelSchema>;

const ApproverAssigneeTypeSchema = z.enum([
  'users',
  'user_group',
  'manager',
  'multi_manager',
  'role',
  'dept_head',
  'form_user',
  'self_select',
]);
export type ApproverAssigneeType = z.infer<typeof ApproverAssigneeTypeSchema>;

const ApprovalModeSchema = z.enum(['all', 'any', 'sequential']);
type ApprovalMode = z.infer<typeof ApprovalModeSchema>;

const EmptyApproverPolicySchema = z.enum(['admin', 'fallback_user', 'auto_pass']);
export type EmptyApproverPolicy = z.infer<typeof EmptyApproverPolicySchema>;

const DuplicateApproverPolicySchema = z.enum(['keep', 'auto_pass']);
type DuplicateApproverPolicy = z.infer<typeof DuplicateApproverPolicySchema>;

const ReturnPolicySchema = z.enum([
  'reject_end',
  'return_to_previous',
  'return_to_stage',
]);
type ReturnPolicy = z.infer<typeof ReturnPolicySchema>;

const ActionPermissionsSchema = z.object({
  approve: z.boolean().default(true),
  reject: z.boolean().default(true),
  transfer: z.boolean().default(true),
  comment: z.boolean().default(true),
});

const NodeDataV2Schema = z.object({
  title: z.string().min(1).max(80),
  assigneeType: ApproverAssigneeTypeSchema.optional(),
  assigneeIds: z.array(z.string().min(1)).optional(),
  assigneeGroupIds: z.array(z.string().min(1)).optional(),
  assigneeRole: z.string().min(1).optional(),
  managerLevel: z.number().int().min(1).max(10).optional(),
  formFieldKey: z.string().min(1).optional(),
  mode: ApprovalModeSchema.optional(),
  emptyApproverPolicy: EmptyApproverPolicySchema.optional(),
  fallbackUserId: z.string().min(1).optional(),
  duplicatePolicy: DuplicateApproverPolicySchema.optional(),
  timeoutHours: z.number().int().min(1).max(720).optional(),
  conditionFeel: z.string().max(500).optional(),
  conditionGroup: z.record(z.unknown()).optional(),
  returnPolicy: ReturnPolicySchema.optional(),
  returnTargetStageId: z.string().min(1).optional(),
  actionPermissions: ActionPermissionsSchema.optional(),
  fieldPermissions: z.record(z.string(), FieldPermissionLevelSchema).optional(),
});

type NodeDataV2 = z.infer<typeof NodeDataV2Schema>;

const NodeKindV2Schema = z.enum([
  'start',
  'approval',
  'cc',
  'handling',
  'condition_split',
  'condition_branch',
  'parallel_split',
  'parallel_branch',
  'end',
]);
type NodeKindV2 = z.infer<typeof NodeKindV2Schema>;

export interface FlowNodeV2 {
  id: string;
  kind: NodeKindV2;
  data: NodeDataV2;
  branches?: FlowNodeV2[];
}

const FlowNodeV2Schema: z.ZodType<FlowNodeV2, z.ZodTypeDef, unknown> = z.lazy(() =>
  z.object({
    id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{1,60}$/, '节点 ID 仅支持字母、数字、下划线与连字符'),
    kind: NodeKindV2Schema,
    data: NodeDataV2Schema,
    branches: z.array(FlowNodeV2Schema).optional(),
  }),
);

export const FlowDefinitionV2Schema = z.object({
  schemaVersion: z.literal(2),
  nodes: z.array(FlowNodeV2Schema).min(2).max(100),
});

export type FlowDefinitionV2 = z.infer<typeof FlowDefinitionV2Schema>;

export interface CompiledStageRuleV2 {
  nodeId: string;
  name: string;
  taskType: 'approval' | 'handling';
  mode: ApprovalMode;
  assigneeType: ApproverAssigneeType;
  assigneeIds: string[];
  assigneeGroupIds?: string[];
  assigneeRole?: string;
  managerLevel?: number;
  formFieldKey?: string;
  emptyApproverPolicy: EmptyApproverPolicy;
  fallbackUserId?: string;
  duplicatePolicy: DuplicateApproverPolicy;
  timeoutHours?: number;
  returnPolicy?: ReturnPolicy;
  returnTargetStageId?: string;
  actionPermissions: {
    approve: boolean;
    reject: boolean;
    transfer: boolean;
    comment: boolean;
  };
  fieldPermissions: Record<string, FieldPermissionLevel>;
}

export interface CompiledCcRuleV2 {
  nodeId: string;
  name: string;
  assigneeType: ApproverAssigneeType;
  assigneeIds: string[];
  assigneeGroupIds?: string[];
  assigneeRole?: string;
  managerLevel?: number;
  formFieldKey?: string;
}

export function isFlowDefinitionV2(input: unknown): input is FlowDefinitionV2 {
  return (
    typeof input === 'object' &&
    input !== null &&
    (input as { schemaVersion?: unknown }).schemaVersion === 2 &&
    Array.isArray((input as { nodes?: unknown }).nodes)
  );
}
