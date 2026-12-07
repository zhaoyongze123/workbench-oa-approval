import type { FlowDocumentJSON, FlowNodeJSON } from '@flowgram.ai/fixed-layout-editor';
import type {
  AdminTemplate,
  FlowBranchV2,
  FlowDefinitionV2,
  FlowNodeV2,
} from '@/lib/api';

export type OaCanvasNodeKind =
  | 'start'
  | 'approval'
  | 'handling'
  | 'cc'
  | 'condition_split'
  | 'condition_branch'
  | 'parallel_split'
  | 'parallel_branch'
  | 'end';

export interface CanvasNodeData {
  name: string;
  mode?: FlowNodeV2['mode'];
  assigneeType?: FlowNodeV2['assigneeType'];
  assigneeIds?: string[];
  assigneeRole?: string;
  formFieldKey?: string;
  managerLevel?: number;
  emptyApproverPolicy?: FlowNodeV2['emptyApproverPolicy'];
  fallbackUserId?: string;
  duplicatePolicy?: FlowNodeV2['duplicatePolicy'];
  actionPermissions?: FlowNodeV2['actionPermissions'];
  fieldPermissions?: FlowNodeV2['fieldPermissions'];
  timeoutHours?: number;
  isDefault?: boolean;
  priority?: number;
  conditionGroup?: FlowBranchV2['conditionGroup'];
  conditionFeel?: string;
}

export function normalizeToFlowV2(
  flowConfig: AdminTemplate['flowConfig'] | undefined,
): FlowDefinitionV2 {
  if (!flowConfig) {
    return { schemaVersion: 2, nodes: [] };
  }
  if ('schemaVersion' in flowConfig && flowConfig.schemaVersion === 2) {
    return flowConfig;
  }
  const legacyStages = 'stages' in flowConfig ? flowConfig.stages : [];
  return {
    schemaVersion: 2,
    nodes: legacyStages.map((s) => ({
      id: s.id,
      type: 'approval',
      name: s.name,
      mode: s.mode,
      assigneeType: s.assigneeType ?? 'users',
      assigneeIds: s.assigneeIds ?? [],
      assigneeRole: s.assigneeRole,
      emptyApproverPolicy: 'admin',
    })),
  };
}

function branchToFlowGram(
  branch: FlowBranchV2,
  kind: 'condition_branch' | 'parallel_branch',
): FlowNodeJSON {
  return {
    id: branch.id,
    type: kind,
    data: {
      name: branch.name,
      isDefault: branch.isDefault,
      priority: branch.priority,
      conditionGroup: branch.conditionGroup,
      conditionFeel: branch.conditionFeel,
    } satisfies CanvasNodeData,
    blocks: (branch.nodes ?? []).map(oaNodeToFlowGram),
  };
}

function oaNodeToFlowGram(node: FlowNodeV2): FlowNodeJSON {
  const data: CanvasNodeData = {
    name: node.name,
    mode: node.mode,
    assigneeType: node.assigneeType,
    assigneeIds: node.assigneeIds,
    assigneeRole: node.assigneeRole,
    formFieldKey: node.formFieldKey,
    managerLevel: node.managerLevel,
    emptyApproverPolicy: node.emptyApproverPolicy,
    fallbackUserId: node.fallbackUserId,
    duplicatePolicy: node.duplicatePolicy,
    actionPermissions: node.actionPermissions,
    fieldPermissions: node.fieldPermissions,
    timeoutHours: node.timeoutHours,
  };

  if (node.type === 'condition_split') {
    const branches = node.branches ?? [];
    return {
      id: node.id,
      type: 'condition_split',
      data,
      blocks: branches.map((b) => branchToFlowGram(b, 'condition_branch')),
    };
  }

  if (node.type === 'parallel_split') {
    const branches = node.branches ?? [];
    return {
      id: node.id,
      type: 'parallel_split',
      data,
      blocks: branches.map((b) => branchToFlowGram(b, 'parallel_branch')),
    };
  }

  return {
    id: node.id,
    type: node.type,
    data,
  };
}

export function toFlowGramDocument(flow: FlowDefinitionV2): FlowDocumentJSON {
  return {
    nodes: [
      { id: 'start_0', type: 'start', data: { name: '发起人' } },
      ...flow.nodes.map(oaNodeToFlowGram),
      { id: 'end_0', type: 'end', data: { name: '流程结束' } },
    ],
  };
}

function flowGramBranchToOa(node: FlowNodeJSON): FlowBranchV2 {
  const data = (node.data ?? {}) as Partial<CanvasNodeData>;
  return {
    id: node.id,
    name: data.name || '分支',
    isDefault: data.isDefault,
    priority: data.priority,
    conditionGroup: data.conditionGroup,
    conditionFeel: data.conditionFeel,
    nodes: (node.blocks ?? [])
      .map(flowGramNodeToOa)
      .filter((n): n is FlowNodeV2 => n !== null),
  };
}

function flowGramNodeToOa(node: FlowNodeJSON): FlowNodeV2 | null {
  const kind = node.type as OaCanvasNodeKind;
  if (kind === 'start' || kind === 'end') return null;

  const data = (node.data ?? {}) as Partial<CanvasNodeData>;
  const base: FlowNodeV2 = {
    id: node.id,
    type:
      kind === 'handling' ||
      kind === 'cc' ||
      kind === 'condition_split' ||
      kind === 'parallel_split'
        ? kind
        : 'approval',
    name: data.name || '未命名节点',
  };

  if (
    base.type === 'approval' ||
    base.type === 'handling' ||
    base.type === 'cc'
  ) {
    if (data.mode) base.mode = data.mode;
    if (data.assigneeType) base.assigneeType = data.assigneeType;
    if (data.assigneeIds) base.assigneeIds = data.assigneeIds;
    if (data.assigneeRole) base.assigneeRole = data.assigneeRole;
    if (data.formFieldKey) base.formFieldKey = data.formFieldKey;
    if (data.managerLevel !== undefined) base.managerLevel = data.managerLevel;
    if (data.emptyApproverPolicy) {
      base.emptyApproverPolicy = data.emptyApproverPolicy;
    }
    if (data.fallbackUserId) base.fallbackUserId = data.fallbackUserId;
    if (data.duplicatePolicy) base.duplicatePolicy = data.duplicatePolicy;
    if (data.actionPermissions) base.actionPermissions = data.actionPermissions;
    if (data.fieldPermissions) base.fieldPermissions = data.fieldPermissions;
    if (data.timeoutHours !== undefined) base.timeoutHours = data.timeoutHours;
  }

  if (base.type === 'condition_split' || base.type === 'parallel_split') {
    base.branches = (node.blocks ?? []).map(flowGramBranchToOa);
  }

  return base;
}

export function fromFlowGramDocument(doc: FlowDocumentJSON): FlowDefinitionV2 {
  return {
    schemaVersion: 2,
    nodes: doc.nodes
      .map(flowGramNodeToOa)
      .filter((n): n is FlowNodeV2 => n !== null),
  };
}
