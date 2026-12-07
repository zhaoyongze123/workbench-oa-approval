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
  return {
    schemaVersion: 2,
    nodes: [
      { id: 'start_0', kind: 'start', data: { title: '发起人' } },
      ...legacyStages.map(
        (s): FlowNodeV2 => ({
          id: s.id,
          kind: 'approval',
          data: {
            title: s.name,
            mode: s.mode,
            assigneeType: s.assigneeType ?? 'users',
            assigneeIds: s.assigneeIds ?? [],
            assigneeRole: s.assigneeRole,
            conditionFeel: s.conditionFeel,
            emptyApproverPolicy: 'admin',
          },
        }),
      ),
      { id: 'end_0', kind: 'end', data: { title: '流程结束' } },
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
