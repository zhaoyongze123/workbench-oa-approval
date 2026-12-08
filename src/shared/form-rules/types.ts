export type OaConditionOperator =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between'
  | 'contains'
  | 'notContains'
  | 'in'
  | 'notIn'
  | 'isEmpty'
  | 'isNotEmpty';

export interface OaConditionItem {
  id?: string;
  field: string;
  operator: OaConditionOperator;
  value?: unknown;
}

export interface OaConditionGroup {
  id?: string;
  combinator: 'and' | 'or';
  rules: Array<OaConditionItem | OaConditionGroup>;
}

export type OaStateActionType =
  | 'show'
  | 'hide'
  | 'require'
  | 'optional'
  | 'readonly'
  | 'editable';

export type OaDataActionType = 'setValue' | 'clearValue';

export type OaRuleActionType = OaStateActionType | OaDataActionType;

export interface OaRuleAction {
  type: OaRuleActionType;
  targetFields: string[];
  value?: unknown;
}

export type HiddenValuePolicy = 'preserve' | 'clearOnSubmit' | 'clearOnHide';

export interface OaFormRule {
  id: string;
  name: string;
  enabled: boolean;
  condition: OaConditionGroup;
  actions: OaRuleAction[];
  hiddenValuePolicy?: HiddenValuePolicy;
}

export type LegacyLinkageOp = 'eq' | 'neq' | 'gt' | 'lt' | 'contains';

export interface LegacyOaLinkageCondition {
  whenField: string;
  op: LegacyLinkageOp;
  value: string;
}

export interface LegacyOaLinkageRule {
  whenField: string;
  op: LegacyLinkageOp;
  value: string;
  action: 'show' | 'hide' | 'require' | 'readonly';
  match?: 'all' | 'any';
  conditions?: LegacyOaLinkageCondition[];
}

export interface NormalizedFormula {
  targetKey: string;
  feel: string;
}

export type RuleEvaluationPhase = 'editing' | 'submit';

export type StageFieldPermission = 'editable' | 'readonly' | 'hidden';

export interface RuleConflictWarning {
  targetField: string;
  kind:
    | 'visibility-conflict'
    | 'required-conflict'
    | 'readonly-conflict'
    | 'multi-data-writer';
  ruleIds: string[];
  message: string;
}

export interface MissingRuleReference {
  ruleId: string;
  ruleName: string;
  fieldKey: string;
  role: 'condition' | 'action-target';
}

export type DataEvalNode =
  | { kind: 'formula'; targetKey: string; feel: string; reads: string[] }
  | { kind: 'data-rule'; rule: OaFormRule; reads: string[]; writes: string[] };

export interface FormRuleAnalysis {
  rules: OaFormRule[];
  formulas: NormalizedFormula[];
  missingRefs: MissingRuleReference[];
  cycles: string[][];
  conflicts: RuleConflictWarning[];
  dataEvalOrder: DataEvalNode[];
}

export interface FormRuleEvaluationResult {
  nextData: Record<string, unknown>;
  hiddenKeys: Set<string>;
  dynamicRequiredKeys: Set<string>;
  dynamicOptionalKeys: Set<string>;
  dynamicReadonlyKeys: Set<string>;
  dynamicEditableKeys: Set<string>;
  matchedRuleIds: string[];
  conflicts: RuleConflictWarning[];
  cycles: string[][];
}
