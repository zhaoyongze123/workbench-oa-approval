import { evaluate } from '@bpmn-io/feelin';
import { analyzeFormRules } from '../../../../src/shared/form-rules/index.js';
import { controlsToSchema, type FormControlItem } from './control-catalog';
import { preprocessSubtableFormulas } from './linkage-engine';

export interface FormValidationIssue {
  fieldKey?: string;
  fieldTitle?: string;
  message: string;
}

export function validateFeelSyntax(expr: string): boolean {
  const trimmed = expr.trim();
  if (!trimmed) return true;
  try {
    const { rewrittenExpr, extraContext } = preprocessSubtableFormulas(
      trimmed,
      {},
    );
    evaluate(rewrittenExpr, extraContext);
    return true;
  } catch {
    // @bpmn-io/feelin throws on syntax errors; runtime missing-var warnings don't throw
    return false;
  }
}

export function validateFormDesign(
  controls: FormControlItem[],
): FormValidationIssue[] {
  const issues: FormValidationIssue[] = [];
  if (controls.length === 0) {
    issues.push({ message: '表单至少需要包含 1 个控件才能发布。' });
    return issues;
  }

  const seenKeys = new Set<string>();
  const allKeys = new Set(controls.map((c) => c.key.trim()).filter(Boolean));

  for (const item of controls) {
    const key = item.key.trim();
    const label = item.title.trim() || key || '未命名字段';

    if (!key) {
      issues.push({ fieldTitle: label, message: `「${label}」缺少字段标识。` });
    } else if (seenKeys.has(key)) {
      issues.push({
        fieldKey: key,
        fieldTitle: label,
        message: `存在重复的字段标识「${key}」，请修改后重试。`,
      });
    } else {
      seenKeys.add(key);
    }

    if (!item.title.trim()) {
      issues.push({
        fieldKey: key,
        message: `字段「${key || '未命名'}」的标题不能为空。`,
      });
    }

    if (
      (item.controlType === 'select' || item.controlType === 'multiselect') &&
      item.enumValues.filter((v) => v.trim()).length === 0
    ) {
      issues.push({
        fieldKey: key,
        fieldTitle: label,
        message: `「${label}」至少需要配置 1 个有效选项。`,
      });
    }

    if (
      item.minimum !== undefined &&
      item.maximum !== undefined &&
      item.minimum > item.maximum
    ) {
      issues.push({
        fieldKey: key,
        fieldTitle: label,
        message: `「${label}」的最小值不能大于最大值。`,
      });
    }

    if (
      item.minLength !== undefined &&
      item.maxLength !== undefined &&
      item.minLength > item.maxLength
    ) {
      issues.push({
        fieldKey: key,
        fieldTitle: label,
        message: `「${label}」的最小长度不能大于最大长度。`,
      });
    }

    if (item.pattern) {
      try {
        new RegExp(item.pattern);
      } catch {
        issues.push({
          fieldKey: key,
          fieldTitle: label,
          message: `「${label}」的正则表达式格式无效。`,
        });
      }
    }

    if (item.formula?.trim() && !validateFeelSyntax(item.formula)) {
      issues.push({
        fieldKey: key,
        fieldTitle: label,
        message: `「${label}」的自动计算公式存在语法错误。`,
      });
    }

    if (
      item.controlType === 'subtable' &&
      (item.subtableColumns ?? []).length === 0
    ) {
      issues.push({
        fieldKey: key,
        fieldTitle: label,
        message: `明细子表「${label}」至少需要配置 1 列。`,
      });
    }

    if (item.linkage) {
      const refs =
        item.linkage.conditions && item.linkage.conditions.length > 0
          ? item.linkage.conditions.map((c) => c.whenField).filter(Boolean)
          : item.linkage.whenField
            ? [item.linkage.whenField]
            : [];
      if (refs.some((r) => !allKeys.has(r))) {
        issues.push({
          fieldKey: key,
          fieldTitle: label,
          message: `「${label}」的动态联动引用了不存在的字段。`,
        });
      }
    }
  }

  const { formSchema } = controlsToSchema(controls);
  const analysis = analyzeFormRules(formSchema);
  for (const ref of analysis.missingRefs) {
    issues.push({
      fieldKey: ref.fieldKey,
      message: `规则「${ref.ruleName}」引用了不存在的字段「${ref.fieldKey}」。`,
    });
  }
  for (const cycle of analysis.cycles) {
    issues.push({
      message: `表单公式或联动规则存在循环依赖：${cycle.join(' → ')}`,
    });
  }

  return issues;
}
