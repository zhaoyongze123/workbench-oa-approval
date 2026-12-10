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
  const normalized = normalizeToFlowV2(flowConfig);
  // DTO把草稿元数据与流程一起存储；它们不是流程配置属性，须在共享模型边界拆开。
  const {
    draftName: _name,
    draftDescription: _description,
    draftCategory: _category,
    ...flow
  } = normalized as typeof normalized & {
    draftName?: string;
    draftDescription?: string;
    draftCategory?: string;
  };
  const errors = validateSharedFlowDesign({
    formSchema: formSchema ?? { type: 'object', properties: {} },
    flowDefinition: flow,
  });
  return errors.map((error) => {
    // 共享校验返回模型路径；保留设计器一键定位到最近节点的交互契约。
    let current: unknown = flow;
    let nearest: { id: string; data?: { title?: string } } | undefined;
    const tokens =
      error.path.replace(/^flowDefinition\.?/, '').match(/[a-zA-Z_][a-zA-Z0-9_]*|\d+/g) ??
      [];
    for (const token of tokens) {
      if (!current || typeof current !== 'object') break;
      current = (current as Record<string, unknown>)[token];
      if (
        current &&
        typeof current === 'object' &&
        'id' in current &&
        typeof current.id === 'string'
      )
        nearest = current as typeof nearest;
    }
    return {
      message: nearest
        ? `${nearest.data?.title ?? nearest.id}：${error.code === 'ASSIGNEE_REQUIRED' ? '未指定成员' : error.message}`
        : error.message,
      ...(nearest ? { nodeId: nearest.id, nodeTitle: nearest.data?.title } : {}),
    };
  });
}
