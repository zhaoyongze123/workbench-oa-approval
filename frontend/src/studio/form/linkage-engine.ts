import {
  buildEffectiveFormSchema,
  evaluateFormRules,
  preprocessSubtableFormulas,
} from '../../../../src/shared/form-rules/index.js';

export { preprocessSubtableFormulas };

export function applyFormulasAndLinkage(
  formSchema: Record<string, unknown>,
  rawFormData: Record<string, unknown>,
): {
  nextData: Record<string, unknown>;
  hiddenKeys: Set<string>;
  dynamicRequiredKeys: Set<string>;
  dynamicOptionalKeys: Set<string>;
  dynamicReadonlyKeys: Set<string>;
  dynamicEditableKeys: Set<string>;
} {
  const result = evaluateFormRules(formSchema, rawFormData, {
    phase: 'editing',
  });
  return {
    nextData: result.nextData,
    hiddenKeys: result.hiddenKeys,
    dynamicRequiredKeys: result.dynamicRequiredKeys,
    dynamicOptionalKeys: result.dynamicOptionalKeys,
    dynamicReadonlyKeys: result.dynamicReadonlyKeys,
    dynamicEditableKeys: result.dynamicEditableKeys,
  };
}

export function buildVisibleSchemaAndUi(
  formSchema: Record<string, unknown>,
  uiSchema: Record<string, unknown>,
  hiddenKeys: Set<string>,
  dynamicRequiredKeys: Set<string> = new Set(),
  dynamicReadonlyKeys: Set<string> = new Set(),
  dynamicOptionalKeys: Set<string> = new Set(),
  dynamicEditableKeys: Set<string> = new Set(),
): {
  visibleSchema: Record<string, unknown>;
  visibleUiSchema: Record<string, unknown>;
} {
  const visibleSchema = buildEffectiveFormSchema(formSchema, {
    hiddenKeys,
    dynamicRequiredKeys,
    dynamicOptionalKeys,
  });

  const origProps = (formSchema.properties ?? {}) as Record<
    string,
    { enum?: unknown[]; title?: string }
  >;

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
    } else if (dynamicEditableKeys.has(k)) {
      updates['ui:readonly'] = false;
    }
    if (Object.keys(updates).length > 0) {
      nextUi[k] = { ...curUi, ...updates };
    }
  }

  return {
    visibleSchema,
    visibleUiSchema: nextUi,
  };
}

export function buildRuntimeSchemaAndUi(
  formSchema: Record<string, unknown>,
  uiSchema: Record<string, unknown>,
  formData: Record<string, unknown>,
) {
  const {
    hiddenKeys,
    dynamicRequiredKeys,
    dynamicOptionalKeys,
    dynamicReadonlyKeys,
    dynamicEditableKeys,
  } = applyFormulasAndLinkage(formSchema, formData);
  return buildVisibleSchemaAndUi(
    formSchema,
    uiSchema,
    hiddenKeys,
    dynamicRequiredKeys,
    dynamicReadonlyKeys,
    dynamicOptionalKeys,
    dynamicEditableKeys,
  );
}
