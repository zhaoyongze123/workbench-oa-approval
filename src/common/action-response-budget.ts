import { PayloadTooLargeException } from '@nestjs/common';

export const ACTION_RESPONSE_BYTES = 128 * 1024;

export function assertActionReadBudget<T>(value: T, guidance: string, maxBytes = ACTION_RESPONSE_BYTES): T {
  if (Buffer.byteLength(JSON.stringify(value)) > maxBytes) {
    throw new PayloadTooLargeException({ code: 'ACTION_RESPONSE_BUDGET', message: guidance, maxBytes });
  }
  return value;
}

interface ApprovalDetail {
  instance: { id: string; requesterId: string; status: string; formData: Record<string, unknown> };
  tasks: unknown[];
  comments: unknown[];
  auditLogs: unknown[];
  newTaskId?: string;
  returnImpact?: unknown;
}

/** A committed write must never turn into a failed response solely due to response size. */
export function boundedApprovalMutation<T extends ApprovalDetail>(value: T) {
  if (Buffer.byteLength(JSON.stringify(value)) <= ACTION_RESPONSE_BYTES) return value;
  return {
    instance: { ...value.instance, formData: {} },
    tasks: [], comments: [], auditLogs: [],
    ...(value.newTaskId ? { newTaskId: value.newTaskId } : {}),
    ...(value.returnImpact ? { returnImpact: value.returnImpact } : {}),
    responseTruncated: true as const,
    omittedSections: ['form', 'tasks', 'comments', 'audit', 'definition', 'upcoming'],
    followUpAction: 'oa.approval.read' as const,
  };
}
