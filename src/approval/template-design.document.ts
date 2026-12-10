import { z } from 'zod';
import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import jsonPatch, { type Operation } from 'fast-json-patch';
const { applyPatch, compare } = jsonPatch;
import { assertSafePayloadStructure } from '../common/payload-limits.js';
import {
  parseTemplateDefinition,
  designPatchOperationSchema,
  type TemplateDefinition,
} from './template-design.schemas.js';

const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);

export function assertDesignJson(value: unknown): void {
  assertSafePayloadStructure(value);
  const visit = (node: unknown) => {
    if (typeof node === 'number' && !Number.isFinite(node))
      throw new BadRequestException('设计只允许有限JSON数值');
    if (!node || typeof node !== 'object') return;
    for (const [key, child] of Object.entries(node)) {
      if (forbiddenKeys.has(key)) throw new BadRequestException('设计包含禁止的原型属性');
      visit(child);
    }
  };
  visit(value);
}

/** 对象键顺序不影响版本内容摘要，数组顺序仍有业务含义。摘要不是身份或授权令牌。 */
export function designDigest(value: unknown): string {
  assertDesignJson(value);
  const canonical = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(canonical);
    if (node && typeof node === 'object') {
      return Object.fromEntries(
        Object.entries(node)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, child]) => [key, canonical(child)]),
      );
    }
    return node;
  };
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

export function applyDesignPatch(
  document: TemplateDefinition,
  operations: Operation[],
): TemplateDefinition {
  z.array(designPatchOperationSchema).min(1).max(100).parse(operations);
  for (const operation of operations) {
    const tokens = operation.path
      .split('/')
      .slice(1)
      .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));
    if (tokens.some((part) => forbiddenKeys.has(part)))
      throw new BadRequestException('不能修改设计原型');
  }
  assertDesignJson(operations);
  try {
    // 成熟RFC6902实现负责路径与数组语义，克隆后全批应用；失败不能改动原草稿。
    const result = applyPatch(
      document,
      structuredClone(operations),
      true,
      false,
      true,
    ).newDocument;
    assertDesignJson(result);
    return parseTemplateDefinition(result);
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    const name = error instanceof Error ? error.name : '';
    if (name === 'TEST_OPERATION_FAILED')
      throw new ConflictException({
        code: 'PATCH_TEST_FAILED',
        message: '局部修改前置条件不满足，请重新读取并比较',
      });
    throw new BadRequestException({
      code: 'INVALID_DESIGN_PATCH',
      message: '局部修改无效，草稿未写入',
      errors: [
        {
          code: 'INVALID_DESIGN_PATCH',
          path: 'operations',
          message: error instanceof Error ? error.message : String(error),
        },
      ],
    });
  }
}

export function compareDesigns(
  before: TemplateDefinition,
  after: TemplateDefinition,
): Operation[] {
  return compare(before, after);
}

export function definitionFromDraft(template: {
  code: string;
  name: string;
  description: string;
  category: string;
  formSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
  flowConfig: Record<string, unknown>;
}): TemplateDefinition {
  const {
    draftName: _name,
    draftDescription: _description,
    draftCategory: _category,
    ...flowDefinition
  } = template.flowConfig;
  return parseTemplateDefinition({
    code: template.code,
    name: template.name,
    description: template.description,
    category: template.category,
    formSchema: template.formSchema,
    uiSchema: template.uiSchema,
    flowDefinition,
  });
}
