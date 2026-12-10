import type { AdminTemplate } from '@/lib/api';
import {
  validateFeelSyntax,
  validateFlowDesign as validateSharedFlowDesign,
} from '../../../../src/shared/workflow-validation/index.js';
import {
  type CanvasNodeData,
  normalizeToFlowV2,
  type OaCanvasNodeKind,
} from './flowgram-adapter';

export interface WorkflowValidationIssue {
  nodeId?: string;
  nodeTitle?: string;
  message: string;
}

export function hasNodeConfigIssue(
  kind: OaCanvasNodeKind,
  data: Partial<CanvasNodeData>,
  formFieldKeys?: Set<string>,
): string | null {
  if (kind === 'approval' || kind === 'handling' || kind === 'cc') {
    const assigneeType = data.assigneeType ?? 'users';
    if (assigneeType === 'users' && !data.assigneeIds?.length) {
      return '未指定成员';
    }
    if (
      assigneeType === 'user_group' &&
      !data.assigneeGroupIds?.length &&
      !data.assigneeIds?.length
    ) {
      return '未指定用户组';
    }
    if (assigneeType === 'role' && !data.assigneeRole?.trim()) {
      return '未指定角色';
    }
    if (assigneeType === 'form_user') {
      const fieldKey = data.formFieldKey?.trim();
      if (!fieldKey) {
        return '未选择表单联系人字段';
      }
      if (formFieldKeys && !formFieldKeys.has(fieldKey)) {
        return `引用的表单字段「${fieldKey}」不存在`;
      }
    }
  }

  if (kind === 'condition_branch' && data.conditionFeel?.trim()) {
    try {
      validateFeelSyntax(data.conditionFeel);
    } catch {
      return '条件 FEEL 语法有误';
    }
  }

  return null;
}

export function validateWorkflowDesign(
  flowConfig: AdminTemplate['flowConfig'] | undefined,
  formSchema?: Record<string, unknown>,
): WorkflowValidationIssue[] {
  const flow = normalizeToFlowV2(flowConfig);
  const errors = validateSharedFlowDesign({
    formSchema: formSchema ?? { type: 'object', properties: {} },
    flowDefinition: flow,
  });
  return errors.map((error) => ({
    message: error.message,
  }));
}
