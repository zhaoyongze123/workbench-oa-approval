import { evaluate } from '@bpmn-io/feelin';
import type { OaLinkageRule } from './control-catalog';

function evalLinkageRule(
  rule: OaLinkageRule,
  data: Record<string, unknown>,
): boolean {
  const rawVal = data[rule.whenField];
  const strVal = rawVal === undefined || rawVal === null ? '' : String(rawVal);
  const target = rule.value ?? '';

  let matched = false;
  switch (rule.op) {
    case 'eq':
      matched = strVal === target;
      break;
    case 'neq':
      matched = strVal !== target;
      break;
    case 'gt':
      matched = Number(rawVal) > Number(target);
      break;
    case 'lt':
      matched = Number(rawVal) < Number(target);
      break;
    case 'contains':
      matched = strVal.includes(target);
      break;
  }

  return rule.action === 'show' ? matched : !matched;
}

export function applyFormulasAndLinkage(
  formSchema: Record<string, unknown>,
  rawFormData: Record<string, unknown>,
): {
  nextData: Record<string, unknown>;
  hiddenKeys: Set<string>;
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
      const evaluated = evaluate(expr, nextData) as { value?: unknown };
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
  for (const [fieldKey, rule] of Object.entries(linkage)) {
    if (!rule || !rule.whenField) continue;
    const visible = evalLinkageRule(rule, nextData);
    if (!visible) {
      hiddenKeys.add(fieldKey);
    }
  }

  return { nextData, hiddenKeys };
}

export function buildVisibleSchemaAndUi(
  formSchema: Record<string, unknown>,
  uiSchema: Record<string, unknown>,
  hiddenKeys: Set<string>,
): {
  visibleSchema: Record<string, unknown>;
  visibleUiSchema: Record<string, unknown>;
} {
  if (hiddenKeys.size === 0) {
    return { visibleSchema: formSchema, visibleUiSchema: uiSchema };
  }

  const origProps = (formSchema.properties ?? {}) as Record<string, unknown>;
  const nextProps: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(origProps)) {
    if (!hiddenKeys.has(k)) {
      nextProps[k] = v;
    }
  }

  const origRequired = Array.isArray(formSchema.required)
    ? formSchema.required.filter((x): x is string => typeof x === 'string')
    : [];

  const nextUi: Record<string, unknown> = { ...uiSchema };
  if (Array.isArray(uiSchema['ui:order'])) {
    nextUi['ui:order'] = uiSchema['ui:order'].filter(
      (k) => typeof k !== 'string' || !hiddenKeys.has(k),
    );
  }

  return {
    visibleSchema: {
      ...formSchema,
      properties: nextProps,
      required: origRequired.filter((k) => !hiddenKeys.has(k)),
    },
    visibleUiSchema: nextUi,
  };
}
