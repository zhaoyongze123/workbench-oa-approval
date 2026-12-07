export type EditableFieldType = 'string' | 'number' | 'integer' | 'boolean';
export type FieldType = EditableFieldType | 'array' | 'object' | 'unsupported';

export interface FieldDraft {
  key: string;
  title: string;
  type: FieldType;
  required: boolean;
  editable: boolean;
  enumEditable: boolean;
  enumCsv: string;
  rawEnum?: unknown[];
  format: string;
  rawExtra: Record<string, unknown>;
  rawSchema?: Record<string, unknown>;
}

export function createEmptyFieldDraft(index: number): FieldDraft {
  return {
    key: `field_${index}`,
    title: '新字段',
    type: 'string',
    required: false,
    editable: true,
    enumEditable: true,
    enumCsv: '',
    format: '',
    rawExtra: {},
  };
}

export const OP_LABELS: Record<string, string> = {
  '>': '大于',
  '>=': '大于等于',
  '=': '等于',
  '<': '小于',
  '<=': '小于等于',
};

export function parseSimpleFeel(
  expr: string | undefined,
): { field: string; op: string; value: string } | null {
  if (!expr) return null;
  const match = expr
    .trim()
    .match(
      /^form\.([a-zA-Z0-9_]+)\s*(>=|<=|>|<|=)\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))$/,
    );
  if (!match) return null;
  const value = match[3] ?? match[4] ?? match[5] ?? '';
  return { field: match[1], op: match[2], value };
}

export function formatFeelHuman(
  expr: string | undefined,
  fields: FieldDraft[],
): string | null {
  if (!expr?.trim()) return null;
  const parsed = parseSimpleFeel(expr);
  if (!parsed) return expr;
  const fieldTitle =
    fields.find((f) => f.key === parsed.field)?.title ?? parsed.field;
  const opLabel = OP_LABELS[parsed.op] ?? parsed.op;
  return `${fieldTitle} ${opLabel} ${parsed.value}`;
}

export function schemaToFields(schema: Record<string, unknown>): FieldDraft[] {
  const props = (schema.properties ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const reqSet = new Set((schema.required as string[] | undefined) ?? []);

  return Object.entries(props).map(([key, def]) => {
    const { title, type, enum: enumList, format, ...rest } = def;
    const hasComposite =
      'anyOf' in def || 'oneOf' in def || 'allOf' in def || '$ref' in def;

    let resolvedType: FieldType = 'unsupported';
    let editable = false;
    if (!hasComposite) {
      if (
        type === 'string' ||
        type === 'number' ||
        type === 'integer' ||
        type === 'boolean'
      ) {
        resolvedType = type;
        editable = true;
      } else if (type === 'array' || type === 'object') {
        resolvedType = type;
      }
    }

    const isArrayEnum = Array.isArray(enumList);
    const enumEditable =
      !isArrayEnum ||
      enumList.every((item) => typeof item === 'string' && !item.includes(','));

    return {
      key,
      title: typeof title === 'string' ? title : key,
      type: resolvedType,
      required: reqSet.has(key),
      editable,
      enumEditable,
      enumCsv:
        isArrayEnum && enumEditable
          ? (enumList as string[]).join(', ')
          : '',
      rawEnum: isArrayEnum && !enumEditable ? enumList : undefined,
      format: typeof format === 'string' ? format : '',
      rawExtra: rest,
      rawSchema: editable ? undefined : def,
    };
  });
}

export function fieldsToSchema(
  fields: FieldDraft[],
  baseSchema: Record<string, unknown>,
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const f of fields) {
    if (!f.key.trim()) continue;
    if (!f.editable && f.rawSchema) {
      properties[f.key] = f.rawSchema;
      if (f.required) required.push(f.key);
      continue;
    }

    const fieldDef: Record<string, unknown> = {
      ...f.rawExtra,
      type: f.type,
      title: f.title || f.key,
    };

    if (!f.enumEditable && f.rawEnum) {
      fieldDef.enum = f.rawEnum;
    } else {
      const enumValues = f.enumCsv
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (enumValues.length > 0) fieldDef.enum = enumValues;
      else delete fieldDef.enum;
    }

    if (f.format) fieldDef.format = f.format;
    else delete fieldDef.format;

    properties[f.key] = fieldDef;
    if (f.required) required.push(f.key);
  }

  return { ...baseSchema, type: 'object', required, properties };
}
