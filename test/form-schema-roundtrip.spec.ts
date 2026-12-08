import { describe, expect, it } from 'vitest';
import {
  fieldsToSchema,
  formatFeelHuman,
  parseSimpleFeel,
  schemaToFields,
} from '../frontend/src/lib/form-schema.js';
import {
  CONTROL_CATALOG,
  controlsToSchema,
  createControlItem,
  schemaToControls,
} from '../frontend/src/studio/form/control-catalog.js';
import { validateFormDesign } from '../frontend/src/studio/form/form-validator.js';
import { applyFormulasAndLinkage } from '../frontend/src/studio/form/linkage-engine.js';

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

describe('Form Studio Control Catalog & Linkage Round-Trip', () => {
  it('round-trips all 14 DingTalk controls, uiSchema order, x-oa formulas/linkage, and unknown extras losslessly', () => {
    const keys = new Set<string>();
    const controls = CONTROL_CATALOG.map((meta) => {
      const item = createControlItem(meta.type, keys);
      keys.add(item.key);
      if (meta.type === 'currency') {
        item.formula = 'number_3 * 10';
        item.linkage = {
          whenField: 'text_1',
          op: 'eq',
          value: 'show_currency',
          action: 'show',
        };
      }
      if (meta.type === 'text') {
        item.rawSchemaExtras = { 'x-custom-attr': 'keep-me' };
        item.defaultValue = '默认文本';
        item.pattern = '^[a-z]+$';
      }
      if (meta.type === 'select') {
        item.displayStyle = 'radio';
      }
      if (meta.type === 'user') {
        item.multiple = true;
        item.defaultCurrentUser = true;
      }
      return item;
    });

    const { formSchema, uiSchema } = controlsToSchema(
      controls,
      { title: '测试表单', additionalProperties: false },
      { 'ui:submitButtonOptions': { norender: true } },
    );

    const parsed = schemaToControls(formSchema, uiSchema);
    expect(parsed.controls).toHaveLength(CONTROL_CATALOG.length);
    expect(parsed.controls.map((c) => c.controlType)).toEqual(
      CONTROL_CATALOG.map((m) => m.type),
    );
    expect(parsed.controls[0]?.defaultValue).toBe('默认文本');
    expect(parsed.controls[0]?.pattern).toBe('^[a-z]+$');
    expect(parsed.controls.find((c) => c.controlType === 'select')?.displayStyle).toBe('radio');
    expect(parsed.controls.find((c) => c.controlType === 'user')?.multiple).toBe(true);
    expect(parsed.controls.find((c) => c.controlType === 'user')?.defaultCurrentUser).toBe(true);
    expect(validateFormDesign(parsed.controls)).toEqual([]);
    expect(parsed.controls[0]?.rawSchemaExtras['x-custom-attr']).toBe('keep-me');
    expect(parsed.rootExtras.title).toBe('测试表单');
    expect(parsed.rootUiExtras['ui:submitButtonOptions']).toEqual({
      norender: true,
    });

    const currencyCtrl = parsed.controls.find((c) => c.controlType === 'currency');
    expect(currencyCtrl?.formula).toBe('number_3 * 10');
    expect(currencyCtrl?.linkage).toEqual({
      whenField: 'text_1',
      op: 'eq',
      value: 'show_currency',
      action: 'show',
    });

    const hiddenCheck = applyFormulasAndLinkage(formSchema, {
      text_1: 'other',
      number_3: 5,
    });
    expect(hiddenCheck.nextData[currencyCtrl!.key]).toBe(50);
    expect(hiddenCheck.hiddenKeys.has(currencyCtrl!.key)).toBe(true);

    const visibleCheck = applyFormulasAndLinkage(formSchema, {
      text_1: 'show_currency',
      number_3: 5,
    });
    expect(visibleCheck.nextData[currencyCtrl!.key]).toBe(50);
    expect(visibleCheck.hiddenKeys.has(currencyCtrl!.key)).toBe(false);
  });

  it('round-trips subtableColumns and evaluates sum(subtable.col) and count(subtable) formulas', () => {
    const subtable = createControlItem('subtable', new Set());
    subtable.subtableColumns = [
      { key: 'title', title: '费用项目', type: 'text', required: true },
      { key: 'fee', title: '报销金额', type: 'currency', required: true, sum: true },
    ];
    const total = createControlItem('currency', new Set([subtable.key]));
    total.formula = `sum(${subtable.key}.fee) + count(${subtable.key}) * 10`;

    const { formSchema, uiSchema } = controlsToSchema([subtable, total]);
    const parsed = schemaToControls(formSchema, uiSchema);

    const parsedSub = parsed.controls.find((c) => c.controlType === 'subtable');
    expect(parsedSub?.subtableColumns).toEqual([
      { key: 'title', title: '费用项目', type: 'text', required: true },
      { key: 'fee', title: '报销金额', type: 'currency', required: true, sum: true },
    ]);

    const res = applyFormulasAndLinkage(formSchema, {
      [subtable.key]: [
        { title: '机票', fee: 1200 },
        { title: '酒店', fee: 850.5 },
      ],
    });
    expect(res.nextData[total.key]).toBe(2070.5);
  });

  it('round-trips colSpan and evaluates multi-condition AND/OR require/readonly linkage', () => {
    const amount = createControlItem('currency', new Set());
    amount.colSpan = 6;
    const type = createControlItem('select', new Set([amount.key]));
    type.colSpan = 6;
    const invoice = createControlItem('attachment', new Set([amount.key, type.key]));
    invoice.linkage = {
      whenField: amount.key,
      op: 'gt',
      value: '5000',
      action: 'require',
      match: 'all',
      conditions: [
        { whenField: amount.key, op: 'gt', value: '5000' },
        { whenField: type.key, op: 'eq', value: '选项一' },
      ],
    };

    const { formSchema, uiSchema } = controlsToSchema([amount, type, invoice]);
    const parsed = schemaToControls(formSchema, uiSchema);
    expect(parsed.controls[0]?.colSpan).toBe(6);

    const notMatched = applyFormulasAndLinkage(formSchema, {
      [amount.key]: 6000,
      [type.key]: '选项二',
    });
    expect(notMatched.dynamicRequiredKeys.has(invoice.key)).toBe(false);

    const matched = applyFormulasAndLinkage(formSchema, {
      [amount.key]: 6000,
      [type.key]: '选项一',
    });
    expect(matched.dynamicRequiredKeys.has(invoice.key)).toBe(true);
  });
});
