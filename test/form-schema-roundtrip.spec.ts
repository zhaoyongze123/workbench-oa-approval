import { describe, expect, it } from 'vitest';
import {
  fieldsToSchema,
  formatFeelHuman,
  parseSimpleFeel,
  schemaToFields,
} from '../frontend/src/lib/form-schema.js';

describe('Form Builder JSON Schema Lossless Round-Trip', () => {
  it('preserves root metadata and advanced per-field JSON Schema keywords', () => {
    const originalSchema: Record<string, unknown> = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: '费用报销单',
      additionalProperties: false,
      type: 'object',
      required: ['amount', 'costCenter', 'expenseDate'],
      properties: {
        amount: {
          type: 'number',
          title: '报销金额',
          minimum: 1,
          maximum: 50000,
          multipleOf: 0.01,
          description: '请填写含税总金额',
        },
        costCenter: {
          type: 'string',
          title: '成本中心',
          enum: ['研发部', '市场部', '行政部'],
          default: '研发部',
          pattern: '^[\\u4e00-\\u9fa5]+$',
        },
        expenseDate: {
          type: 'string',
          title: '发生日期',
          format: 'date',
          'x-custom-hint': 'keep-me',
        },
        urgent: {
          type: 'boolean',
          title: '是否加急',
          default: false,
        },
      },
    };

    const fields = schemaToFields(originalSchema);
    const roundTripped = fieldsToSchema(fields, originalSchema);

    expect(roundTripped).toEqual(originalSchema);
  });

  it('parses and formats simple FEEL conditions cleanly', () => {
    const fields = schemaToFields({
      type: 'object',
      properties: { amount: { type: 'number', title: '报销金额' } },
    });

    expect(parseSimpleFeel('form.amount >= 5000')).toEqual({
      field: 'amount',
      op: '>=',
      value: '5000',
    });
    expect(formatFeelHuman('form.amount >= 5000', fields)).toBe('报销金额 >= 5000'.replace('>=', '大于等于'));
    expect(parseSimpleFeel('form.amount > 100 and form.urgent = true')).toBeNull();
  });
});
