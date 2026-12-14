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

type SharedValidationIssue = ReturnType<typeof validateSharedFlowDesign>[number];

export interface WorkflowValidationIssue {
  nodeId?: string;
  nodeTitle?: string;
  message: string;
  hint?: string;
}

interface HumanizedIssueCopy {
  message: string;
  hint?: string;
}

function humanizeWorkflowValidationError(
  error: SharedValidationIssue,
): HumanizedIssueCopy {
  switch (error.code) {
    case 'FLOW_CONDITION_LOCATION_INVALID':
      return {
        message: '流转条件只能配置在「条件路径」分支上，不能直接挂在审批或办理节点上。',
        hint: '请在流程中插入「条件分支」，把流转条件写到对应分支里，再把该节点放入分支中。',
      };
    case 'FEEL_SYNTAX_INVALID':
      return {
        message: '分支流转条件格式有误，无法识别。',
        hint: '请选中该条件分支，使用可视化条件规则重新配置，或检查条件表达式语法。',
      };
    case 'CONDITION_GROUP_INVALID':
      return {
        message: '分支条件规则配置不完整，无法生效。',
        hint: '请检查每条条件的表单字段、比较关系和比较值是否都已填写。',
      };
    case 'CONDITION_FEEL_REQUIRED':
      return {
        message: '已配置条件规则，但缺少对应的流转条件表达式。',
        hint: '请重新调整一次条件规则以自动生成，或清空规则作为默认分支。',
      };
    case 'CONDITION_REPRESENTATIONS_MISMATCH':
      return {
        message: '可视化条件规则与下方条件表达式内容不一致。',
        hint: '请选中该条件分支并重新确认条件规则，系统会自动同步两者。',
      };
    case 'FLOW_DEFAULT_BRANCH_COUNT':
      return {
        message: '条件网关必须保留且仅保留 1 条默认分支（不设条件，用于兜底其他情况）。',
        hint: '请检查该网关下所有分支，确保恰好有 1 条分支的条件为空。',
      };
    case 'FLOW_BRANCH_COUNT_INVALID':
      return {
        message: '分支网关至少需要包含 2 条分支路径。',
        hint: '请补充分支路径，或删除不需要的空网关。',
      };
    case 'FLOW_BRANCH_KIND_INVALID':
      return {
        message: '分支节点结构与所属网关类型不匹配。',
        hint: '请删除异常分支后，通过画布上的「+」重新添加条件分支或并行分支。',
      };
    case 'FLOW_TERMINAL_NESTED':
    case 'FLOW_TERMINAL_BRANCHES':
      return {
        message: '「发起人」与「流程结束」节点只能位于主流程首尾，且不能包含分支。',
      };
    case 'FLOW_ACTIONABLE_REQUIRED':
      return {
        message: '流程至少需要包含 1 个审批或办理节点。',
        hint: '请点击流程画布中的「+」添加审批或办理节点。',
      };
    case 'ASSIGNEE_REQUIRED':
      return {
        message: '尚未指定审批或办理成员。',
        hint: '请选中该节点，在右侧至少选择 1 位成员，或改用直属主管、角色等其他方式。',
      };
    case 'ASSIGNEE_GROUP_REQUIRED':
      return {
        message: '尚未选择目标用户组。',
        hint: '请选中该节点，在右侧至少选择 1 个用户组。',
      };
    case 'ASSIGNEE_ROLE_REQUIRED':
      return {
        message: '尚未指定审批角色。',
        hint: '请选中该节点，在右侧选择对应的审批角色。',
      };
    case 'MANAGER_LEVEL_REQUIRED':
      return {
        message: '尚未设置多级主管的审批层级。',
        hint: '请选中该节点，在右侧选择需要审批到的主管层级。',
      };
    case 'FORM_USER_FIELD_REQUIRED':
      return {
        message: '尚未选择关联的表单选人字段。',
        hint: '请选中该节点，在右侧选择一个表单中的「选人」控件。',
      };
    case 'FORM_USER_FIELD_TYPE_INVALID':
      return {
        message: '审批人来源只能关联表单中的「选人」控件。',
        hint: '请选中该节点，重新选择一个类型为「选人」的表单字段。',
      };
    case 'FIELD_REFERENCE_NOT_FOUND':
      return {
        message: error.message.replace(/^流程条件引用字段/, '流转条件引用了已删除或不存在的表单字段'),
        hint: '请选中该节点，重新选择当前表单中存在的字段。',
      };
    case 'FALLBACK_USER_REQUIRED':
      return {
        message: '已设置空审批人转交指定成员，但尚未选择兜底人员。',
        hint: '请选中该节点，在右侧「审批人为空时」配置中指定兜底成员。',
      };
    case 'RETURN_TARGET_REQUIRED':
    case 'RETURN_TARGET_INVALID':
      return {
        message: '已启用退回到指定节点，但尚未选择有效的目标节点。',
        hint: '请选中该节点，在退回配置中选择另一个已有的审批或办理节点。',
      };
    default:
      return {
        message: error.message.replace(/\bFEEL\b/g, '流转条件'),
      };
  }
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
      return '流转条件格式有误';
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
        typeof current.id === 'string' &&
        'kind' in current &&
        typeof current.kind === 'string'
      )
        nearest = current as typeof nearest;
    }
    const copy = humanizeWorkflowValidationError(error);
    return {
      message: nearest
        ? `${nearest.data?.title ?? nearest.id}：${copy.message}`
        : copy.message,
      ...(copy.hint ? { hint: copy.hint } : {}),
      ...(nearest ? { nodeId: nearest.id, nodeTitle: nearest.data?.title } : {}),
    };
  });
}
