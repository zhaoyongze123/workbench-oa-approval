import type {
  LegacyOaLinkageRule,
  NormalizedFormula,
  OaConditionGroup,
  OaConditionItem,
  OaFormRule,
} from './types.js';

export function isConditionGroup(
  node: OaConditionItem | OaConditionGroup,
): node is OaConditionGroup {
  return (
    typeof node === 'object' &&
    node !== null &&
    'combinator' in node &&
    Array.isArray((node as OaConditionGroup).rules)
  );
}

export function collectConditionFields(group: OaConditionGroup): string[] {
  const fields = new Set<string>();
  const visit = (node: OaConditionItem | OaConditionGroup) => {
    if (isConditionGroup(node)) {
      for (const child of node.rules) {
        visit(child);
      }
    } else if (node.field?.trim()) {
      fields.add(node.field.trim());
    }
  };
  visit(group);
  return Array.from(fields);
}

export function extractFormFormulas(
  formSchema: Record<string, unknown>,
): NormalizedFormula[] {
  const xOa = (formSchema['x-oa'] ?? {}) as Record<string, unknown>;
  const raw = xOa.formulas;
  const entries: NormalizedFormula[] = [];

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as { targetKey?: unknown }).targetKey === 'string' &&
        typeof (item as { feel?: unknown }).feel === 'string'
      ) {
        const f = item as { targetKey: string; feel: string };
        if (f.targetKey.trim() && f.feel.trim()) {
          entries.push({ targetKey: f.targetKey.trim(), feel: f.feel.trim() });
        }
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (k.trim() && typeof v === 'string' && v.trim()) {
        entries.push({ targetKey: k.trim(), feel: v.trim() });
      }
    }
  }
  return entries;
}

export function migrateLegacyLinkageToRules(
  linkage: Record<string, LegacyOaLinkageRule>,
): OaFormRule[] {
  const rules: OaFormRule[] = [];
  for (const [targetKey, rule] of Object.entries(linkage)) {
    if (!rule) continue;
    const rawConds =
      rule.conditions && rule.conditions.length > 0
        ? rule.conditions.filter((c) => c.whenField)
        : rule.whenField
          ? [{ whenField: rule.whenField, op: rule.op, value: rule.value }]
          : [];
    if (rawConds.length === 0) continue;

    rules.push({
      id: `legacy_${targetKey}`,
      name: `${targetKey} 联动规则`,
      enabled: true,
      condition: {
        combinator: rule.match === 'any' ? 'or' : 'and',
        rules: rawConds.map((c) => ({
          field: c.whenField,
          operator: c.op,
          value: c.value,
        })),
      },
      actions: [
        {
          type: rule.action,
          targetFields: [targetKey],
        },
      ],
      // Preserve historical template semantics for legacy x-oa.linkage
      hiddenValuePolicy: 'preserve',
    });
  }
  return rules;
}

export function extractFormRules(
  formSchema: Record<string, unknown>,
): OaFormRule[] {
  const xOa = (formSchema['x-oa'] ?? {}) as Record<string, unknown>;
  if (Array.isArray(xOa.rules)) {
    return (xOa.rules as OaFormRule[]).filter(
      (r) =>
        r &&
        typeof r === 'object' &&
        typeof r.id === 'string' &&
        r.condition &&
        Array.isArray(r.actions),
    );
  }
  if (xOa.linkage && typeof xOa.linkage === 'object') {
    return migrateLegacyLinkageToRules(
      xOa.linkage as Record<string, LegacyOaLinkageRule>,
    );
  }
  return [];
}

export function isDataActionType(type: string): boolean {
  return type === 'setValue' || type === 'clearValue';
}

export function isStateActionType(type: string): boolean {
  return (
    type === 'show' ||
    type === 'hide' ||
    type === 'require' ||
    type === 'optional' ||
    type === 'readonly' ||
    type === 'editable'
  );
}
