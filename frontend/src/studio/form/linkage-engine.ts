import { evaluate } from '@bpmn-io/feelin';
import type { OaLinkageCondition, OaLinkageRule } from './control-catalog';

function evalCondition(
  cond: OaLinkageCondition,
  data: Record<string, unknown>,
): boolean {
  const rawVal = data[cond.whenField];
  const strVal = rawVal === undefined || rawVal === null ? '' : String(rawVal);
  const target = cond.value ?? '';

  switch (cond.op) {
    case 'eq':
      return strVal === target;
    case 'neq':
      return strVal !== target;
    case 'gt':
      return Number(rawVal) > Number(target);
    case 'lt':
      return Number(rawVal) < Number(target);
    case 'contains':
      return strVal.includes(target);
  }
}

function evalLinkageConditions(
  rule: OaLinkageRule,
  data: Record<string, unknown>,
): boolean {
  const conditions =
    rule.conditions && rule.conditions.length > 0
      ? rule.conditions.filter((c) => c.whenField)
      : rule.whenField
        ? [{ whenField: rule.whenField, op: rule.op, value: rule.value }]
        : [];
  if (conditions.length === 0) return false;
  if (rule.match === 'any') {
    return conditions.some((c) => evalCondition(c, data));
  }
  return conditions.every((c) => evalCondition(c, data));
}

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

export function applyFormulasAndLinkage(
  formSchema: Record<string, unknown>,
  rawFormData: Record<string, unknown>,
): {
  nextData: Record<string, unknown>;
  hiddenKeys: Set<string>;
  dynamicRequiredKeys: Set<string>;
  dynamicReadonlyKeys: Set<string>;
} {
  const xOa = (formSchema['x-oa'] ?? {}) as Record<string, unknown>;
  const formulasRaw = xOa.formulas;
  const formulaEntries: Array<[string, string]> = [];
  if (Array.isArray(formulasRaw)) {
    for (const item of formulasRaw) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as { targetKey?: unknown }).targetKey === 'string' &&
        typeof (item as { feel?: unknown }).feel === 'string'
      ) {
        const f = item as { targetKey: string; feel: string };
        formulaEntries.push([f.targetKey, f.feel]);
      }
    }
  } else if (formulasRaw && typeof formulasRaw === 'object') {
    for (const [k, v] of Object.entries(formulasRaw as Record<string, unknown>)) {
      if (typeof v === 'string') formulaEntries.push([k, v]);
    }
  }
  const linkage = (xOa.linkage ?? {}) as Record<string, OaLinkageRule>;

  const nextData: Record<string, unknown> = { ...rawFormData };
  for (const [fieldKey, expr] of formulaEntries) {
    if (!expr?.trim()) continue;
    try {
      const { rewrittenExpr, extraContext } = preprocessSubtableFormulas(
        expr,
        nextData,
      );
      const evaluated = evaluate(rewrittenExpr, {
        ...nextData,
        ...extraContext,
      }) as { value?: unknown };
      const result = evaluated?.value;
      if (
        typeof result === 'number' ||
        typeof result === 'string' ||
        typeof result === 'boolean'
      ) {
        nextData[fieldKey] = result;
      }
    } catch {
      // Incomplete form input during typing; leave previous value intact.
    }
  }

  const hiddenKeys = new Set<string>();
  const dynamicRequiredKeys = new Set<string>();
  const dynamicReadonlyKeys = new Set<string>();

  for (const [fieldKey, rule] of Object.entries(linkage)) {
    if (!rule) continue;
    const hasRef =
      Boolean(rule.whenField) ||
      Boolean(rule.conditions?.some((c) => c.whenField));
    if (!hasRef) continue;

    const matched = evalLinkageConditions(rule, nextData);
    if (rule.action === 'show') {
      if (!matched) hiddenKeys.add(fieldKey);
    } else if (rule.action === 'hide') {
      if (matched) hiddenKeys.add(fieldKey);
    } else if (rule.action === 'require') {
      if (matched) dynamicRequiredKeys.add(fieldKey);
    } else if (rule.action === 'readonly') {
      if (matched) dynamicReadonlyKeys.add(fieldKey);
    }
  }

  return { nextData, hiddenKeys, dynamicRequiredKeys, dynamicReadonlyKeys };
}

export function buildVisibleSchemaAndUi(
  formSchema: Record<string, unknown>,
  uiSchema: Record<string, unknown>,
  hiddenKeys: Set<string>,
  dynamicRequiredKeys: Set<string> = new Set(),
  dynamicReadonlyKeys: Set<string> = new Set(),
): {
  visibleSchema: Record<string, unknown>;
  visibleUiSchema: Record<string, unknown>;
} {
  const origProps = (formSchema.properties ?? {}) as Record<
    string,
    { enum?: unknown[]; title?: string }
  >;
  const nextProps: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(origProps)) {
    if (!hiddenKeys.has(k)) {
      nextProps[k] = v;
    }
  }

  const origRequired = Array.isArray(formSchema.required)
    ? formSchema.required.filter((x): x is string => typeof x === 'string')
    : [];
  const mergedRequired = Array.from(
    new Set([...origRequired, ...dynamicRequiredKeys]),
  ).filter((k) => !hiddenKeys.has(k));

  const nextUi: Record<string, unknown> = { ...uiSchema };
  if (Array.isArray(uiSchema['ui:order'])) {
    nextUi['ui:order'] = uiSchema['ui:order'].filter(
      (k) => typeof k !== 'string' || !hiddenKeys.has(k),
    );
  }

  for (const [k, def] of Object.entries(origProps)) {
    if (hiddenKeys.has(k)) continue;
    const curUi = ((nextUi[k] ?? {}) as Record<string, unknown>) || {};
    const updates: Record<string, unknown> = {};
    if (Array.isArray(def?.enum) && !curUi['ui:placeholder']) {
      updates['ui:placeholder'] = `请选择${def.title ?? ''}`;
    }
    if (dynamicReadonlyKeys.has(k)) {
      updates['ui:readonly'] = true;
    }
    if (Object.keys(updates).length > 0) {
      nextUi[k] = { ...curUi, ...updates };
    }
  }

  return {
    visibleSchema: {
      ...formSchema,
      properties: nextProps,
      required: mergedRequired,
    },
    visibleUiSchema: nextUi,
  };
}

export function buildRuntimeSchemaAndUi(
  formSchema: Record<string, unknown>,
  uiSchema: Record<string, unknown>,
  formData: Record<string, unknown>,
) {
  const { hiddenKeys, dynamicRequiredKeys, dynamicReadonlyKeys } =
    applyFormulasAndLinkage(formSchema, formData);
  return buildVisibleSchemaAndUi(
    formSchema,
    uiSchema,
    hiddenKeys,
    dynamicRequiredKeys,
    dynamicReadonlyKeys,
  );
}
