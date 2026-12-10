import { describe, expect, it } from 'vitest';
import {
  applyDesignPatch,
  designDigest,
  compareDesigns,
} from '../src/approval/template-design.document.js';
import {
  parseTemplateDefinition,
  patchDraftSchema,
} from '../src/approval/template-design.schemas.js';

const definition = () =>
  parseTemplateDefinition({
    code: 'purchase',
    name: '采购申请',
    formSchema: {
      type: 'object',
      properties: {
        amount: {
          type: 'number',
          maximum: 5000,
          'x-oa': { controlType: 'currency', extension: true },
        },
      },
      'x-oa': { formulas: [], extension: { preserved: true } },
    },
    uiSchema: { amount: { 'ui:widget': 'CurrencyWidget' } },
    flowDefinition: {
      schemaVersion: 2,
      nodes: [
        { id: 'start_1', kind: 'start', data: { title: '发起' } },
        {
          id: 'approval_1',
          kind: 'approval',
          data: {
            title: '主管',
            assigneeType: 'manager',
            mode: 'all',
            fieldPermissions: { amount: 'readonly' },
          },
        },
        { id: 'end_1', kind: 'end', data: { title: '结束' } },
      ],
    },
  });

describe('真实模板文档的局部修改与内容绑定', () => {
  it('只改变指定数值并保持原文档、扩展、UI与流程配置不变', () => {
    const before = definition();
    const after = applyDesignPatch(before, [
      { op: 'replace', path: '/formSchema/properties/amount/maximum', value: 8000 },
    ]);
    expect(
      (before.formSchema.properties as Record<string, Record<string, unknown>>).amount
        .maximum,
    ).toBe(5000);
    expect(after.flowDefinition).toEqual(before.flowDefinition);
    expect(after.uiSchema).toEqual(before.uiSchema);
    expect(after.formSchema['x-oa']).toEqual(before.formSchema['x-oa']);
    expect(compareDesigns(before, after)).toEqual([
      { op: 'replace', path: '/formSchema/properties/amount/maximum', value: 8000 },
    ]);
    expect(designDigest(after)).not.toBe(designDigest(before));
    expect(designDigest({ b: 2, a: 1 })).toBe(designDigest({ a: 1, b: 2 }));
  });

  it('拒绝原型、只读分区、未知模型属性和失败批次，不能产生部分修改', () => {
    const before = definition();
    expect(() =>
      patchDraftSchema.parse({
        templateId: 't1',
        expectedLockVersion: 0,
        operations: [{ op: 'replace', path: '/launchPolicy', value: { mode: 'all' } }],
      }),
    ).toThrow();
    expect(() =>
      applyDesignPatch(before, [
        { op: 'add', path: '/formSchema/__proto__/polluted', value: true },
      ]),
    ).toThrow();
    expect(() =>
      applyDesignPatch(before, [
        { op: 'replace', path: '/name', value: '不应残留' },
        { op: 'remove', path: '/formSchema/properties/missing' },
      ]),
    ).toThrow();
    expect(before.name).toBe('采购申请');
    expect(() =>
      applyDesignPatch(before, [{ op: 'test', path: '/name', value: '错误旧值' }]),
    ).toThrow('前置条件');
    expect(() =>
      parseTemplateDefinition({
        ...before,
        flowDefinition: { ...before.flowDefinition, inventedApproval: true },
      }),
    ).toThrow('不支持');
    expect(() => designDigest(JSON.parse('{"__proto__":{"polluted":true}}'))).toThrow();
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });
});
