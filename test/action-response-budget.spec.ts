import { describe, expect, it } from 'vitest';
import { assertActionReadBudget, boundedApprovalMutation, ACTION_RESPONSE_BYTES } from '../src/common/action-response-budget.js';

describe('Action response byte budgets', () => {
  it('counts UTF-8 bytes, rejects oversized reads with an explicit retry hint', () => {
    expect(assertActionReadBudget({ name: '正常' }, '减小分页')).toEqual({ name: '正常' });
    expect(() => assertActionReadBudget({ name: '汉'.repeat(50000) }, '减小分页')).toThrow('减小分页');
  });
  it('preserves success and stable recovery identifiers for oversized committed writes', () => {
    const value = { instance: { id: 'i', requesterId: 'u', status: 'pending', lockVersion: 9, formData: { x: '汉'.repeat(50000) } },
      tasks: [{ id: 't' }], comments: [], auditLogs: [], definition: { formSchema: {} }, newTaskId: 'new-task', returnImpact: { targetStageId: 's', reopenedStageIds: ['s'] } };
    const result = boundedApprovalMutation(value);
    expect(result).toMatchObject({ instance: { id: 'i', status: 'pending', lockVersion: 9, formData: {} }, responseTruncated: true, followUpAction: 'oa.approval.read', newTaskId: 'new-task', returnImpact: value.returnImpact });
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(ACTION_RESPONSE_BYTES);
    const small = { ...value, instance: { ...value.instance, formData: {} } };
    expect(boundedApprovalMutation(small)).toBe(small);
  });
});
