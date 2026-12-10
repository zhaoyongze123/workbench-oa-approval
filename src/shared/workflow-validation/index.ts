import {
  analyzeFormRules,
  isDataActionType,
  isStateActionType,
} from '../form-rules/index.js';
import { CONTROL_CATALOG } from '../form-design-capabilities.js';
import { FlowDefinitionV2Schema, type FlowNodeV2 } from '../../workflow/flow-model.js';
import {
  CONDITION_OPERATORS,
  conditionGroupToFeel,
  type ConditionFieldType,
} from './condition-feel.js';
import { collectFeelVariableReferences, validateFeelSyntax } from './feel.js';

export { conditionGroupToFeel } from './condition-feel.js';
export { evaluateSafeFeel, validateFeelSyntax } from './feel.js';
export { CONDITION_OPERATORS } from './condition-feel.js';

export interface DesignValidationIssue {
  code: string;
  path: string;
  message: string;
  suggestion?: string;
}

export interface FormDesignInput {
  formSchema: unknown;
  uiSchema?: unknown;
}

export interface WorkflowDesignInput extends FormDesignInput {
  flowDefinition: unknown;
}

const CONTROL_TYPES: ReadonlySet<string> = new Set(
  CONTROL_CATALOG.map((control) => control.type),
);
const UI_WIDGETS = new Set([
  'textarea',
  'select',
  'radio',
  'checkboxes',
  'hidden',
  'updown',
  'password',
  'email',
  'uri',
  'date',
  'datetime',
  'time',
  'range',
  'color',
  'CurrencyWidget',
  'DateWidget',
  'DateRangeWidget',
  'UserPickerWidget',
  'DeptPickerWidget',
  'AttachmentWidget',
]);
const UI_FIELDS = new Set(['DividerField', 'NoteField']);
export const FORM_RULE_ACTIONS: ReadonlySet<string> = new Set([
  'show',
  'hide',
  'require',
  'optional',
  'readonly',
  'editable',
  'setValue',
  'clearValue',
]);
export const HIDDEN_POLICIES: ReadonlySet<string> = new Set([
  'preserve',
  'clearOnSubmit',
  'clearOnHide',
]);
const LEGACY_LINKAGE_OPERATORS = new Set(['eq', 'neq', 'gt', 'lt', 'contains']);
const LEGACY_LINKAGE_ACTIONS = new Set(['show', 'hide', 'require', 'readonly']);
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function add(
  issues: DesignValidationIssue[],
  code: string,
  path: string,
  message: string,
  suggestion?: string,
) {
  issues.push({ code, path, message, ...(suggestion ? { suggestion } : {}) });
}

function rejectUnknownKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  path: string,
  issues: DesignValidationIssue[],
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key))
      add(
        issues,
        'UNKNOWN_CONFIGURATION_KEY',
        `${path}.${key}`,
        `配置字段「${key}」当前未被执行器识别。`,
        '移除该字段或先实现其运行语义。',
      );
  }
}

function getFormProperties(formSchema: unknown): Record<string, unknown> {
  return record(record(formSchema)?.properties) ?? {};
}

function feelFieldReferences(expression: string): string[] {
  const references = new Set<string>();
  const direct = /\bform\s*\.\s*([a-zA-Z_][a-zA-Z0-9_]*)/g;
  const bracket = /\bform\s*\[\s*['"]([^'"]+)['"]\s*\]/g;
  for (const regex of [direct, bracket]) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(expression)) !== null) references.add(match[1]!);
  }
  for (const reference of collectFeelVariableReferences(expression)) {
    references.add(reference);
  }
  return [...references];
}

function controlFields(properties: Record<string, unknown>): ConditionFieldType[] {
  return Object.entries(properties).map(([key, raw]) => {
    const prop = record(raw) ?? {};
    const xoa = record(prop['x-oa']) ?? {};
    const type = xoa.controlType;
    const valueType =
      type === 'user'
        ? 'user'
        : prop.type === 'number' || prop.type === 'integer' || type === 'currency'
          ? 'number'
          : prop.type === 'boolean' || type === 'switch'
            ? 'boolean'
            : prop.format === 'date' || prop.format === 'date-time' || type === 'date'
              ? 'date'
              : type === 'multiselect'
                ? 'multiselect'
                : Array.isArray(prop.enum)
                  ? 'select'
                  : 'text';
    return { key, valueType };
  });
}

function validateConditionGroup(
  group: unknown,
  fields: Set<string>,
  path: string,
  issues: DesignValidationIssue[],
  depth = 0,
): void {
  const value = record(group);
  if (
    !value ||
    (value.combinator !== 'and' && value.combinator !== 'or') ||
    !Array.isArray(value.rules)
  ) {
    add(issues, 'CONDITION_GROUP_INVALID', path, '条件组结构无效。');
    return;
  }
  if (depth > 20) {
    add(issues, 'CONDITION_GROUP_TOO_DEEP', path, '条件嵌套超过 20 层。');
    return;
  }
  if (value.rules.length === 0)
    add(issues, 'CONDITION_GROUP_EMPTY', path, '条件组至少需要一条规则。');
  value.rules.forEach((child, index) => {
    const childPath = `${path}.rules[${index}]`;
    if (record(child) && 'combinator' in (record(child) ?? {})) {
      validateConditionGroup(child, fields, childPath, issues, depth + 1);
      return;
    }
    rejectUnknownKeys(value, new Set(['id', 'combinator', 'rules']), path, issues);
    const item = record(child);
    if (!item || typeof item.field !== 'string' || !item.field.trim()) {
      add(
        issues,
        'CONDITION_FIELD_REQUIRED',
        `${childPath}.field`,
        '条件规则必须指定字段。',
      );
      return;
    }
    rejectUnknownKeys(
      item,
      new Set(['id', 'field', 'operator', 'value']),
      childPath,
      issues,
    );
    if (!fields.has(item.field))
      add(
        issues,
        'FIELD_REFERENCE_NOT_FOUND',
        `${childPath}.field`,
        `条件引用的字段「${item.field}」不存在。`,
      );
    if (typeof item.operator !== 'string' || !CONDITION_OPERATORS.has(item.operator)) {
      add(
        issues,
        'CONDITION_OPERATOR_UNSUPPORTED',
        `${childPath}.operator`,
        '条件运算符不受支持。',
      );
    }
    if (['gt', 'gte', 'lt', 'lte', 'between'].includes(String(item.operator))) {
      const validValue =
        item.operator === 'between'
          ? Array.isArray(item.value) &&
            item.value.length === 2 &&
            item.value.every((v) => typeof v === 'number' && Number.isFinite(v))
          : typeof item.value === 'number' && Number.isFinite(item.value);
      if (!validValue)
        add(
          issues,
          'CONDITION_VALUE_INVALID',
          `${childPath}.value`,
          '数值比较需要有效数字，区间必须包含两个数字。',
        );
    }
    if (
      ['contains', 'notContains', 'in', 'notIn'].includes(String(item.operator)) &&
      !(typeof item.value === 'string' || Array.isArray(item.value))
    ) {
      add(
        issues,
        'CONDITION_VALUE_INVALID',
        `${childPath}.value`,
        '集合或文本比较需要字符串或数组值。',
      );
    }
  });
}

function validateRuleStructure(
  formSchema: Record<string, unknown>,
  properties: Record<string, unknown>,
  issues: DesignValidationIssue[],
): void {
  const xoa = record(formSchema['x-oa']) ?? {};
  const fields = new Set(Object.keys(properties));
  const rules = xoa.rules;
  if (rules !== undefined) {
    if (!Array.isArray(rules)) {
      add(issues, 'FORM_RULES_INVALID', 'formSchema.x-oa.rules', '表单规则必须是数组。');
    } else {
      const ids = new Set<string>();
      rules.forEach((rawRule, index) => {
        const path = `formSchema.x-oa.rules[${index}]`;
        const rule = record(rawRule);
        if (!rule) {
          add(issues, 'FORM_RULE_INVALID', path, '表单规则结构无效。');
          return;
        }
        rejectUnknownKeys(
          rule,
          new Set(['id', 'name', 'enabled', 'condition', 'actions', 'hiddenValuePolicy']),
          path,
          issues,
        );
        if (typeof rule.id !== 'string' || !rule.id.trim())
          add(issues, 'FORM_RULE_ID_REQUIRED', `${path}.id`, '表单规则需要稳定 ID。');
        else if (ids.has(rule.id))
          add(
            issues,
            'FORM_RULE_ID_DUPLICATE',
            `${path}.id`,
            `表单规则 ID「${rule.id}」重复。`,
          );
        else ids.add(rule.id);
        if (typeof rule.name !== 'string' || !rule.name.trim())
          add(
            issues,
            'FORM_RULE_NAME_REQUIRED',
            `${path}.name`,
            '表单规则名称不能为空。',
          );
        if (typeof rule.enabled !== 'boolean')
          add(
            issues,
            'FORM_RULE_ENABLED_INVALID',
            `${path}.enabled`,
            '表单规则 enabled 必须是布尔值。',
          );
        if (
          rule.hiddenValuePolicy !== undefined &&
          !HIDDEN_POLICIES.has(String(rule.hiddenValuePolicy))
        )
          add(
            issues,
            'HIDDEN_VALUE_POLICY_UNSUPPORTED',
            `${path}.hiddenValuePolicy`,
            '隐藏值策略不受支持。',
          );
        validateConditionGroup(rule.condition, fields, `${path}.condition`, issues);
        if (!Array.isArray(rule.actions) || rule.actions.length === 0) {
          add(
            issues,
            'FORM_RULE_ACTIONS_REQUIRED',
            `${path}.actions`,
            '已配置的表单规则至少需要一个动作。',
          );
          return;
        }
        rule.actions.forEach((rawAction, actionIndex) => {
          const actionPath = `${path}.actions[${actionIndex}]`;
          const action = record(rawAction);
          if (
            !action ||
            typeof action.type !== 'string' ||
            !FORM_RULE_ACTIONS.has(action.type)
          ) {
            add(
              issues,
              'FORM_RULE_ACTION_UNSUPPORTED',
              `${actionPath}.type`,
              '表单规则动作不受支持。',
            );
            return;
          }
          rejectUnknownKeys(
            action,
            new Set(['type', 'targetFields', 'value']),
            actionPath,
            issues,
          );
          if (!Array.isArray(action.targetFields) || action.targetFields.length === 0) {
            add(
              issues,
              'FORM_RULE_TARGET_REQUIRED',
              `${actionPath}.targetFields`,
              '规则动作至少需要一个目标字段。',
            );
            return;
          }
          action.targetFields.forEach((key, targetIndex) => {
            if (typeof key !== 'string' || !fields.has(key))
              add(
                issues,
                'FIELD_REFERENCE_NOT_FOUND',
                `${actionPath}.targetFields[${targetIndex}]`,
                `规则目标字段「${String(key)}」不存在。`,
              );
          });
          if (
            isDataActionType(action.type) &&
            action.type === 'setValue' &&
            !('value' in action)
          ) {
            add(
              issues,
              'FORM_RULE_VALUE_REQUIRED',
              `${actionPath}.value`,
              '赋值动作需要 value。',
            );
          }
          if (!isDataActionType(action.type) && !isStateActionType(action.type))
            add(
              issues,
              'FORM_RULE_ACTION_UNSUPPORTED',
              `${actionPath}.type`,
              '表单规则动作不受支持。',
            );
        });
      });
    }
  }

  if (xoa.linkage !== undefined) {
    const linkage = record(xoa.linkage);
    if (!linkage)
      add(
        issues,
        'LEGACY_LINKAGE_INVALID',
        'formSchema.x-oa.linkage',
        '旧版联动配置必须是对象。',
      );
    else
      for (const [target, rawLinkage] of Object.entries(linkage)) {
        const path = `formSchema.x-oa.linkage.${target}`;
        const rule = record(rawLinkage);
        if (!rule) {
          add(issues, 'LEGACY_LINKAGE_INVALID', path, '旧版联动规则结构无效。');
          continue;
        }
        rejectUnknownKeys(
          rule,
          new Set(['whenField', 'op', 'value', 'action', 'match', 'conditions']),
          path,
          issues,
        );
        if (!fields.has(target))
          add(
            issues,
            'FIELD_REFERENCE_NOT_FOUND',
            path,
            `联动目标字段「${target}」不存在。`,
          );
        if (typeof rule.action !== 'string' || !LEGACY_LINKAGE_ACTIONS.has(rule.action))
          add(
            issues,
            'FORM_RULE_ACTION_UNSUPPORTED',
            `${path}.action`,
            '旧版联动动作不受支持。',
          );
        if (rule.match !== undefined && rule.match !== 'all' && rule.match !== 'any')
          add(
            issues,
            'LEGACY_LINKAGE_MATCH_INVALID',
            `${path}.match`,
            '联动条件组合方式只能是 all 或 any。',
          );
        const conditions =
          Array.isArray(rule.conditions) && rule.conditions.length
            ? rule.conditions
            : [{ whenField: rule.whenField, op: rule.op, value: rule.value }];
        if (rule.conditions !== undefined && !Array.isArray(rule.conditions))
          add(
            issues,
            'LEGACY_LINKAGE_CONDITIONS_INVALID',
            `${path}.conditions`,
            '旧版联动 conditions 必须是数组。',
          );
        for (const [index, rawCondition] of conditions.entries()) {
          const condition = record(rawCondition);
          const conditionPath = `${path}.conditions[${index}]`;
          if (
            !condition ||
            typeof condition.whenField !== 'string' ||
            !condition.whenField.trim()
          ) {
            add(
              issues,
              'CONDITION_FIELD_REQUIRED',
              `${conditionPath}.whenField`,
              '联动条件需要引用字段。',
            );
            continue;
          }
          if (!fields.has(condition.whenField))
            add(
              issues,
              'FIELD_REFERENCE_NOT_FOUND',
              `${conditionPath}.whenField`,
              `联动条件字段「${condition.whenField}」不存在。`,
            );
          if (
            typeof condition.op !== 'string' ||
            !LEGACY_LINKAGE_OPERATORS.has(condition.op)
          )
            add(
              issues,
              'CONDITION_OPERATOR_UNSUPPORTED',
              `${conditionPath}.op`,
              '旧版联动运算符不受支持。',
            );
          if (typeof condition.value !== 'string')
            add(
              issues,
              'CONDITION_VALUE_INVALID',
              `${conditionPath}.value`,
              '旧版联动比较值必须是字符串。',
            );
        }
      }
  }

  const formulas = xoa.formulas;
  if (formulas !== undefined) {
    const entries = Array.isArray(formulas)
      ? formulas.map((formula, index) => [String(index), formula] as const)
      : record(formulas)
        ? Object.entries(record(formulas)!)
        : null;
    if (!entries)
      add(
        issues,
        'FORMULAS_INVALID',
        'formSchema.x-oa.formulas',
        '公式必须是对象或数组。',
      );
    else
      entries.forEach(([key, rawFormula]) => {
        const formula = record(rawFormula);
        const target = formula ? formula.targetKey : key;
        const feel = formula ? formula.feel : rawFormula;
        const path = `formSchema.x-oa.formulas.${key}`;
        if (typeof target !== 'string' || !fields.has(target))
          add(
            issues,
            'FIELD_REFERENCE_NOT_FOUND',
            `${path}.targetKey`,
            `公式目标字段「${String(target)}」不存在。`,
          );
        if (formula)
          rejectUnknownKeys(formula, new Set(['targetKey', 'feel']), path, issues);
        if (typeof feel !== 'string' || !feel.trim()) {
          add(issues, 'FORMULA_INVALID', path, '公式表达式不能为空。');
          return;
        }
        try {
          validateFeelSyntax(feel);
        } catch (error) {
          add(
            issues,
            'FEEL_SYNTAX_INVALID',
            `${path}.feel`,
            error instanceof Error ? error.message : 'FEEL 语法无效。',
          );
        }
        for (const ref of feelFieldReferences(feel))
          if (!fields.has(ref))
            add(
              issues,
              'FIELD_REFERENCE_NOT_FOUND',
              `${path}.feel`,
              `公式引用字段「${ref}」不存在。`,
            );
      });
  }

  try {
    const analysis = analyzeFormRules(formSchema);
    for (const missing of analysis.missingRefs)
      add(
        issues,
        'FIELD_REFERENCE_NOT_FOUND',
        `formSchema.x-oa.rules.${missing.ruleId}`,
        `规则引用字段「${missing.fieldKey}」不存在。`,
      );
    for (const cycle of analysis.cycles)
      add(
        issues,
        'FORM_RULE_CYCLE',
        'formSchema.x-oa',
        `表单公式或规则存在循环依赖：${cycle.join(' → ')}。`,
      );
  } catch (error) {
    add(
      issues,
      'FORM_RULE_ANALYSIS_FAILED',
      'formSchema.x-oa',
      error instanceof Error ? error.message : '表单规则分析失败。',
    );
  }
}

export function validateFormDesign(input: FormDesignInput): DesignValidationIssue[] {
  const issues: DesignValidationIssue[] = [];
  const schema = record(input.formSchema);
  if (!schema) {
    add(issues, 'FORM_SCHEMA_INVALID', 'formSchema', '表单 Schema 必须是对象。');
    return issues;
  }
  const properties = getFormProperties(schema);
  const uiSchema = input.uiSchema === undefined ? {} : record(input.uiSchema);
  if (!uiSchema) add(issues, 'UI_SCHEMA_INVALID', 'uiSchema', 'UI Schema 必须是对象。');

  if (schema.type !== 'object')
    add(
      issues,
      'FORM_SCHEMA_TYPE_UNSUPPORTED',
      'formSchema.type',
      '当前表单根节点必须是 object。',
    );
  if (!schema.properties || !record(schema.properties))
    add(
      issues,
      'FORM_SCHEMA_PROPERTIES_REQUIRED',
      'formSchema.properties',
      '表单需要 properties 字段。',
    );

  for (const [key, rawProperty] of Object.entries(properties)) {
    const path = `formSchema.properties.${key}`;
    const property = record(rawProperty);
    if (!property) {
      add(issues, 'FORM_PROPERTY_INVALID', path, '字段 Schema 必须是对象。');
      continue;
    }
    const xoa = record(property['x-oa']) ?? {};
    if (xoa.controlType !== undefined && !CONTROL_TYPES.has(String(xoa.controlType))) {
      add(
        issues,
        'CONTROL_TYPE_UNSUPPORTED',
        `${path}.x-oa.controlType`,
        `控件「${String(xoa.controlType)}」不受支持。`,
        '选择设计器已支持的控件类型。',
      );
    }
    const controlType = xoa.controlType;
    const type = property.type;
    if (controlType === 'number' || controlType === 'currency') {
      if (type !== 'number' && type !== 'integer')
        add(
          issues,
          'CONTROL_SCHEMA_MISMATCH',
          `${path}.type`,
          `控件 ${controlType} 需要 number 或 integer Schema。`,
        );
    } else if (controlType === 'switch' && type !== 'boolean') {
      add(
        issues,
        'CONTROL_SCHEMA_MISMATCH',
        `${path}.type`,
        '开关控件需要 boolean Schema。',
      );
    } else if (controlType === 'select' && !Array.isArray(property.enum)) {
      add(issues, 'CONTROL_SCHEMA_MISMATCH', `${path}.enum`, '单选控件需要配置 enum。');
    } else if (
      controlType === 'multiselect' &&
      (type !== 'array' || !Array.isArray(record(property.items)?.enum))
    ) {
      add(
        issues,
        'CONTROL_SCHEMA_MISMATCH',
        `${path}.items.enum`,
        '多选控件需要 array Schema 和 items.enum。',
      );
    } else if (
      controlType === 'date' &&
      (type !== 'string' || property.format !== 'date')
    ) {
      add(
        issues,
        'CONTROL_SCHEMA_MISMATCH',
        `${path}.format`,
        '日期控件需要 string/date Schema。',
      );
    } else if (controlType === 'user' && type !== 'string' && type !== 'array') {
      add(
        issues,
        'CONTROL_SCHEMA_MISMATCH',
        `${path}.type`,
        '选人控件需要 string 或 array Schema。',
      );
    } else if (controlType === 'dept' && type !== 'string' && type !== 'array') {
      add(
        issues,
        'CONTROL_SCHEMA_MISMATCH',
        `${path}.type`,
        '选部门控件需要 string 或 array Schema。',
      );
    } else if (
      controlType === 'subtable' &&
      (type !== 'array' || record(record(property.items)?.properties) === null)
    ) {
      add(
        issues,
        'CONTROL_SCHEMA_MISMATCH',
        `${path}.items.properties`,
        '明细子表需要 array<object> Schema。',
      );
    }

    const fieldUi = record(uiSchema?.[key]);
    const widget = fieldUi?.['ui:widget'];
    if (widget !== undefined && (typeof widget !== 'string' || !UI_WIDGETS.has(widget))) {
      add(
        issues,
        'UI_WIDGET_UNSUPPORTED',
        `uiSchema.${key}.ui:widget`,
        `UI 控件「${String(widget)}」未注册。`,
      );
    }
    const uiField = fieldUi?.['ui:field'];
    if (
      uiField !== undefined &&
      (typeof uiField !== 'string' || !UI_FIELDS.has(uiField))
    ) {
      add(
        issues,
        'UI_FIELD_UNSUPPORTED',
        `uiSchema.${key}.ui:field`,
        `UI 字段「${String(uiField)}」未注册。`,
      );
    }
  }
  if (Array.isArray(uiSchema?.['ui:order'])) {
    const order = uiSchema['ui:order'] as unknown[];
    const seen = new Set<string>();
    order.forEach((key, index) => {
      if (typeof key !== 'string' || (key !== '*' && !Object.hasOwn(properties, key)))
        add(
          issues,
          'UI_ORDER_FIELD_NOT_FOUND',
          `uiSchema.ui:order[${index}]`,
          `排序字段「${String(key)}」不存在。`,
        );
      if (typeof key === 'string' && seen.has(key))
        add(
          issues,
          'UI_ORDER_DUPLICATE',
          `uiSchema.ui:order[${index}]`,
          `排序字段「${key}」重复。`,
        );
      if (typeof key === 'string') seen.add(key);
    });
  } else if (uiSchema?.['ui:order'] !== undefined) {
    add(issues, 'UI_ORDER_INVALID', 'uiSchema.ui:order', 'ui:order 必须是字符串数组。');
  }
  if (uiSchema) {
    const rootUiKeys = new Set([
      'ui:order',
      'ui:options',
      'ui:field',
      'ui:globalOptions',
      'ui:submitButtonOptions',
    ]);
    for (const key of Object.keys(uiSchema)) {
      if (!Object.hasOwn(properties, key) && !rootUiKeys.has(key))
        add(
          issues,
          'UI_FIELD_NOT_FOUND',
          `uiSchema.${key}`,
          `UI 配置引用的表单字段「${key}」不存在。`,
        );
    }
  }

  validateRuleStructure(schema, properties, issues);
  return issues;
}

interface RawFlowNode {
  value: Record<string, unknown>;
  path: string;
  depth: number;
  containerKind?: string;
}

function preflightFlow(input: unknown, issues: DesignValidationIssue[]): void {
  const root = record(input);
  if (!root) {
    add(
      issues,
      'FLOW_DEFINITION_INVALID',
      'flowDefinition',
      '流程定义必须包含 nodes 数组。',
    );
    return;
  }
  if (root.schemaVersion !== 2)
    add(
      issues,
      'FLOW_VERSION_UNSUPPORTED',
      'flowDefinition.schemaVersion',
      '发布与模拟校验当前仅支持 FlowDefinition V2；V1 草稿可继续读取和编辑，但不能通过 V2 发布校验。',
    );
  rejectUnknownKeys(root, new Set(['schemaVersion', 'nodes']), 'flowDefinition', issues);
  if (!Array.isArray(root.nodes)) {
    add(
      issues,
      'FLOW_DEFINITION_INVALID',
      'flowDefinition',
      '流程定义必须包含 nodes 数组。',
    );
    return;
  }
  if (root.nodes.length > 100)
    add(
      issues,
      'FLOW_NODE_LIMIT_EXCEEDED',
      'flowDefinition.nodes',
      '流程总节点数不能超过 100。',
    );
  const stack: RawFlowNode[] = root.nodes.map((node, index) => ({
    value: record(node) ?? {},
    path: `flowDefinition.nodes[${index}]`,
    depth: 1,
  }));
  let count = 0;
  while (stack.length) {
    const current = stack.pop()!;
    count += 1;
    if (count > 100) {
      add(
        issues,
        'FLOW_NODE_LIMIT_EXCEEDED',
        'flowDefinition',
        '流程（含分支）总节点数不能超过 100。',
      );
      return;
    }
    if (current.depth > 20)
      add(issues, 'FLOW_DEPTH_LIMIT_EXCEEDED', current.path, '流程嵌套不能超过 20 层。');
    rejectUnknownKeys(
      current.value,
      new Set(['id', 'kind', 'data', 'branches']),
      current.path,
      issues,
    );
    const data = record(current.value.data);
    if (data)
      rejectUnknownKeys(
        data,
        new Set([
          'title',
          'assigneeType',
          'assigneeIds',
          'assigneeGroupIds',
          'assigneeRole',
          'managerLevel',
          'formFieldKey',
          'mode',
          'emptyApproverPolicy',
          'fallbackUserId',
          'duplicatePolicy',
          'timeoutHours',
          'conditionFeel',
          'conditionGroup',
          'returnPolicy',
          'returnTargetStageId',
          'actionPermissions',
          'fieldPermissions',
        ]),
        `${current.path}.data`,
        issues,
      );
    const actionPermissions = record(data?.actionPermissions);
    if (actionPermissions)
      rejectUnknownKeys(
        actionPermissions,
        new Set(['approve', 'reject', 'transfer', 'comment']),
        `${current.path}.data.actionPermissions`,
        issues,
      );
    const branches = current.value.branches;
    if (branches !== undefined && !Array.isArray(branches)) {
      add(
        issues,
        'FLOW_BRANCHES_INVALID',
        `${current.path}.branches`,
        'branches 必须是数组。',
      );
      continue;
    }
    if (Array.isArray(branches)) {
      branches.forEach((branch, index) =>
        stack.push({
          value: record(branch) ?? {},
          path: `${current.path}.branches[${index}]`,
          depth: current.depth + 1,
          containerKind:
            typeof current.value.kind === 'string' ? current.value.kind : undefined,
        }),
      );
    }
  }
}

function sanitizedId(id: string): string {
  return id;
}

function normalizeFeel(expression: string): string {
  return expression.trim().replace(/^=/, '').replace(/\s+/g, ' ');
}

export function validateFlowDesign(input: WorkflowDesignInput): DesignValidationIssue[] {
  const issues: DesignValidationIssue[] = [];
  preflightFlow(input.flowDefinition, issues);
  if (
    issues.some(
      (issue) =>
        issue.code === 'FLOW_DEFINITION_INVALID' ||
        issue.code === 'FLOW_VERSION_UNSUPPORTED' ||
        issue.code.startsWith('FLOW_NODE_LIMIT') ||
        issue.code.startsWith('FLOW_DEPTH_LIMIT') ||
        issue.code === 'FLOW_BRANCHES_INVALID',
    )
  )
    return issues;

  const parsed = FlowDefinitionV2Schema.safeParse(input.flowDefinition);
  if (!parsed.success) {
    for (const issue of parsed.error.issues)
      add(
        issues,
        'FLOW_NODE_INVALID',
        `flowDefinition.${issue.path.join('.')}`,
        issue.message,
      );
    return issues;
  }
  const flow = parsed.data;
  const properties = getFormProperties(input.formSchema);
  const fieldKeys = new Set(Object.keys(properties));
  const fieldMeta = controlFields(properties);
  const nodes: Array<{ node: FlowNodeV2; path: string; parent?: string }> = [];
  const stack: Array<{ node: FlowNodeV2; path: string; parent?: string }> =
    flow.nodes.map((node, index) => ({ node, path: `flowDefinition.nodes[${index}]` }));
  while (stack.length) {
    const current = stack.pop()!;
    nodes.push(current);
    current.node.branches?.forEach((node, index) =>
      stack.push({
        node,
        path: `${current.path}.branches[${index}]`,
        parent: current.node.kind,
      }),
    );
  }

  const declaredIds = new Map<string, string>();
  const generatedIds = new Map<string, string>();
  const rememberGenerated = (id: string, path: string) => {
    const prior = generatedIds.get(id);
    if (prior)
      add(
        issues,
        'BPMN_ID_COLLISION',
        path,
        `编译生成的 BPMN ID「${id}」与 ${prior} 冲突。`,
      );
    else generatedIds.set(id, path);
  };
  let actionableCount = 0;
  const stageIds = new Set(
    nodes
      .filter(({ node }) => node.kind === 'approval' || node.kind === 'handling')
      .map(({ node }) => node.id),
  );
  const topStarts = flow.nodes.filter((node) => node.kind === 'start');
  const topEnds = flow.nodes.filter((node) => node.kind === 'end');
  if (topStarts.length !== 1 || flow.nodes[0]?.kind !== 'start')
    add(
      issues,
      'FLOW_START_INVALID',
      'flowDefinition.nodes',
      '流程必须且只能以一个 start 节点开始。',
    );
  if (topEnds.length !== 1 || flow.nodes.at(-1)?.kind !== 'end')
    add(
      issues,
      'FLOW_END_INVALID',
      'flowDefinition.nodes',
      '流程必须且只能以一个 end 节点结束。',
    );
  if (!nodes.some(({ node }) => node.kind === 'approval' || node.kind === 'handling'))
    add(
      issues,
      'FLOW_ACTIONABLE_REQUIRED',
      'flowDefinition.nodes',
      '流程至少需要一个审批或办理节点。',
    );

  for (const { node, path, parent } of nodes) {
    const declared = declaredIds.get(node.id);
    if (declared)
      add(
        issues,
        'FLOW_NODE_ID_DUPLICATE',
        `${path}.id`,
        `节点 ID「${node.id}」与 ${declared} 重复。`,
      );
    else declaredIds.set(node.id, path);
    const sid = sanitizedId(node.id);
    if (node.kind === 'approval' || node.kind === 'handling') {
      actionableCount += 1;
      rememberGenerated(sid, path);
    } else if (node.kind === 'cc') {
      rememberGenerated(`cc_${sid.replace(/^cc_/, '')}`, path);
    } else if (node.kind === 'condition_split') {
      rememberGenerated(`xgw_split_${sid}`, path);
      rememberGenerated(`xgw_join_${sid}`, path);
      (node.branches ?? [])
        .filter((branch) => (branch.branches ?? []).length > 0)
        .forEach((branch) =>
          rememberGenerated(`xgw_b_${branch.id}`, `${path}.branches.${branch.id}`),
        );
    } else if (node.kind === 'parallel_split') {
      rememberGenerated(`pgw_fork_${sid}`, path);
      rememberGenerated(`pgw_join_${sid}`, path);
      (node.branches ?? [])
        .filter((branch) => (branch.branches ?? []).length > 0)
        .forEach((branch) =>
          rememberGenerated(`xgw_pb_${branch.id}`, `${path}.branches.${branch.id}`),
        );
    }
    if (node.kind === 'start' || node.kind === 'end') {
      if (parent)
        add(
          issues,
          'FLOW_TERMINAL_NESTED',
          `${path}.kind`,
          'start/end 只能位于顶层流程。',
        );
      if (node.branches?.length)
        add(
          issues,
          'FLOW_TERMINAL_BRANCHES',
          `${path}.branches`,
          'start/end 节点不能包含分支。',
        );
    }
    if (node.kind === 'condition_branch' && parent !== 'condition_split')
      add(
        issues,
        'FLOW_BRANCH_KIND_INVALID',
        `${path}.kind`,
        'condition_branch 必须直接属于 condition_split。',
      );
    if (node.kind === 'parallel_branch' && parent !== 'parallel_split')
      add(
        issues,
        'FLOW_BRANCH_KIND_INVALID',
        `${path}.kind`,
        'parallel_branch 必须直接属于 parallel_split。',
      );
    if (
      (node.kind === 'condition_split' || node.kind === 'parallel_split') &&
      (!node.branches || node.branches.length < 2)
    )
      add(
        issues,
        'FLOW_BRANCH_COUNT_INVALID',
        `${path}.branches`,
        '分支节点至少需要两条分支。',
      );
    if (node.kind === 'condition_split') {
      const branches = node.branches ?? [];
      const defaults = branches.filter((branch) => !branch.data.conditionFeel?.trim());
      if (branches.some((branch) => branch.kind !== 'condition_branch'))
        add(
          issues,
          'FLOW_BRANCH_KIND_INVALID',
          `${path}.branches`,
          '条件网关只能包含 condition_branch。',
        );
      if (defaults.length !== 1)
        add(
          issues,
          'FLOW_DEFAULT_BRANCH_COUNT',
          `${path}.branches`,
          `条件网关必须恰好包含一个默认分支；当前为 ${defaults.length} 个。`,
        );
    }
    if (
      node.kind === 'parallel_split' &&
      (node.branches ?? []).some((branch) => branch.kind !== 'parallel_branch')
    )
      add(
        issues,
        'FLOW_BRANCH_KIND_INVALID',
        `${path}.branches`,
        '并行网关只能包含 parallel_branch。',
      );
    if (node.kind !== 'condition_branch' && node.data.conditionFeel?.trim())
      add(
        issues,
        'FLOW_CONDITION_LOCATION_INVALID',
        `${path}.data.conditionFeel`,
        'FEEL 条件只能配置在条件分支上。',
      );

    if (node.kind === 'condition_branch' && node.data.conditionFeel?.trim()) {
      try {
        validateFeelSyntax(node.data.conditionFeel);
        for (const field of feelFieldReferences(node.data.conditionFeel))
          if (!fieldKeys.has(field))
            add(
              issues,
              'FIELD_REFERENCE_NOT_FOUND',
              `${path}.data.conditionFeel`,
              `流程条件引用字段「${field}」不存在。`,
            );
      } catch (error) {
        add(
          issues,
          'FEEL_SYNTAX_INVALID',
          `${path}.data.conditionFeel`,
          error instanceof Error ? error.message : 'FEEL 语法无效。',
        );
      }
    }

    if (node.kind === 'condition_branch' && node.data.conditionGroup !== undefined) {
      validateConditionGroup(
        node.data.conditionGroup,
        fieldKeys,
        `${path}.data.conditionGroup`,
        issues,
      );
      const feel = conditionGroupToFeel(node.data.conditionGroup, fieldMeta);
      if (feel === null)
        add(
          issues,
          'CONDITION_GROUP_INVALID',
          `${path}.data.conditionGroup`,
          '条件组不能转换为受支持的 FEEL 表达式。',
        );
      else if (!node.data.conditionFeel?.trim())
        add(
          issues,
          'CONDITION_FEEL_REQUIRED',
          `${path}.data.conditionFeel`,
          'conditionGroup 仅作设计器条件编辑数据；必须同时提供同义的 conditionFeel 执行表达式。',
        );
      else if (normalizeFeel(feel) !== normalizeFeel(node.data.conditionFeel))
        add(
          issues,
          'CONDITION_REPRESENTATIONS_MISMATCH',
          `${path}.data.conditionGroup`,
          '条件组与运行时 FEEL 不一致。',
          '统一更新条件组与 FEEL 表达式。',
        );
    }

    if (node.kind === 'approval' || node.kind === 'handling' || node.kind === 'cc') {
      const type = node.data.assigneeType ?? 'users';
      if (node.data.emptyApproverPolicy === 'fallback_user' && !node.data.fallbackUserId)
        add(
          issues,
          'FALLBACK_USER_REQUIRED',
          `${path}.data.fallbackUserId`,
          '指定人员兜底必须配置有效的兜底人员。',
        );

      if (
        type === 'users' &&
        !node.data.assigneeIds?.length &&
        !node.data.emptyApproverPolicy
      )
        add(
          issues,
          'ASSIGNEE_REQUIRED',
          `${path}.data.assigneeIds`,
          '指定成员策略至少需要一个成员。',
        );
      if (type === 'user_group' && !node.data.assigneeGroupIds?.length)
        add(
          issues,
          'ASSIGNEE_GROUP_REQUIRED',
          `${path}.data.assigneeGroupIds`,
          '用户组策略至少需要一个用户组。',
        );
      if (type === 'role' && !node.data.assigneeRole?.trim())
        add(
          issues,
          'ASSIGNEE_ROLE_REQUIRED',
          `${path}.data.assigneeRole`,
          '角色策略需要角色标识。',
        );
      if (type === 'multi_manager' && !node.data.managerLevel)
        add(
          issues,
          'MANAGER_LEVEL_REQUIRED',
          `${path}.data.managerLevel`,
          '多级主管策略需要主管层级。',
        );
      if (type === 'form_user') {
        const key = node.data.formFieldKey?.trim();
        if (!key)
          add(
            issues,
            'FORM_USER_FIELD_REQUIRED',
            `${path}.data.formFieldKey`,
            '表单联系人策略需要字段。',
          );
        else if (!fieldKeys.has(key))
          add(
            issues,
            'FIELD_REFERENCE_NOT_FOUND',
            `${path}.data.formFieldKey`,
            `表单联系人字段「${key}」不存在。`,
          );
        else if (record(record(properties[key])?.['x-oa'])?.controlType !== 'user')
          add(
            issues,
            'FORM_USER_FIELD_TYPE_INVALID',
            `${path}.data.formFieldKey`,
            '表单联系人策略只能引用选人控件。',
          );
      }
      for (const key of Object.keys(node.data.fieldPermissions ?? {}))
        if (!fieldKeys.has(key))
          add(
            issues,
            'FIELD_REFERENCE_NOT_FOUND',
            `${path}.data.fieldPermissions.${key}`,
            `字段权限引用字段「${key}」不存在。`,
          );
      if (node.data.returnPolicy === 'return_to_stage') {
        const target = node.data.returnTargetStageId;
        if (!target)
          add(
            issues,
            'RETURN_TARGET_REQUIRED',
            `${path}.data.returnTargetStageId`,
            '指定退回节点策略需要目标节点。',
          );
        else if (!stageIds.has(target) || target === node.id)
          add(
            issues,
            'RETURN_TARGET_INVALID',
            `${path}.data.returnTargetStageId`,
            '退回目标必须是其他审批或办理节点。',
          );
      }
    }

    for (const key of Object.keys(node.data as unknown as Record<string, unknown>)) {
      if (key.startsWith('x-oa:'))
        add(
          issues,
          'FLOW_EXTENSION_UNSUPPORTED',
          `${path}.data.${key}`,
          '流程节点扩展字段未被执行引擎识别。',
        );
    }
  }

  for (const [id, path] of generatedIds) {
    if (['start_event', 'end_event'].includes(id) || /^flow_\d+$/.test(id))
      add(issues, 'BPMN_ID_RESERVED', path, `节点映射 ID「${id}」占用了编译器保留名称。`);
  }
  if (actionableCount === 0)
    add(
      issues,
      'FLOW_ACTIONABLE_REQUIRED',
      'flowDefinition.nodes',
      '流程至少需要一个审批或办理节点。',
    );
  return issues;
}

export function validateTemplateDesign(
  input: WorkflowDesignInput,
): DesignValidationIssue[] {
  return [...validateFormDesign(input), ...validateFlowDesign(input)];
}
