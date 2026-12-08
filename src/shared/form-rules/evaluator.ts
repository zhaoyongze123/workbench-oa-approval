import { evaluate } from '@bpmn-io/feelin';
import { analyzeFormRules } from './analyzer.js';
import { isConditionGroup } from './normalize.js';
import type {
  FormRuleEvaluationResult,
  HiddenValuePolicy,
  OaConditionGroup,
  OaConditionItem,
  RuleEvaluationPhase,
  StageFieldPermission,
} from './types.js';

export function preprocessSubtableFormulas(
  expr: string,
  data: Record<string, unknown>,
): { rewrittenExpr: string; extraContext: Record<string, number> } {
  const extraContext: Record<string, number> = {};
  let rewrittenExpr = expr.replace(
    /\bsum\(\s*([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s*\)/g,
    (_, tableKey: string, colKey: string) => {
      const varName = `__sum_${tableKey}_${colKey}`;
      const rows = Array.isArray(data[tableKey]) ? data[tableKey] : [];
      let total = 0;
      for (const row of rows) {
        if (row && typeof row === 'object') {
          const v = Number((row as Record<string, unknown>)[colKey]);
          if (Number.isFinite(v)) total += v;
        }
      }
      extraContext[varName] = Math.round(total * 100) / 100;
      return varName;
    },
  );

  rewrittenExpr = rewrittenExpr.replace(
    /\bcount\(\s*([a-zA-Z0-9_]+)\s*\)/g,
    (_, tableKey: string) => {
      const varName = `__count_${tableKey}`;
      const rows = Array.isArray(data[tableKey]) ? data[tableKey] : [];
      extraContext[varName] = rows.length;
      return varName;
    },
  );

  return { rewrittenExpr, extraContext };
}

function isEmptyValue(val: unknown): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === 'string') return val.trim() === '';
  if (Array.isArray(val)) return val.length === 0;
  return false;
}

function normalizeComparableScalar(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  return String(val);
}

function toComparableNumberOrTimestamp(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      const ts = Date.parse(trimmed);
      if (Number.isFinite(ts)) return ts;
    }
  }
  return null;
}

function toStringArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((v) => normalizeComparableScalar(v));
  if (typeof val === 'string') {
    return val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (val === undefined || val === null) return [];
  return [normalizeComparableScalar(val)];
}

export function evaluateConditionItem(
  cond: OaConditionItem,
  data: Record<string, unknown>,
): boolean {
  if (!cond.field?.trim()) return false;
  const rawVal = data[cond.field];

  switch (cond.operator) {
    case 'isEmpty':
      return isEmptyValue(rawVal);
    case 'isNotEmpty':
      return !isEmptyValue(rawVal);
    case 'eq':
      return (
        normalizeComparableScalar(rawVal) ===
        normalizeComparableScalar(cond.value)
      );
    case 'neq':
      return (
        normalizeComparableScalar(rawVal) !==
        normalizeComparableScalar(cond.value)
      );
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const left = toComparableNumberOrTimestamp(rawVal);
      const right = toComparableNumberOrTimestamp(cond.value);
      if (left === null || right === null) return false;
      if (cond.operator === 'gt') return left > right;
      if (cond.operator === 'gte') return left >= right;
      if (cond.operator === 'lt') return left < right;
      return left <= right;
    }
    case 'between': {
      const left = toComparableNumberOrTimestamp(rawVal);
      if (left === null || !Array.isArray(cond.value) || cond.value.length < 2) {
        return false;
      }
      const min = toComparableNumberOrTimestamp(cond.value[0]);
      const max = toComparableNumberOrTimestamp(cond.value[1]);
      if (min === null || max === null) return false;
      return left >= min && left <= max;
    }
    case 'contains': {
      const target = normalizeComparableScalar(cond.value);
      if (!target) return false;
      if (Array.isArray(rawVal)) {
        return rawVal.map(normalizeComparableScalar).includes(target);
      }
      return normalizeComparableScalar(rawVal).includes(target);
    }
    case 'notContains': {
      const target = normalizeComparableScalar(cond.value);
      if (!target) return true;
      if (Array.isArray(rawVal)) {
        return !rawVal.map(normalizeComparableScalar).includes(target);
      }
      return !normalizeComparableScalar(rawVal).includes(target);
    }
    case 'in': {
      const list = toStringArray(cond.value);
      if (list.length === 0) return false;
      if (Array.isArray(rawVal)) {
        return rawVal.some((v) => list.includes(normalizeComparableScalar(v)));
      }
      return list.includes(normalizeComparableScalar(rawVal));
    }
    case 'notIn': {
      const list = toStringArray(cond.value);
      if (list.length === 0) return true;
      if (Array.isArray(rawVal)) {
        return !rawVal.some((v) => list.includes(normalizeComparableScalar(v)));
      }
      return !list.includes(normalizeComparableScalar(rawVal));
    }
    default:
      return false;
  }
}

export function evaluateConditionGroup(
  group: OaConditionGroup,
  data: Record<string, unknown>,
): boolean {
  if (!group || !Array.isArray(group.rules) || group.rules.length === 0) {
    return false;
  }
  const results = group.rules.map((child) =>
    isConditionGroup(child)
      ? evaluateConditionGroup(child, data)
      : evaluateConditionItem(child, data),
  );
  if (group.combinator === 'or') {
    return results.some(Boolean);
  }
  return results.every(Boolean);
}

const POLICY_RANK: Record<HiddenValuePolicy, number> = {
  preserve: 0,
  clearOnSubmit: 1,
  clearOnHide: 2,
};

function mergeHiddenPolicy(
  current: HiddenValuePolicy | undefined,
  incoming: HiddenValuePolicy | undefined,
): HiddenValuePolicy {
  const b = incoming ?? 'clearOnSubmit';
  if (!current) return b;
  return POLICY_RANK[b] > POLICY_RANK[current] ? b : current;
}

export function evaluateFormRules(
  formSchema: Record<string, unknown>,
  rawFormData: Record<string, unknown>,
  options?: {
    phase?: RuleEvaluationPhase;
    stageFieldPermissions?: Record<string, StageFieldPermission>;
  },
): FormRuleEvaluationResult {
  const phase: RuleEvaluationPhase = options?.phase ?? 'editing';
  const stagePerms = options?.stageFieldPermissions;
  const analysis = analyzeFormRules(formSchema);
  const nextData: Record<string, unknown> = { ...rawFormData };

  // 1. Evaluate formulas & data-action rules in topological dependency order
  for (const node of analysis.dataEvalOrder) {
    if (node.kind === 'formula') {
      try {
        const { rewrittenExpr, extraContext } = preprocessSubtableFormulas(
          node.feel,
          nextData,
        );
        const evaluated = evaluate(rewrittenExpr, {
          ...nextData,
          form: nextData,
          ...extraContext,
        }) as { value?: unknown };
        const result = evaluated?.value;
        if (
          typeof result === 'number' ||
          typeof result === 'string' ||
          typeof result === 'boolean'
        ) {
          nextData[node.targetKey] = result;
        }
      } catch {
        // Incomplete input during editing; keep previous value intact.
      }
    } else if (node.kind === 'data-rule') {
      const matched = evaluateConditionGroup(node.rule.condition, nextData);
      if (!matched) continue;
      for (const action of node.rule.actions) {
        if (action.type !== 'setValue' && action.type !== 'clearValue') continue;
        for (const tf of action.targetFields) {
          const perm = stagePerms?.[tf];
          if (perm === 'readonly' || perm === 'hidden') continue;
          if (action.type === 'clearValue') {
            delete nextData[tf];
          } else {
            nextData[tf] = action.value;
          }
        }
      }
    }
  }

  // 2. Evaluate state rules declaratively against converged nextData
  const hasShowRule = new Set<string>();
  const matchedShow = new Set<string>();
  const matchedHide = new Set<string>();
  const matchedRequire = new Set<string>();
  const matchedOptional = new Set<string>();
  const matchedReadonly = new Set<string>();
  const matchedEditable = new Set<string>();
  const matchedRuleIds: string[] = [];
  const ruleHidePolicies = new Map<string, HiddenValuePolicy>();

  for (const rule of analysis.rules) {
    if (!rule.enabled) continue;
    const rulePolicy: HiddenValuePolicy =
      rule.hiddenValuePolicy ?? 'clearOnSubmit';

    for (const action of rule.actions) {
      if (action.type === 'show') {
        for (const tf of action.targetFields) {
          hasShowRule.add(tf);
        }
      }
    }

    const matched = evaluateConditionGroup(rule.condition, nextData);
    if (matched) {
      matchedRuleIds.push(rule.id);
      for (const action of rule.actions) {
        for (const tf of action.targetFields) {
          switch (action.type) {
            case 'show':
              matchedShow.add(tf);
              break;
            case 'hide':
              matchedHide.add(tf);
              ruleHidePolicies.set(
                tf,
                mergeHiddenPolicy(ruleHidePolicies.get(tf), rulePolicy),
              );
              break;
            case 'require':
              matchedRequire.add(tf);
              break;
            case 'optional':
              matchedOptional.add(tf);
              break;
            case 'readonly':
              matchedReadonly.add(tf);
              break;
            case 'editable':
              matchedEditable.add(tf);
              break;
            default:
              break;
          }
        }
      }
    } else {
      // Unmatched show rules hide their targets unless another show rule matched
      for (const action of rule.actions) {
        if (action.type === 'show') {
          for (const tf of action.targetFields) {
            ruleHidePolicies.set(
              tf,
              mergeHiddenPolicy(ruleHidePolicies.get(tf), rulePolicy),
            );
          }
        }
      }
    }
  }

  // 3. Deterministic conflict resolution + stageFieldPermissions hard ceiling
  const props = (formSchema.properties ?? {}) as Record<string, unknown>;
  const allFields = new Set<string>([
    ...Object.keys(props),
    ...hasShowRule,
    ...matchedHide,
    ...matchedRequire,
    ...matchedOptional,
    ...matchedReadonly,
    ...matchedEditable,
  ]);

  const hiddenKeys = new Set<string>();
  const ruleHiddenKeys = new Set<string>();
  const dynamicRequiredKeys = new Set<string>();
  const dynamicOptionalKeys = new Set<string>();
  const dynamicReadonlyKeys = new Set<string>();
  const dynamicEditableKeys = new Set<string>();

  for (const fieldKey of allFields) {
    const stagePerm = stagePerms?.[fieldKey];
    const hiddenByRule =
      matchedHide.has(fieldKey) ||
      (hasShowRule.has(fieldKey) && !matchedShow.has(fieldKey));

    if (stagePerm === 'hidden' || hiddenByRule) {
      hiddenKeys.add(fieldKey);
      if (hiddenByRule) {
        ruleHiddenKeys.add(fieldKey);
      }
      continue;
    }

    // Required: require > optional (hidden fields never required)
    if (matchedRequire.has(fieldKey)) {
      dynamicRequiredKeys.add(fieldKey);
    } else if (matchedOptional.has(fieldKey)) {
      dynamicOptionalKeys.add(fieldKey);
    }

    // Readonly: stage readonly > rule readonly > rule editable
    if (stagePerm === 'readonly' || matchedReadonly.has(fieldKey)) {
      dynamicReadonlyKeys.add(fieldKey);
    } else if (matchedEditable.has(fieldKey)) {
      dynamicEditableKeys.add(fieldKey);
    }
  }

  // 4. Hidden value policy cleanup (only for rule-hidden fields)
  for (const k of ruleHiddenKeys) {
    const policy = ruleHidePolicies.get(k) ?? 'clearOnSubmit';
    if (
      (phase === 'editing' && policy === 'clearOnHide') ||
      (phase === 'submit' &&
        (policy === 'clearOnHide' || policy === 'clearOnSubmit'))
    ) {
      delete nextData[k];
    }
  }

  return {
    nextData,
    hiddenKeys,
    dynamicRequiredKeys,
    dynamicOptionalKeys,
    dynamicReadonlyKeys,
    dynamicEditableKeys,
    matchedRuleIds,
    conflicts: analysis.conflicts,
    cycles: analysis.cycles,
  };
}

export function buildEffectiveFormSchema(
  formSchema: Record<string, unknown>,
  evalResult: Pick<
    FormRuleEvaluationResult,
    'hiddenKeys' | 'dynamicRequiredKeys' | 'dynamicOptionalKeys'
  >,
): Record<string, unknown> {
  const origProps = (formSchema.properties ?? {}) as Record<string, unknown>;
  const nextProps: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(origProps)) {
    if (!evalResult.hiddenKeys.has(k)) {
      nextProps[k] = v;
    }
  }

  const origRequired = Array.isArray(formSchema.required)
    ? formSchema.required.filter((x): x is string => typeof x === 'string')
    : [];

  const mergedRequired = Array.from(
    new Set([
      ...origRequired.filter((k) => !evalResult.dynamicOptionalKeys.has(k)),
      ...evalResult.dynamicRequiredKeys,
    ]),
  ).filter((k) => !evalResult.hiddenKeys.has(k));

  return {
    ...formSchema,
    properties: nextProps,
    required: mergedRequired,
  };
}
