import type {
  ConditionFieldMeta,
  ConditionFieldValueType,
} from '@/components/composite/ConditionRuleBuilder';
import type { DirectoryUser } from '@/lib/api';
import type { OaConditionOperator } from '../../../../src/shared/form-rules/index.js';
import { conditionGroupToFeel } from '../../../../src/shared/workflow-validation/index.js';
import type {
  OaConditionGroup,
  OaConditionItem,
} from '../../../../src/shared/form-rules/index.js';

export function buildWorkflowConditionFields(
  formSchema: Record<string, unknown>,
  users: DirectoryUser[],
): ConditionFieldMeta[] {
  const props = (formSchema?.properties ?? {}) as Record<
    string,
    {
      type?: string;
      title?: string;
      format?: string;
      enum?: unknown[];
      items?: { enum?: unknown[] };
      'x-oa'?: { controlType?: string };
    }
  >;
  const userOptions = users.map((u) => ({ id: u.id, displayName: u.displayName }));

  return Object.entries(props).map(([key, def]) => {
    const label = def.title?.trim() || key;
    const controlType = def['x-oa']?.controlType;
    let valueType: ConditionFieldValueType = 'text';
    let options: Array<{ label: string; value: string }> | undefined;

    if (controlType === 'user') {
      valueType = 'user';
    } else if (def.type === 'number' || def.type === 'integer') {
      valueType = 'number';
    } else if (def.type === 'boolean') {
      valueType = 'boolean';
    } else if (def.format === 'date' || def.format === 'date-time') {
      valueType = 'date';
    } else if (Array.isArray(def.enum)) {
      valueType = 'select';
      options = def.enum.map((v) => ({ label: String(v), value: String(v) }));
    } else if (def.type === 'array' && Array.isArray(def.items?.enum)) {
      valueType = 'multiselect';
      options = def.items.enum.map((v) => ({ label: String(v), value: String(v) }));
    }

    return {
      key,
      label,
      valueType,
      options,
      users: valueType === 'user' ? userOptions : undefined,
    };
  });
}

export function oaGroupToFeel(
  group: OaConditionGroup,
  fields: ConditionFieldMeta[],
): string {
  const feel = conditionGroupToFeel(
    group,
    fields.map((field) => ({
      key: field.key,
      valueType: field.valueType as ConditionFieldValueType,
    })),
  );
  return feel ?? '';
}

const OP_MAP: Record<string, OaConditionOperator> = {
  '=': 'eq',
  '!=': 'neq',
  '>': 'gt',
  '>=': 'gte',
  '<': 'lt',
  '<=': 'lte',
};

export function feelToOaGroup(feel: string): OaConditionGroup | null {
  const trimmed = feel.trim();
  if (!trimmed) return null;

  const hasOr = /\s+or\s+/i.test(trimmed);
  const hasAnd = /\s+and\s+/i.test(trimmed);
  if (hasOr && hasAnd) return null;

  const combinator: 'and' | 'or' = hasOr ? 'or' : 'and';
  const segments = trimmed.split(hasOr ? /\s+or\s+/i : /\s+and\s+/i);
  const rules: OaConditionItem[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!.trim();
    const m = /^form\.([a-zA-Z0-9_]+)\s*(=|!=|>=|<=|>|<)\s*(.+)$/.exec(seg);
    if (!m) return null;
    const [, field, op, rawVal] = m;
    const mappedOp = OP_MAP[op!];
    if (!mappedOp) return null;
    let value: string | number | boolean = rawVal!.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else if (value === 'true') {
      value = true;
    } else if (value === 'false') {
      value = false;
    } else if (!Number.isNaN(Number(value))) {
      value = Number(value);
    }
    rules.push({
      id: `cond_${i + 1}`,
      field: field!,
      operator: mappedOp,
      value,
    });
  }

  return {
    id: 'root',
    combinator,
    rules,
  };
}
