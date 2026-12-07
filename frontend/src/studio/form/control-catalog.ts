export type OaControlType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'currency'
  | 'select'
  | 'multiselect'
  | 'date'
  | 'daterange'
  | 'user'
  | 'dept'
  | 'attachment'
  | 'subtable'
  | 'divider'
  | 'note';

export type OaControlCategory = 'basic' | 'business' | 'layout';

export interface OaControlMeta {
  type: OaControlType;
  label: string;
  category: OaControlCategory;
  defaultTitle: string;
  defaultPlaceholder?: string;
}

export interface OaLinkageRule {
  whenField: string;
  op: 'eq' | 'neq' | 'gt' | 'lt' | 'contains';
  value: string;
  action: 'show' | 'hide';
}

export interface FormControlItem {
  key: string;
  controlType: OaControlType;
  title: string;
  description: string;
  placeholder: string;
  required: boolean;
  enumValues: string[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  formula?: string;
  linkage?: OaLinkageRule;
  rawSchemaExtras: Record<string, unknown>;
  rawUiExtras: Record<string, unknown>;
}

export const CONTROL_CATEGORY_LABELS: Record<OaControlCategory, string> = {
  basic: '基础控件',
  business: '业务控件',
  layout: '布局与说明',
};

export const CONTROL_CATALOG: OaControlMeta[] = [
  { type: 'text', label: '单行文本', category: 'basic', defaultTitle: '文本字段', defaultPlaceholder: '请输入' },
  { type: 'textarea', label: '多行文本', category: 'basic', defaultTitle: '详细说明', defaultPlaceholder: '请输入详细说明' },
  { type: 'number', label: '数字', category: 'basic', defaultTitle: '数量', defaultPlaceholder: '0' },
  { type: 'currency', label: '金额', category: 'basic', defaultTitle: '金额（元）', defaultPlaceholder: '0.00' },
  { type: 'select', label: '单选框', category: 'basic', defaultTitle: '单选项' },
  { type: 'multiselect', label: '多选框', category: 'basic', defaultTitle: '多选项' },
  { type: 'date', label: '日期', category: 'basic', defaultTitle: '日期', defaultPlaceholder: '请选择日期' },
  { type: 'daterange', label: '日期区间', category: 'basic', defaultTitle: '起止日期' },
  { type: 'user', label: '选人', category: 'business', defaultTitle: '相关人员' },
  { type: 'dept', label: '选部门', category: 'business', defaultTitle: '所属部门' },
  { type: 'attachment', label: '附件', category: 'business', defaultTitle: '相关附件' },
  { type: 'subtable', label: '明细子表', category: 'business', defaultTitle: '费用明细' },
  { type: 'divider', label: '分组分割线', category: 'layout', defaultTitle: '基本信息' },
  { type: 'note', label: '说明文字', category: 'layout', defaultTitle: '填写提示' },
];

const KNOWN_SCHEMA_KEYS = new Set([
  'type',
  'title',
  'description',
  'format',
  'enum',
  'items',
  'uniqueItems',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'x-oa',
]);

const KNOWN_UI_KEYS = new Set([
  'ui:widget',
  'ui:field',
  'ui:placeholder',
]);

function pickExtras(
  source: Record<string, unknown>,
  known: Set<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(source)) {
    if (!known.has(k)) {
      out[k] = v;
    }
  }
  return out;
}

export function detectControlType(
  propSchema: Record<string, unknown>,
  propUi: Record<string, unknown>,
): OaControlType {
  const xOa = (propSchema['x-oa'] ?? {}) as Record<string, unknown>;
  const explicit = xOa.controlType;
  if (typeof explicit === 'string') {
    const valid = CONTROL_CATALOG.find((c) => c.type === explicit);
    if (valid) return valid.type;
  }

  const uiWidget = propUi['ui:widget'];
  const uiField = propUi['ui:field'];
  if (uiField === 'DividerField') return 'divider';
  if (uiField === 'NoteField') return 'note';
  if (uiWidget === 'CurrencyWidget') return 'currency';
  if (uiWidget === 'DateRangeWidget') return 'daterange';
  if (uiWidget === 'UserPickerWidget') return 'user';
  if (uiWidget === 'DeptPickerWidget') return 'dept';
  if (uiWidget === 'AttachmentWidget') return 'attachment';
  if (uiWidget === 'textarea') return 'textarea';
  if (uiWidget === 'DateWidget' || propSchema.format === 'date') return 'date';

  if (propSchema.type === 'array') {
    const items = propSchema.items as Record<string, unknown> | undefined;
    if (items && Array.isArray(items.enum)) return 'multiselect';
    return 'subtable';
  }
  if (Array.isArray(propSchema.enum)) return 'select';
  if (propSchema.type === 'number' || propSchema.type === 'integer') return 'number';
  return 'text';
}

export function createControlItem(
  type: OaControlType,
  existingKeys: Set<string>,
): FormControlItem {
  const meta = CONTROL_CATALOG.find((c) => c.type === type) ?? CONTROL_CATALOG[0];
  let idx = existingKeys.size + 1;
  let key = `${type}_${idx}`;
  while (existingKeys.has(key)) {
    idx += 1;
    key = `${type}_${idx}`;
  }

  const base: FormControlItem = {
    key,
    controlType: type,
    title: meta.defaultTitle,
    description: type === 'note' ? '请如实填写相关信息。' : '',
    placeholder: meta.defaultPlaceholder ?? '',
    required: false,
    enumValues:
      type === 'select' || type === 'multiselect' ? ['选项一', '选项二'] : [],
    rawSchemaExtras: {},
    rawUiExtras: {},
  };

  if (type === 'subtable') {
    base.rawSchemaExtras = {
      items: {
        type: 'object',
        properties: {
          itemName: { type: 'string', title: '项目名称' },
          amount: { type: 'number', title: '金额', minimum: 0 },
        },
      },
    };
  }
  return base;
}

export function schemaToControls(
  formSchema: Record<string, unknown>,
  uiSchema: Record<string, unknown> = {},
): {
  controls: FormControlItem[];
  rootExtras: Record<string, unknown>;
  rootUiExtras: Record<string, unknown>;
} {
  const properties = (formSchema.properties ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const requiredSet = new Set<string>(
    Array.isArray(formSchema.required)
      ? formSchema.required.filter((x): x is string => typeof x === 'string')
      : [],
  );
  const rootXoa = (formSchema['x-oa'] ?? {}) as Record<string, unknown>;
  const formulasRaw = rootXoa.formulas;
  const formulas: Record<string, string> = {};
  if (Array.isArray(formulasRaw)) {
    for (const entry of formulasRaw) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as { targetKey?: unknown }).targetKey === 'string' &&
        typeof (entry as { feel?: unknown }).feel === 'string'
      ) {
        const f = entry as { targetKey: string; feel: string };
        formulas[f.targetKey] = f.feel;
      }
    }
  } else if (formulasRaw && typeof formulasRaw === 'object') {
    for (const [k, v] of Object.entries(formulasRaw as Record<string, unknown>)) {
      if (typeof v === 'string') formulas[k] = v;
    }
  }
  const linkageMap = (rootXoa.linkage ?? {}) as Record<string, OaLinkageRule>;

  const uiOrder = Array.isArray(uiSchema['ui:order'])
    ? uiSchema['ui:order'].filter((x): x is string => typeof x === 'string')
    : [];

  const allKeys = Object.keys(properties);
  const orderedKeys: string[] = [];
  for (const k of uiOrder) {
    if (k !== '*' && properties[k] && !orderedKeys.includes(k)) {
      orderedKeys.push(k);
    }
  }
  for (const k of allKeys) {
    if (!orderedKeys.includes(k)) {
      orderedKeys.push(k);
    }
  }

  const controls: FormControlItem[] = orderedKeys.map((key) => {
    const prop = properties[key] ?? {};
    const propUi = ((uiSchema[key] ?? {}) as Record<string, unknown>) || {};
    const controlType = detectControlType(prop, propUi);

    let enumValues: string[] = [];
    if (Array.isArray(prop.enum)) {
      enumValues = prop.enum.map((v) => String(v));
    } else if (
      prop.type === 'array' &&
      prop.items &&
      typeof prop.items === 'object' &&
      Array.isArray((prop.items as Record<string, unknown>).enum)
    ) {
      enumValues = (
        (prop.items as Record<string, unknown>).enum as unknown[]
      ).map((v) => String(v));
    }

    const rawSchemaExtras = pickExtras(prop, KNOWN_SCHEMA_KEYS);
    if (controlType === 'subtable' && prop.items) {
      rawSchemaExtras.items = prop.items;
    }

    return {
      key,
      controlType,
      title: typeof prop.title === 'string' ? prop.title : key,
      description: typeof prop.description === 'string' ? prop.description : '',
      placeholder:
        typeof propUi['ui:placeholder'] === 'string'
          ? propUi['ui:placeholder']
          : '',
      required: requiredSet.has(key),
      enumValues,
      minimum: typeof prop.minimum === 'number' ? prop.minimum : undefined,
      maximum: typeof prop.maximum === 'number' ? prop.maximum : undefined,
      minLength: typeof prop.minLength === 'number' ? prop.minLength : undefined,
      maxLength: typeof prop.maxLength === 'number' ? prop.maxLength : undefined,
      formula: typeof formulas[key] === 'string' ? formulas[key] : undefined,
      linkage: linkageMap[key],
      rawSchemaExtras,
      rawUiExtras: pickExtras(propUi, KNOWN_UI_KEYS),
    };
  });

  const rootExtras = pickExtras(
    formSchema,
    new Set(['type', 'properties', 'required', 'x-oa']),
  );
  const rootUiExtras: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(uiSchema)) {
    if (k !== 'ui:order' && !properties[k]) {
      rootUiExtras[k] = v;
    }
  }

  return { controls, rootExtras, rootUiExtras };
}

export function controlsToSchema(
  controls: FormControlItem[],
  rootExtras: Record<string, unknown> = {},
  rootUiExtras: Record<string, unknown> = {},
): {
  formSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
} {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];
  const uiSchema: Record<string, unknown> = { ...rootUiExtras };
  const order: string[] = [];
  const formulas: Array<{ targetKey: string; feel: string }> = [];
  const linkage: Record<string, OaLinkageRule> = {};

  for (const item of controls) {
    const key = item.key.trim();
    if (!key) continue;
    order.push(key);
    if (
      item.required &&
      item.controlType !== 'divider' &&
      item.controlType !== 'note'
    ) {
      required.push(key);
    }

    const prop: Record<string, unknown> = {
      ...item.rawSchemaExtras,
      title: item.title || key,
      'x-oa': { controlType: item.controlType },
    };
    if (item.description) {
      prop.description = item.description;
    }

    const propUi: Record<string, unknown> = { ...item.rawUiExtras };
    if (item.placeholder) {
      propUi['ui:placeholder'] = item.placeholder;
    }

    switch (item.controlType) {
      case 'text':
        prop.type = 'string';
        if (item.minLength !== undefined) prop.minLength = item.minLength;
        if (item.maxLength !== undefined) prop.maxLength = item.maxLength;
        break;
      case 'textarea':
        prop.type = 'string';
        propUi['ui:widget'] = 'textarea';
        if (item.minLength !== undefined) prop.minLength = item.minLength;
        if (item.maxLength !== undefined) prop.maxLength = item.maxLength;
        break;
      case 'number':
        prop.type =
          item.rawSchemaExtras.type === 'integer' ? 'integer' : 'number';
        if (item.minimum !== undefined) prop.minimum = item.minimum;
        if (item.maximum !== undefined) prop.maximum = item.maximum;
        break;
      case 'currency':
        prop.type = 'number';
        propUi['ui:widget'] = 'CurrencyWidget';
        if (item.minimum !== undefined) prop.minimum = item.minimum;
        if (item.maximum !== undefined) prop.maximum = item.maximum;
        break;
      case 'select':
        prop.type = 'string';
        prop.enum = item.enumValues.length > 0 ? item.enumValues : ['选项一'];
        break;
      case 'multiselect':
        prop.type = 'array';
        prop.uniqueItems = true;
        prop.items = {
          type: 'string',
          enum: item.enumValues.length > 0 ? item.enumValues : ['选项一'],
        };
        break;
      case 'date':
        prop.type = 'string';
        prop.format = 'date';
        propUi['ui:widget'] = 'DateWidget';
        break;
      case 'daterange':
        prop.type = 'string';
        propUi['ui:widget'] = 'DateRangeWidget';
        break;
      case 'user':
        prop.type = 'string';
        propUi['ui:widget'] = 'UserPickerWidget';
        break;
      case 'dept':
        prop.type = 'string';
        propUi['ui:widget'] = 'DeptPickerWidget';
        break;
      case 'attachment':
        prop.type = 'array';
        prop.items = {
          type: 'object',
          properties: {
            name: { type: 'string' },
            size: { type: 'number' },
            type: { type: 'string' },
          },
        };
        propUi['ui:widget'] = 'AttachmentWidget';
        break;
      case 'subtable':
        prop.type = 'array';
        if (!prop.items) {
          prop.items = {
            type: 'object',
            properties: {
              itemName: { type: 'string', title: '项目名称' },
              amount: { type: 'number', title: '金额', minimum: 0 },
            },
          };
        }
        break;
      case 'divider':
        prop.type = 'string';
        propUi['ui:field'] = 'DividerField';
        break;
      case 'note':
        prop.type = 'string';
        propUi['ui:field'] = 'NoteField';
        break;
    }

    if (item.formula?.trim()) {
      formulas.push({ targetKey: key, feel: item.formula.trim() });
      propUi['ui:readonly'] = true;
    }
    if (item.linkage && item.linkage.whenField) {
      linkage[key] = item.linkage;
    }

    properties[key] = prop;
    if (Object.keys(propUi).length > 0) {
      uiSchema[key] = propUi;
    }
  }

  uiSchema['ui:order'] = [...order, '*'];

  const formSchema: Record<string, unknown> = {
    ...rootExtras,
    type: 'object',
    properties,
    required,
  };

  if (formulas.length > 0 || Object.keys(linkage).length > 0) {
    formSchema['x-oa'] = {
      ...(formulas.length > 0 ? { formulas } : {}),
      ...(Object.keys(linkage).length > 0 ? { linkage } : {}),
    };
  }

  return { formSchema, uiSchema };
}
