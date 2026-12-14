import type { FlowDocumentJSON, FlowNodeJSON } from '@flowgram.ai/fixed-layout-editor';
import type {
  AdminTemplate,
  FlowDefinitionV2,
  FlowNodeDataV2,
  FlowNodeKindV2,
  FlowNodeV2,
} from '@/lib/api';

export type OaCanvasNodeKind = FlowNodeKindV2;
export type CanvasNodeData = FlowNodeDataV2;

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
  // 先占住全部V1业务节点ID；仅为新增包装、分支和端点分配补位ID。
  const reservedIds = new Set(legacyStages.map((stage) => stage.id));
  const allocateGeneratedId = (baseId: string) => {
    let id = baseId;
    let suffix = 2;
    while (reservedIds.has(id)) {
      id = `${baseId}_${suffix}`;
      suffix += 1;
    }
    reservedIds.add(id);
    return id;
  };
  const startId = allocateGeneratedId('start_0');
  const convertedNodes: FlowNodeV2[] = legacyStages.map((s): FlowNodeV2 => {
    const approvalNode: FlowNodeV2 = {
      id: s.id,
      kind: 'approval',
      data: {
        title: s.name,
        mode: s.mode,
        assigneeType: s.assigneeType ?? 'users',
        assigneeIds: s.assigneeIds ?? [],
        assigneeRole: s.assigneeRole,
        emptyApproverPolicy: 'admin',
      },
    };
    const rawCondition = s.conditionFeel?.trim();
    if (!rawCondition) {
      return approvalNode;
    }
    return {
      id: allocateGeneratedId(`cond_${s.id}`),
      kind: 'condition_split',
      data: { title: `${s.name}条件判断` },
      branches: [
        {
          id: allocateGeneratedId(`branch_${s.id}_match`),
          kind: 'condition_branch',
          data: {
            title: `满足条件进入${s.name}`,
            conditionFeel: rawCondition,
          },
          branches: [approvalNode],
        },
        {
          id: allocateGeneratedId(`branch_${s.id}_default`),
          kind: 'condition_branch',
          data: {
            title: '其他情况（直接跳过）',
          },
          branches: [],
        },
      ],
    };
  });
  const endId = allocateGeneratedId('end_0');
  return {
    schemaVersion: 2,
    nodes: [
      { id: startId, kind: 'start', data: { title: '发起人' } },
      ...convertedNodes,
      { id: endId, kind: 'end', data: { title: '流程结束' } },
    ],
  };
}

function oaNodeToFlowGram(node: FlowNodeV2): FlowNodeJSON {
  const fg: FlowNodeJSON = {
    id: node.id,
    type: node.kind,
    data: { ...node.data },
  };
  if (node.branches && node.branches.length > 0) {
    fg.blocks = node.branches.map(oaNodeToFlowGram);
  } else if (
    node.kind === 'condition_branch' ||
    node.kind === 'parallel_branch'
  ) {
    fg.blocks = [];
  }
  return fg;
}

export function toFlowGramDocument(flow: FlowDefinitionV2): FlowDocumentJSON {
  const nodes = flow.nodes ?? [];
  const hasStart = nodes.some((n) => n.kind === 'start');
  const hasEnd = nodes.some((n) => n.kind === 'end');

  const fullNodes: FlowNodeV2[] = [
    ...(hasStart ? [] : [{ id: 'start_0', kind: 'start' as const, data: { title: '发起人' } }]),
    ...nodes,
    ...(hasEnd ? [] : [{ id: 'end_0', kind: 'end' as const, data: { title: '流程结束' } }]),
  ];

  return {
    nodes: fullNodes.map(oaNodeToFlowGram),
  };
}

function flowGramNodeToOa(node: FlowNodeJSON): FlowNodeV2 {
  const kind = (node.type as OaCanvasNodeKind) || 'approval';
  const rawData = (node.data ?? {}) as Partial<CanvasNodeData>;
  const oa: FlowNodeV2 = {
    id: node.id,
    kind,
    data: {
      ...rawData,
      title: rawData.title || kind,
    },
  };
  if (node.blocks && node.blocks.length > 0) {
    oa.branches = node.blocks.map(flowGramNodeToOa);
  }
  return oa;
}

export function fromFlowGramDocument(doc: FlowDocumentJSON): FlowDefinitionV2 {
  return {
    schemaVersion: 2,
    nodes: doc.nodes.map(flowGramNodeToOa),
  };
}
