import type {
  OaConditionGroup,
  OaConditionItem,
  OaConditionOperator,
} from '../form-rules/types.js';

export interface ConditionFieldType {
  key: string;
  valueType?: 'text' | 'number' | 'boolean' | 'date' | 'select' | 'multiselect' | 'user';
}

function formatLiteral(raw: unknown, valueType: ConditionFieldType['valueType']): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw === 'boolean') return raw ? 'true' : 'false';
  const value = String(raw ?? '').trim();
  if (valueType === 'number' && value !== '' && Number.isFinite(Number(value)))
    return value;
  if (valueType === 'boolean' && (value === 'true' || value === 'false')) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}

function itemToFeel(
  item: OaConditionItem,
  fieldMap: Map<string, ConditionFieldType>,
): string {
  const field = item.field?.trim();
  if (!field) return '';
  const ref = `form.${field}`;
  const valueType = fieldMap.get(field)?.valueType;
  const literal = formatLiteral(item.value, valueType);
  switch (item.operator) {
    case 'isEmpty':
      return `(${ref} = null or ${ref} = "")`;
    case 'isNotEmpty':
      return `(${ref} != null and ${ref} != "")`;
    case 'eq':
      return `${ref} = ${literal}`;
    case 'neq':
      return `${ref} != ${literal}`;
    case 'gt':
      return `${ref} > ${literal}`;
    case 'gte':
      return `${ref} >= ${literal}`;
    case 'lt':
      return `${ref} < ${literal}`;
    case 'lte':
      return `${ref} <= ${literal}`;
    case 'between': {
      const parts = Array.isArray(item.value)
        ? item.value
        : String(item.value ?? '').split(',');
      return `(${ref} >= ${formatLiteral(parts[0] ?? 0, 'number')} and ${ref} <= ${formatLiteral(parts[1] ?? 0, 'number')})`;
    }
    case 'contains':
      return `contains(${ref}, ${formatLiteral(item.value, 'text')})`;
    case 'notContains':
      return `not(contains(${ref}, ${formatLiteral(item.value, 'text')}))`;
    case 'in':
    case 'notIn': {
      const values = Array.isArray(item.value)
        ? item.value
        : String(item.value ?? '')
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean);
      if (values.length === 0) return '';
      const list = values.map((value) => formatLiteral(value, valueType)).join(', ');
      const contains = `list contains([${list}], ${ref})`;
      return item.operator === 'in' ? contains : `not(${contains})`;
    }
    default:
      return '';
  }
}

export function conditionGroupToFeel(
  input: unknown,
  fields: ConditionFieldType[],
): string | null {
  if (
    !input ||
    typeof input !== 'object' ||
    !('combinator' in input) ||
    !('rules' in input)
  )
    return null;
  const group = input as OaConditionGroup;
  if (
    (group.combinator !== 'and' && group.combinator !== 'or') ||
    !Array.isArray(group.rules)
  )
    return null;
  const fieldMap = new Map(fields.map((field) => [field.key, field]));
  const convert = (current: OaConditionGroup): string | null => {
    const joiner = current.combinator === 'or' ? ' or ' : ' and ';
    const parts: string[] = [];
    for (const child of current.rules) {
      const isGroup = child && typeof child === 'object' && 'combinator' in child;
      const expression = isGroup
        ? convert(child as OaConditionGroup)
        : itemToFeel(child as OaConditionItem, fieldMap);
      if (expression === null) return null;
      if (expression) parts.push(isGroup ? `(${expression})` : expression);
    }
    return parts.join(joiner);
  };
  return convert(group);
}

export const CONDITION_OPERATORS: ReadonlySet<string> = new Set<OaConditionOperator>([
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'between',
  'contains',
  'notContains',
  'in',
  'notIn',
  'isEmpty',
  'isNotEmpty',
]);
