import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  buildEffectiveFormSchema,
  evaluateFormRules,
  type FormRuleEvaluationResult,
} from '../shared/form-rules/index.js';
import type { FieldPermissionLevel } from '../workflow/flow-model.js';

@Injectable()
export class FieldPermissionService {
  /**
   * Authoritatively evaluates formulas & dynamic form rules on formData
   * and returns the converged data plus the effective dynamic AJV schema.
   */
  evaluateAuthoritativeForm(
    formSchema: Record<string, unknown>,
    rawFormData: Record<string, unknown>,
    options?: {
      phase?: 'editing' | 'submit';
      stageFieldPermissions?: Record<string, FieldPermissionLevel>;
    },
  ): {
    formData: Record<string, unknown>;
    effectiveSchema: Record<string, unknown>;
    evalResult: FormRuleEvaluationResult;
  } {
    const evalResult = evaluateFormRules(formSchema, rawFormData, {
      phase: options?.phase ?? 'submit',
      stageFieldPermissions: options?.stageFieldPermissions,
    });
    const effectiveSchema = buildEffectiveFormSchema(formSchema, evalResult);
    return {
      formData: evalResult.nextData,
      effectiveSchema,
      evalResult,
    };
  }

  /**
   * Authoritatively evaluates server-side FEEL formulas and data rules on formData
   * so derived totals/durations cannot be spoofed by clients.
   */
  applyServerFormulas(
    formSchema: Record<string, unknown>,
    formData: Record<string, unknown>,
  ): Record<string, unknown> {
    return this.evaluateAuthoritativeForm(formSchema, formData, {
      phase: 'submit',
    }).formData;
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
   * against the stage's fieldPermissions, then runs authoritative formulas & rules.
   */
  applyAuthorizedFormPatchWithSchema(
    currentFormData: Record<string, unknown>,
    patch: Record<string, unknown> | undefined,
    fieldPermissions: Record<string, FieldPermissionLevel> | undefined,
    formSchema: Record<string, unknown>,
  ): {
    formData: Record<string, unknown>;
    effectiveSchema: Record<string, unknown>;
  } {
    if (!patch || Object.keys(patch).length === 0) {
      return {
        formData: currentFormData,
        effectiveSchema: this.evaluateAuthoritativeForm(
          formSchema,
          currentFormData,
          { phase: 'submit', stageFieldPermissions: fieldPermissions },
        ).effectiveSchema,
      };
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
    const { formData, effectiveSchema } = this.evaluateAuthoritativeForm(
      formSchema,
      merged,
      { phase: 'submit', stageFieldPermissions: fieldPermissions },
    );
    return { formData, effectiveSchema };
  }

  applyAuthorizedFormPatch(
    currentFormData: Record<string, unknown>,
    patch: Record<string, unknown> | undefined,
    fieldPermissions: Record<string, FieldPermissionLevel> | undefined,
    formSchema: Record<string, unknown>,
  ): Record<string, unknown> {
    return this.applyAuthorizedFormPatchWithSchema(
      currentFormData,
      patch,
      fieldPermissions,
      formSchema,
    ).formData;
  }
}
