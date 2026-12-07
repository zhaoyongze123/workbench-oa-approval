import { ForbiddenException, Injectable } from '@nestjs/common';
import { evaluateSafeFeel } from '../workflow/bpmn-workflow.adapter.js';
import type { FieldPermissionLevel } from '../workflow/flow-model.js';

interface OaFormFormula {
  targetKey: string;
  feel: string;
}

interface OaFormExtension {
  formulas?: OaFormFormula[];
}

@Injectable()
export class FieldPermissionService {
  /**
   * Authoritatively evaluates server-side FEEL formulas (x-oa.formulas) on formData
   * so derived totals/durations cannot be spoofed by clients.
   */
  applyServerFormulas(
    formSchema: Record<string, unknown>,
    formData: Record<string, unknown>,
  ): Record<string, unknown> {
    const xOa = formSchema['x-oa'] as OaFormExtension | undefined;
    const formulas = xOa?.formulas;
    if (!Array.isArray(formulas) || formulas.length === 0) {
      return formData;
    }

    const next = { ...formData };
    for (const formula of formulas) {
      if (!formula?.targetKey || !formula?.feel) continue;
      const computed = evaluateSafeFeel(formula.feel, { form: next });
      if (computed !== undefined) {
        next[formula.targetKey] = computed;
      }
    }
    return next;
  }

  /**
   * Strips fields marked as 'hidden' in the active stage's fieldPermissions
   * when returning instance details to a viewer.
   */
  maskHiddenFields(
    formData: Record<string, unknown>,
    fieldPermissions: Record<string, FieldPermissionLevel> | undefined,
  ): Record<string, unknown> {
    if (!fieldPermissions) return formData;
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(formData)) {
      if (fieldPermissions[key] === 'hidden') continue;
      result[key] = val;
    }
    return result;
  }

  /**
   * Validates a formDataPatch submitted during an approval/handling task
   * against the stage's fieldPermissions. Any attempt to modify a non-editable
   * (readonly or hidden) field throws 403 Forbidden.
   */
  applyAuthorizedFormPatch(
    currentFormData: Record<string, unknown>,
    patch: Record<string, unknown> | undefined,
    fieldPermissions: Record<string, FieldPermissionLevel> | undefined,
    formSchema: Record<string, unknown>,
  ): Record<string, unknown> {
    if (!patch || Object.keys(patch).length === 0) {
      return currentFormData;
    }

    for (const key of Object.keys(patch)) {
      const perm = fieldPermissions?.[key] ?? 'readonly';
      if (perm !== 'editable') {
        throw new ForbiddenException(
          `当前节点无权修改字段「${key}」（权限为 ${perm}）`,
        );
      }
    }

    const merged = { ...currentFormData, ...patch };
    return this.applyServerFormulas(formSchema, merged);
  }
}
