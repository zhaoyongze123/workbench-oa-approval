import type { ConditionFieldMeta, ConditionFieldValueType } from '@/components/composite/ConditionRuleBuilder';
import type { DirectoryUser } from '@/lib/api';
import type {
  OaConditionGroup,
  OaConditionItem,
  OaConditionOperator,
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

function formatFeelLiteral(
  raw: unknown,
  valueType: ConditionFieldValueType | undefined,
): string {
  if (typeof raw === 'number' && !Number.isNaN(raw)) return String(raw);
  if (typeof raw === 'boolean') return raw ? 'true' : 'false';
  const str = String(raw ?? '').trim();
  if (valueType === 'number' && str !== '' && !Number.isNaN(Number(str))) {
    return str;
  }
  if (valueType === 'boolean' && (str === 'true' || str === 'false')) {
    return str;
  }
  return `"${str.replace(/"/g, '\\"')}"`;
}

function itemToFeel(
  item: OaConditionItem,
  fieldMap: Map<string, ConditionFieldMeta>,
): string {
  if (!item.field) return '';
  const ref = `form.${item.field}`;
  const valueType = fieldMap.get(item.field)?.valueType;

  switch (item.operator) {
    case 'isEmpty':
      return `(${ref} = null or ${ref} = "")`;
    case 'isNotEmpty':
      return `(${ref} != null and ${ref} != "")`;
    case 'eq':
      return `${ref} = ${formatFeelLiteral(item.value, valueType)}`;
    case 'neq':
      return `${ref} != ${formatFeelLiteral(item.value, valueType)}`;
    case 'gt':
      return `${ref} > ${formatFeelLiteral(item.value, valueType)}`;
    case 'gte':
      return `${ref} >= ${formatFeelLiteral(item.value, valueType)}`;
    case 'lt':
      return `${ref} < ${formatFeelLiteral(item.value, valueType)}`;
    case 'lte':
      return `${ref} <= ${formatFeelLiteral(item.value, valueType)}`;
    case 'between': {
      const parts = Array.isArray(item.value)
        ? item.value
        : String(item.value ?? '').split(',');
      const min = formatFeelLiteral(parts[0] ?? 0, 'number');
      const max = formatFeelLiteral(parts[1] ?? 0, 'number');
      return `(${ref} >= ${min} and ${ref} <= ${max})`;
    }
    case 'contains':
      return `contains(${ref}, ${formatFeelLiteral(item.value, 'text')})`;
    case 'notContains':
      return `not(contains(${ref}, ${formatFeelLiteral(item.value, 'text')}))`;
    case 'in': {
      const vals = Array.isArray(item.value)
        ? item.value
        : String(item.value ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
      if (vals.length === 0) return '';
      const list = vals.map((v) => formatFeelLiteral(v, valueType)).join(', ');
      return `list contains([${list}], ${ref})`;
    }
    case 'notIn': {
      const vals = Array.isArray(item.value)
        ? item.value
        : String(item.value ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
      if (vals.length === 0) return '';
      const list = vals.map((v) => formatFeelLiteral(v, valueType)).join(', ');
      return `not(list contains([${list}], ${ref}))`;
    }
    default:
      return '';
  }
}

export function oaGroupToFeel(
  group: OaConditionGroup,
  fields: ConditionFieldMeta[],
): string {
  const fieldMap = new Map(fields.map((f) => [f.key, f]));
  const joiner = group.combinator === 'or' ? ' or ' : ' and ';

  const parts = group.rules
    .map((child) => {
      if ('combinator' in child && Array.isArray(child.rules)) {
        const sub = oaGroupToFeel(child, fields);
        return sub ? `(${sub})` : '';
      }
      return itemToFeel(child as OaConditionItem, fieldMap);
    })
    .filter(Boolean);

  return parts.join(joiner);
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
