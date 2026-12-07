export interface FieldDraft {
  key: string;
  title: string;
  type: 'string' | 'number' | 'boolean';
  required: boolean;
  enumCsv: string;
  format: '' | 'date';
  rawExtra: Record<string, unknown>;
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
    return {
      key,
      title: typeof title === 'string' ? title : key,
      type:
        type === 'number' || type === 'integer'
          ? 'number'
          : type === 'boolean'
            ? 'boolean'
            : 'string',
      required: reqSet.has(key),
      enumCsv: Array.isArray(enumList) ? enumList.join(', ') : '',
      format: format === 'date' ? 'date' : '',
      rawExtra: rest,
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
    const enumValues = f.enumCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const fieldDef: Record<string, unknown> = {
      ...f.rawExtra,
      type: f.type,
      title: f.title || f.key,
    };
    if (enumValues.length > 0) fieldDef.enum = enumValues;
    else delete fieldDef.enum;
    if (f.format) fieldDef.format = f.format;
    else delete fieldDef.format;
    properties[f.key] = fieldDef;
    if (f.required) required.push(f.key);
  }
  return { ...baseSchema, type: 'object', required, properties };
}
