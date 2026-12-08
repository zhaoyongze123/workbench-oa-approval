import type { AdminTemplate, FlowNodeV2 } from '@/lib/api';
import { validateFeelSyntax } from '../form/form-validator';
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
    if (assigneeType === 'users' && !(data.assigneeIds?.length)) {
      return '未指定成员';
    }
    if (
      assigneeType === 'user_group' &&
      !(data.assigneeGroupIds?.length) &&
      !(data.assigneeIds?.length)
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
    if (!validateFeelSyntax(data.conditionFeel)) {
      return '条件 FEEL 语法有误';
    }
  }

  return null;
}

export function validateWorkflowDesign(
  flowConfig: AdminTemplate['flowConfig'] | undefined,
  formSchema?: Record<string, unknown>,
): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = [];
  const flow = normalizeToFlowV2(flowConfig);
  const props = (formSchema?.properties ?? {}) as Record<string, unknown>;
  const formFieldKeys = new Set(Object.keys(props));

  let actionableCount = 0;

  const walk = (nodes: FlowNodeV2[]) => {
    for (const node of nodes) {
      if (node.kind === 'approval' || node.kind === 'handling') {
        actionableCount += 1;
      }

      const label = node.data?.title?.trim() || node.id;
      const issue = hasNodeConfigIssue(node.kind, node.data ?? {}, formFieldKeys);
      if (issue) {
        issues.push({
          nodeId: node.id,
          nodeTitle: label,
          message: `流程节点「${label}」：${issue}。`,
        });
      }

      if (node.kind === 'condition_split' && Array.isArray(node.branches)) {
        const defaultBranches = node.branches.filter(
          (b: FlowNodeV2) => !b.data?.conditionFeel?.trim(),
        );
        if (defaultBranches.length > 1) {
          issues.push({
            nodeId: node.id,
            nodeTitle: label,
            message: `条件网关「${label}」存在 ${defaultBranches.length} 条未设置条件的默认分支，最多允许 1 条默认分支。`,
          });
        }
      }

      if (Array.isArray(node.branches) && node.branches.length > 0) {
        walk(node.branches);
      }
    }
  };

  walk(flow.nodes);

  if (actionableCount === 0) {
    issues.push({
      message: '流程至少需要包含 1 个「审批」或「办理」节点。',
    });
  }

  return issues;
}
