import {
  CONTROL_CATALOG,
  type OaControlType,
  type OaControlCategory,
} from '../../../../src/shared/form-design-capabilities.js';
export { CONTROL_CATALOG } from '../../../../src/shared/form-design-capabilities.js';
export type { OaControlType, OaControlCategory, OaControlMeta } from '../../../../src/shared/form-design-capabilities.js';

import {
  extractFormRules,
  isConditionGroup,
  type OaConditionGroup,
  type OaConditionItem,
  type OaFormRule,
} from '../../../../src/shared/form-rules/index.js';
import type { ConditionFieldMeta } from '@/components/composite/ConditionRuleBuilder';

export type OaLinkageOp = 'eq' | 'neq' | 'gt' | 'lt' | 'contains';

export interface OaLinkageCondition {
  whenField: string;
  op: OaLinkageOp;
  value: string;
}

export interface OaLinkageRule {
  whenField: string;
  op: OaLinkageOp;
  value: string;
  action: 'show' | 'hide' | 'require' | 'readonly';
  match?: 'all' | 'any';
  conditions?: OaLinkageCondition[];
}

export type SubTableColumnType = 'text' | 'number' | 'currency' | 'date' | 'select';

export interface SubTableColumn {
  key: string;
  title: string;
  type: SubTableColumnType;
  required?: boolean;
  enumValues?: string[];
  sum?: boolean;
}

export interface FormControlItem {
  key: string;
  controlType: OaControlType;
  title: string;
  description: string;
  placeholder: string;
  required: boolean;
  defaultValue?: string | number | boolean;
  readonly?: boolean;
  displayStyle?: 'dropdown' | 'radio' | 'checkboxes';
  enumValues: string[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: 'email' | 'uri';
  maxItems?: number;
  multiple?: boolean;
  defaultCurrentUser?: boolean;
  defaultToday?: boolean;
  showUppercaseRmb?: boolean;
  decimalPlaces?: number;
  subtableColumns?: SubTableColumn[];
  colSpan?: 12 | 6;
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


const KNOWN_SCHEMA_KEYS = new Set([
  'type',
  'title',
  'description',
  'default',
  'format',
  'pattern',
  'enum',
  'items',
  'uniqueItems',
  'maxItems',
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
  'ui:readonly',
  'ui:options',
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

  if (propSchema.type === 'boolean') return 'switch';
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
    showUppercaseRmb: type === 'currency' ? true : undefined,
    decimalPlaces: type === 'currency' ? 2 : undefined,
    rawSchemaExtras: {},
    rawUiExtras: {},
  };

  if (type === 'subtable') {
    base.subtableColumns = [
      { key: 'itemName', title: '项目名称', type: 'text', required: true },
      { key: 'amount', title: '金额', type: 'currency', required: true, sum: true },
    ];
  }
  return base;
}

function parseSubtableColumns(
  prop: Record<string, unknown>,
  propUi: Record<string, unknown>,
): SubTableColumn[] {
  const items = (prop.items ?? {}) as Record<string, unknown>;
  const itemProps = (items.properties ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const itemReq = new Set<string>(
    Array.isArray(items.required)
      ? items.required.filter((x): x is string => typeof x === 'string')
      : [],
  );
  const itemUi = ((propUi.items ?? {}) as Record<string, Record<string, unknown>>) || {};
  const xOa = (prop['x-oa'] ?? {}) as Record<string, unknown>;
  const sumKeys = new Set<string>(
    Array.isArray(xOa.subtableSummaryKeys)
      ? xOa.subtableSummaryKeys.filter((x): x is string => typeof x === 'string')
      : [],
  );

  return Object.entries(itemProps).map(([colKey, colDef]) => {
    const colUi = itemUi[colKey] ?? {};
    const widget = colUi['ui:widget'];
    let type: SubTableColumnType = 'text';
    if (widget === 'CurrencyWidget') type = 'currency';
    else if (widget === 'DateWidget' || colDef.format === 'date') type = 'date';
    else if (Array.isArray(colDef.enum)) type = 'select';
    else if (colDef.type === 'number' || colDef.type === 'integer') type = 'number';

    return {
      key: colKey,
      title: typeof colDef.title === 'string' ? colDef.title : colKey,
      type,
      required: itemReq.has(colKey) || undefined,
      enumValues: Array.isArray(colDef.enum)
        ? colDef.enum.map((v) => String(v))
        : undefined,
      sum: sumKeys.has(colKey) || undefined,
    };
  });
}

export function schemaToControls(
  formSchema: Record<string, unknown>,
  uiSchema: Record<string, unknown> = {},
): {
  controls: FormControlItem[];
  rootExtras: Record<string, unknown>;
  rootUiExtras: Record<string, unknown>;
  rules: OaFormRule[];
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
    const xOa = (prop['x-oa'] ?? {}) as Record<string, unknown>;
    const uiOptions = (propUi['ui:options'] ?? {}) as Record<string, unknown>;

    let enumValues: string[] = [];
    if (Array.isArray(prop.enum)) {
      enumValues = prop.enum.map((v) => String(v));
    } else if (
      prop.type === 'array' &&
      prop.items &&
      typeof prop.items === 'object' &&
      Array.isArray((prop.items as Record<string, unknown>).enum)
    ) {
      enumValues = ((prop.items as Record<string, unknown>).enum as unknown[]).map((v) =>
        String(v),
      );
    }

    const rawSchemaExtras = pickExtras(prop, KNOWN_SCHEMA_KEYS);
    // 可视化编辑只管理已支持的属性；保留Agent写入的扩展、原始类型及不可编辑默认值。
    rawSchemaExtras['x-oa'] = { ...xOa };
    rawSchemaExtras.type = prop.type;
    if (Array.isArray(prop.enum)) rawSchemaExtras.enum = prop.enum;
    if (prop.default !== undefined && (!['string', 'number', 'boolean'].includes(typeof prop.default) || prop.default === '')) {
      rawSchemaExtras.default = prop.default;
    }
    if (
      typeof prop.format === 'string' &&
      !['date', 'email', 'uri'].includes(prop.format)
    ) {
      rawSchemaExtras.format = prop.format;
    }
    const subtableColumns =
      controlType === 'subtable' ? parseSubtableColumns(prop, propUi) : undefined;
    if (controlType === 'subtable' && prop.items) {
      rawSchemaExtras.items = prop.items;
    }

    const uiWidget = propUi['ui:widget'];
    const displayStyle: FormControlItem['displayStyle'] =
      uiWidget === 'radio'
        ? 'radio'
        : uiWidget === 'checkboxes'
          ? 'checkboxes'
          : undefined;

    const defaultVal =
      typeof prop.default === 'string' ||
      typeof prop.default === 'number' ||
      typeof prop.default === 'boolean'
        ? prop.default
        : undefined;

    return {
      key,
      controlType,
      title: typeof prop.title === 'string' ? prop.title : key,
      description: typeof prop.description === 'string' ? prop.description : '',
      placeholder:
        typeof propUi['ui:placeholder'] === 'string' ? propUi['ui:placeholder'] : '',
      required: requiredSet.has(key),
      defaultValue: defaultVal,
      readonly: propUi['ui:readonly'] === true ? true : undefined,
      displayStyle,
      enumValues,
      minimum: typeof prop.minimum === 'number' ? prop.minimum : undefined,
      maximum: typeof prop.maximum === 'number' ? prop.maximum : undefined,
      minLength: typeof prop.minLength === 'number' ? prop.minLength : undefined,
      maxLength: typeof prop.maxLength === 'number' ? prop.maxLength : undefined,
      pattern: typeof prop.pattern === 'string' ? prop.pattern : undefined,
      format: prop.format === 'email' || prop.format === 'uri' ? prop.format : undefined,
      maxItems: typeof prop.maxItems === 'number' ? prop.maxItems : undefined,
      multiple:
        controlType === 'user'
          ? prop.type === 'array' || uiOptions.multiple === true
          : undefined,
      defaultCurrentUser: xOa.defaultCurrentUser === true ? true : undefined,
      defaultToday:
        controlType === 'date' && xOa.defaultToday === true ? true : undefined,
      showUppercaseRmb:
        controlType === 'currency' ? uiOptions.showUppercaseRmb !== false : undefined,
      decimalPlaces:
        controlType === 'currency'
          ? typeof uiOptions.decimalPlaces === 'number'
            ? uiOptions.decimalPlaces
            : 2
          : undefined,
      subtableColumns,
      colSpan: uiOptions.colSpan === 6 ? 6 : 12,
      formula: typeof formulas[key] === 'string' ? formulas[key] : undefined,
      linkage: linkageMap[key],
      rawSchemaExtras,
      rawUiExtras: {
        ...pickExtras(propUi, KNOWN_UI_KEYS),
        ...(propUi['ui:options'] ? { 'ui:options': propUi['ui:options'] } : {}),
      },
    };
  });

  const rootExtras = pickExtras(
    formSchema,
    new Set(['type', 'properties', 'required', 'x-oa']),
  );
  const extendedXoa = pickExtras(rootXoa, new Set(['rules', 'formulas', 'linkage']));
  if (Object.keys(extendedXoa).length) rootExtras['x-oa'] = extendedXoa;
  const rootUiExtras: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(uiSchema)) {
    if (k !== 'ui:order' && !properties[k]) {
      rootUiExtras[k] = v;
    }
  }

  return { controls, rootExtras, rootUiExtras, rules: extractFormRules(formSchema) };
}

export function controlsToSchema(
  controls: FormControlItem[],
  rootExtras: Record<string, unknown> = {},
  rootUiExtras: Record<string, unknown> = {},
  rules?: OaFormRule[],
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
    if (item.required && item.controlType !== 'divider' && item.controlType !== 'note') {
      required.push(key);
    }

    const xOaMeta: Record<string, unknown> = {
      ...((item.rawSchemaExtras['x-oa'] ?? {}) as Record<string, unknown>),
      controlType: item.controlType,
    };
    delete xOaMeta.defaultCurrentUser;
    delete xOaMeta.defaultToday;
    if (item.defaultCurrentUser) {
      xOaMeta.defaultCurrentUser = true;
    }
    if (item.controlType === 'date' && item.defaultToday) {
      xOaMeta.defaultToday = true;
    }

    const prop: Record<string, unknown> = {
      ...item.rawSchemaExtras,
      title: item.title || key,
      'x-oa': xOaMeta,
    };
    if (item.description) {
      prop.description = item.description;
    }
    if (
      item.defaultValue !== undefined &&
      item.defaultValue !== '' &&
      item.controlType !== 'divider' &&
      item.controlType !== 'note'
    ) {
      prop.default = item.defaultValue;
    }

    const propUi: Record<string, unknown> = { ...item.rawUiExtras };
    const preservedOptions = {
      ...((propUi['ui:options'] ?? {}) as Record<string, unknown>),
    };
    delete preservedOptions.colSpan;
    if (Object.keys(preservedOptions).length) propUi['ui:options'] = preservedOptions;
    else delete propUi['ui:options'];
    if (item.placeholder) {
      propUi['ui:placeholder'] = item.placeholder;
    }
    if (item.readonly) {
      propUi['ui:readonly'] = true;
    }
    if (item.colSpan === 6) {
      const existingOpts = (propUi['ui:options'] ?? {}) as Record<string, unknown>;
      propUi['ui:options'] = { ...existingOpts, colSpan: 6 };
    }

    switch (item.controlType) {
      case 'text':
        prop.type = item.rawSchemaExtras.type === 'object' ? 'object' : 'string';
        if (item.minLength !== undefined) prop.minLength = item.minLength;
        if (item.maxLength !== undefined) prop.maxLength = item.maxLength;
        if (item.pattern) prop.pattern = item.pattern;
        if (item.format) prop.format = item.format;
        break;
      case 'textarea':
        prop.type = 'string';
        propUi['ui:widget'] = 'textarea';
        if (item.minLength !== undefined) prop.minLength = item.minLength;
        if (item.maxLength !== undefined) prop.maxLength = item.maxLength;
        break;
      case 'number':
        prop.type = item.rawSchemaExtras.type === 'integer' ? 'integer' : 'number';
        if (item.minimum !== undefined) prop.minimum = item.minimum;
        if (item.maximum !== undefined) prop.maximum = item.maximum;
        break;
      case 'currency': {
        prop.type = 'number';
        propUi['ui:widget'] = 'CurrencyWidget';
        if (item.minimum !== undefined) prop.minimum = item.minimum;
        if (item.maximum !== undefined) prop.maximum = item.maximum;
        if (
          item.showUppercaseRmb === false ||
          (item.decimalPlaces !== undefined && item.decimalPlaces !== 2) ||
          typeof ((propUi['ui:options'] ?? {}) as Record<string, unknown>)
            .showUppercaseRmb === 'boolean' ||
          typeof ((propUi['ui:options'] ?? {}) as Record<string, unknown>)
            .decimalPlaces === 'number'
        ) {
          const curOpts = (propUi['ui:options'] ?? {}) as Record<string, unknown>;
          propUi['ui:options'] = {
            ...curOpts,
            showUppercaseRmb: item.showUppercaseRmb !== false,
            decimalPlaces: item.decimalPlaces ?? 2,
          };
        }
        break;
      }
      case 'select': {
        prop.type = 'string';
        const originalEnum = item.rawSchemaExtras.enum;
        const sameEnum =
          Array.isArray(originalEnum) &&
          JSON.stringify(originalEnum.map(String)) === JSON.stringify(item.enumValues);
        prop.enum = sameEnum
          ? originalEnum
          : item.enumValues.length > 0
            ? item.enumValues
            : ['选项一'];
        if (sameEnum && typeof item.rawSchemaExtras.type === 'string')
          prop.type = item.rawSchemaExtras.type;
        if (item.displayStyle === 'radio') {
          propUi['ui:widget'] = 'radio';
        }
        break;
      }
      case 'multiselect':
        prop.type = 'array';
        prop.uniqueItems = true;
        prop.items = {
          type: 'string',
          enum: item.enumValues.length > 0 ? item.enumValues : ['选项一'],
        };
        if (item.displayStyle === 'checkboxes') {
          propUi['ui:widget'] = 'checkboxes';
        }
        break;
      case 'switch':
        prop.type = 'boolean';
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
        if (!item.multiple && propUi['ui:options']) {
          propUi['ui:options'] = {
            ...(propUi['ui:options'] as Record<string, unknown>),
            multiple: false,
          };
        }
        if (item.multiple) {
          prop.type = 'array';
          prop.items = { type: 'string' };
          const curOpts = (propUi['ui:options'] ?? {}) as Record<string, unknown>;
          propUi['ui:options'] = { ...curOpts, multiple: true };
        } else {
          prop.type = 'string';
        }
        propUi['ui:widget'] = 'UserPickerWidget';
        break;
      case 'dept':
        prop.type = 'string';
        propUi['ui:widget'] = 'DeptPickerWidget';
        break;
      case 'attachment':
        prop.type = 'array';
        if (item.maxItems !== undefined && item.maxItems > 0) {
          prop.maxItems = item.maxItems;
        }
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
      case 'subtable': {
        prop.type = 'array';
        const cols = item.subtableColumns ?? [];
        if (cols.length > 0) {
          const originalItems = (item.rawSchemaExtras.items ?? {}) as Record<
            string,
            unknown
          >;
          const originalProps = (originalItems.properties ?? {}) as Record<
            string,
            Record<string, unknown>
          >;
          const originalItemUi = (item.rawUiExtras.items ?? {}) as Record<
            string,
            Record<string, unknown>
          >;
          const itemProperties: Record<string, Record<string, unknown>> = {};
          const itemRequired: string[] = [];
          const itemUi: Record<string, Record<string, unknown>> = {};
          const summaryKeys: string[] = [];

          for (const col of cols) {
            const cKey = col.key.trim();
            if (!cKey) continue;
            const cProp: Record<string, unknown> = {
              ...(originalProps[cKey] ?? {}),
              title: col.title || cKey,
            };
            if (originalItemUi[cKey]) itemUi[cKey] = { ...originalItemUi[cKey] };
            if (col.required) itemRequired.push(cKey);
            if (col.type === 'number') {
              cProp.type = originalProps[cKey]?.type === 'integer' ? 'integer' : 'number';
              if (col.sum) summaryKeys.push(cKey);
            } else if (col.type === 'currency') {
              cProp.type = 'number';
              cProp.minimum = originalProps[cKey]?.minimum ?? 0;
              itemUi[cKey] = { ...itemUi[cKey], 'ui:widget': 'CurrencyWidget' };
              if (col.sum) summaryKeys.push(cKey);
            } else if (col.type === 'date') {
              cProp.type = 'string';
              cProp.format = 'date';
              itemUi[cKey] = { ...itemUi[cKey], 'ui:widget': 'DateWidget' };
            } else if (col.type === 'select') {
              cProp.type = 'string';
              const previousEnum = originalProps[cKey]?.enum;
              const sameNumericEnum = Array.isArray(previousEnum) && JSON.stringify(previousEnum.map(String)) === JSON.stringify(col.enumValues);
              if (sameNumericEnum && typeof originalProps[cKey]?.type === 'string') cProp.type = originalProps[cKey].type;
              cProp.enum = sameNumericEnum ? previousEnum :
                col.enumValues && col.enumValues.length > 0
                  ? col.enumValues
                  : ['选项一', '选项二'];
            } else {
              cProp.type = 'string';
            }
            itemProperties[cKey] = cProp;
          }

          prop.items = {
            ...originalItems,
            type: 'object',
            properties: itemProperties,
            required: itemRequired,
          };
          if (Object.keys(itemUi).length > 0) {
            propUi.items = itemUi;
          }
          delete xOaMeta.subtableSummaryKeys;
          if (summaryKeys.length > 0) {
            xOaMeta.subtableSummaryKeys = summaryKeys;
          }
        } else if (!prop.items) {
          prop.items = {
            type: 'object',
            properties: {
              itemName: { type: 'string', title: '项目名称' },
              amount: { type: 'number', title: '金额', minimum: 0 },
            },
          };
        }
        break;
      }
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
    if (
      item.linkage &&
      (item.linkage.whenField || (item.linkage.conditions ?? []).some((c) => c.whenField))
    ) {
      linkage[key] = item.linkage;
    }

    if (prop.type === 'array' && item.maxItems !== undefined)
      prop.maxItems = item.maxItems;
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

  const hasRules = Boolean(rules && rules.length > 0);
  const hasLegacyLinkage = rules === undefined && Object.keys(linkage).length > 0;
  if (formulas.length > 0 || hasRules || hasLegacyLinkage) {
    formSchema['x-oa'] = {
      ...((rootExtras['x-oa'] ?? {}) as Record<string, unknown>),
      ...(formulas.length > 0 ? { formulas } : {}),
      ...(hasRules ? { rules } : {}),
      ...(hasLegacyLinkage ? { linkage } : {}),
    };
  }

  return { formSchema, uiSchema };
}

export function renameFieldInRules(
  rules: OaFormRule[],
  oldKey: string,
  newKey: string,
): OaFormRule[] {
  if (!oldKey || !newKey || oldKey === newKey) return rules;

  const renameGroup = (group: OaConditionGroup): OaConditionGroup => ({
    ...group,
    rules: group.rules.map((child) =>
      isConditionGroup(child)
        ? renameGroup(child)
        : ({
            ...child,
            field: child.field === oldKey ? newKey : child.field,
          } satisfies OaConditionItem),
    ),
  });

  return rules.map((rule) => ({
    ...rule,
    condition: renameGroup(rule.condition),
    actions: rule.actions.map((action) => ({
      ...action,
      targetFields: action.targetFields.map((tf) =>
        tf === oldKey ? newKey : tf,
      ),
    })),
  }));
}

const ACTION_LABELS: Record<string, string> = {
  show: '显示',
  hide: '隐藏',
  require: '设为必填',
  optional: '设为非必填',
  readonly: '设为只读',
  editable: '设为可编辑',
  setValue: '赋值',
  clearValue: '清空',
};

const OP_LABELS: Record<string, string> = {
  eq: '等于',
  neq: '不等于',
  gt: '大于',
  gte: '大于等于',
  lt: '小于',
  lte: '小于等于',
  between: '介于',
  contains: '包含',
  notContains: '不包含',
  in: '属于',
  notIn: '不属于',
  isEmpty: '为空',
  isNotEmpty: '不为空',
};

export function summarizeFormRule(
  rule: OaFormRule,
  fieldLabelMap: Map<string, string>,
): string {
  const describeGroup = (g: OaConditionGroup): string => {
    const parts = g.rules.map((child) => {
      if (isConditionGroup(child)) return `(${describeGroup(child)})`;
      const fLabel = fieldLabelMap.get(child.field) ?? (child.field || '未选字段');
      const opLabel = OP_LABELS[child.operator] ?? child.operator;
      if (child.operator === 'isEmpty' || child.operator === 'isNotEmpty') {
        return `${fLabel} ${opLabel}`;
      }
      const valText = Array.isArray(child.value)
        ? child.value.join(', ')
        : String(child.value ?? '');
      return `${fLabel} ${opLabel} ${valText || '…'}`;
    });
    return parts.join(g.combinator === 'or' ? ' 或 ' : ' 且 ');
  };

  const condText = describeGroup(rule.condition) || '未配置条件';
  const actionParts = rule.actions.map((a) => {
    const aLabel = ACTION_LABELS[a.type] ?? a.type;
    const targets = a.targetFields
      .map((tf) => fieldLabelMap.get(tf) ?? tf)
      .join('、');
    return `${aLabel}「${targets || '未选字段'}」`;
  });
  return `当 ${condText} 时，${actionParts.join('；') || '无动作'}`;
}

export function controlsToConditionFields(
  controls: FormControlItem[],
  users?: Array<{ id: string; displayName: string }>,
): ConditionFieldMeta[] {
  return controls
    .filter((c) => c.controlType !== 'divider' && c.controlType !== 'note')
    .map((c) => {
      let valueType: ConditionFieldMeta['valueType'] = 'text';
      if (c.controlType === 'number' || c.controlType === 'currency') {
        valueType = 'number';
      } else if (c.controlType === 'switch') {
        valueType = 'boolean';
      } else if (c.controlType === 'date') {
        valueType = 'date';
      } else if (c.controlType === 'select') {
        valueType = 'select';
      } else if (c.controlType === 'multiselect') {
        valueType = 'multiselect';
      } else if (c.controlType === 'user') {
        valueType = 'user';
      }

      return {
        key: c.key,
        label: c.title || c.key,
        valueType,
        options:
          c.enumValues.length > 0
            ? c.enumValues.map((v) => ({ label: v, value: v }))
            : undefined,
        users: c.controlType === 'user' ? users : undefined,
      };
    });
}
