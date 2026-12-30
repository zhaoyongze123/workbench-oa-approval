export const OA_EVENT_KEYS = {
  CREATED: 'approval.created',
  APPROVED: 'approval.approved',
  REJECTED: 'approval.rejected',
  WITHDRAWN: 'approval.withdrawn',
} as const;

export type OaEventKey = (typeof OA_EVENT_KEYS)[keyof typeof OA_EVENT_KEYS];

const approvalPayloadSchema = {
  type: 'object',
  properties: {
    approvalId: { type: 'string', minLength: 1 },
    templateId: { type: 'string' },
    templateCode: { type: 'string' },
    category: { type: 'string' },
  },
  required: ['approvalId'],
  additionalProperties: false,
} as const;

export const OA_EVENT_DEFINITIONS = [
  {
    key: OA_EVENT_KEYS.CREATED,
    name: '审批单已发起',
    version: 1,
    payloadSchema: approvalPayloadSchema,
  },
  {
    key: OA_EVENT_KEYS.APPROVED,
    name: '审批已通过',
    version: 1,
    payloadSchema: approvalPayloadSchema,
  },
  {
    key: OA_EVENT_KEYS.REJECTED,
    name: '审批已驳回',
    version: 1,
    payloadSchema: approvalPayloadSchema,
  },
  {
    key: OA_EVENT_KEYS.WITHDRAWN,
    name: '审批已撤回',
    version: 1,
    payloadSchema: approvalPayloadSchema,
  },
] as const;

export function buildApprovalEventPayload(input: {
  approvalId: string;
  templateId?: string | null;
  templateCode?: string | null;
  category?: string | null;
}): Record<string, string> {
  const payload: Record<string, string> = {
    approvalId: input.approvalId,
  };
  if (input.templateId?.trim()) payload.templateId = input.templateId.trim();
  if (input.templateCode?.trim()) payload.templateCode = input.templateCode.trim();
  if (input.category?.trim()) payload.category = input.category.trim();
  return payload;
}
