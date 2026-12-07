import { describe, expect, it } from 'vitest';
import {
  fieldsToSchema,
  formatFeelHuman,
  parseSimpleFeel,
  schemaToFields,
} from '../frontend/src/lib/form-schema.js';

describe('Form Builder JSON Schema Lossless Round-Trip', () => {
  it('preserves integer, array, object, numeric/comma enums, and non-date formats verbatim', () => {
    const originalSchema: Record<string, unknown> = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: '综合采购与报销单',
      additionalProperties: false,
      type: 'object',
      required: ['days', 'contactEmail', 'items', 'meta'],
      properties: {
        days: {
          type: 'integer',
          title: '天数',
          minimum: 1,
          maximum: 30,
        },
        priorityLevel: {
          type: 'integer',
          title: '优先级',
          enum: [1, 2, 3],
          default: 2,
        },
        region: {
          type: 'string',
          title: '区域',
          enum: ['Shanghai, Pudong', 'Beijing, Haidian'],
        },
        contactEmail: {
          type: 'string',
          title: '联系邮箱',
          format: 'email',
        },
        docUrl: {
          type: 'string',
          title: '附件链接',
          format: 'uri',
        },
        items: {
          type: 'array',
          title: '明细项',
          minItems: 1,
          items: {
            type: 'object',
            required: ['sku', 'qty'],
            properties: {
              sku: { type: 'string' },
              qty: { type: 'integer', minimum: 1 },
            },
          },
        },
        meta: {
          type: 'object',
          title: '扩展信息',
          properties: {
            projectCode: { type: 'string' },
          },
        },
      },
    };

    const fields = schemaToFields(originalSchema);
    expect(fields.find((f) => f.key === 'days')?.type).toBe('integer');
    expect(fields.find((f) => f.key === 'priorityLevel')?.enumEditable).toBe(false);
    expect(fields.find((f) => f.key === 'region')?.enumEditable).toBe(false);
    expect(fields.find((f) => f.key === 'items')?.editable).toBe(false);
    expect(fields.find((f) => f.key === 'meta')?.editable).toBe(false);

    // Edit an editable sibling field and verify unsupported/non-editable fields remain intact
    const updatedFields = fields.map((f) =>
      f.key === 'days' ? { ...f, title: '请假天数' } : f,
    );
    const roundTripped = fieldsToSchema(updatedFields, originalSchema);

    expect(roundTripped).toEqual({
      ...originalSchema,
      properties: {
        ...(originalSchema.properties as Record<string, unknown>),
        days: {
          type: 'integer',
          title: '请假天数',
          minimum: 1,
          maximum: 30,
        },
      },
    });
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
    expect(formatFeelHuman('form.amount >= 5000', fields)).toBe(
      '报销金额 大于等于 5000',
    );
    expect(
      parseSimpleFeel('form.amount > 100 and form.urgent = true'),
    ).toBeNull();
  });
});
