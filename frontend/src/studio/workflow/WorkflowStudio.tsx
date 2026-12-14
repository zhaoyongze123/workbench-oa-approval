import 'reflect-metadata';
import '@flowgram.ai/fixed-layout-editor/index.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EditorRenderer,
  FixedLayoutEditorProvider,
  FlowLayoutDefault,
  FlowNodeSplitType,
  FlowRendererKey,
  HistoryService,
  useClientContext,
  usePlaygroundTools,
  type FixedLayoutPluginContext,
  type FlowNodeEntity,
  type FlowNodeRegistry,
} from '@flowgram.ai/fixed-layout-editor';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { RedoAnimatedIcon, UndoAnimatedIcon } from '@/components/motion';
import { Button } from '@/components/ui/button';
import type { AdminTemplate, FlowDefinitionV2 } from '@/lib/api';
import {
  fromFlowGramDocument,
  normalizeToFlowV2,
  toFlowGramDocument,
  type CanvasNodeData,
  type OaCanvasNodeKind,
} from './flowgram-adapter';
import type { FlowNodeV2 } from '@/lib/api';

function collectStageNodes(nodes: FlowNodeV2[]): Array<{ id: string; title: string }> {
  const out: Array<{ id: string; title: string }> = [];
  for (const n of nodes) {
    if (n.kind === 'approval' || n.kind === 'handling') {
      out.push({ id: n.id, title: n.data?.title || n.id });
    }
    if (n.branches && n.branches.length > 0) {
      out.push(...collectStageNodes(n.branches));
    }
  }
  return out;
}

function applyOverrides(
  nodes: FlowNodeV2[],
  overrides: Map<string, Partial<CanvasNodeData>>,
): FlowNodeV2[] {
  return nodes.map((n) => {
    const patch = overrides.get(n.id);
    const nextData = patch ? { ...n.data, ...patch } : n.data;
    if (patch) {
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) {
          delete (nextData as unknown as Record<string, unknown>)[k];
        }
      }
    }
    return {
      ...n,
      data: nextData,
      ...(n.branches ? { branches: applyOverrides(n.branches, overrides) } : {}),
    };
  });
}
import { InlineNodeAdder } from './InlineNodeAdder';
import { NodeConfigDrawer } from './NodeConfigDrawer';
import { OaNodeCard } from './OaNodeCard';
import { WorkflowStudioContext } from './workflow-context';

const NODE_REGISTRIES: FlowNodeRegistry[] = [
  {
    type: 'start',
    meta: { isStart: true, selectable: false, copyDisable: true },
  },
  {
    type: 'end',
    meta: { isNodeEnd: true, selectable: false, copyDisable: true },
  },
  { type: 'approval', meta: { defaultExpanded: true } },
  { type: 'handling', meta: { defaultExpanded: true } },
  { type: 'cc', meta: { defaultExpanded: true } },
  {
    type: 'condition_split',
    extend: FlowNodeSplitType.DYNAMIC_SPLIT,
    meta: { defaultExpanded: true },
  },
  { type: 'condition_branch', extend: 'block' },
  {
    type: 'parallel_split',
    extend: FlowNodeSplitType.STATIC_SPLIT,
    meta: { defaultExpanded: true },
  },
  { type: 'parallel_branch', extend: 'block' },
];

function StudioToolbar({ onChanged }: { onChanged: () => void }) {
  const ctx = useClientContext();
  const tools = usePlaygroundTools();
  const history = ctx.get(HistoryService);

  return (
    <div className="flex items-center justify-between border-b bg-card px-4 py-2">
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 gap-1 px-2 text-xs"
          onClick={() => {
            void Promise.resolve(history.undo()).then(onChanged);
          }}
        >
          <UndoAnimatedIcon className="h-3.5 w-3.5" />
          撤销
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 gap-1 px-2 text-xs"
          onClick={() => {
            void Promise.resolve(history.redo()).then(onChanged);
          }}
        >
          <RedoAnimatedIcon className="h-3.5 w-3.5" />
          重做
        </Button>
      </div>

      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0"
          aria-label="缩小画布"
          title="缩小画布"
          onClick={() => tools.zoomout()}
        >
          <ZoomOut data-oa-icon-motion="zoom-out" className="h-3.5 w-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0"
          aria-label="放大画布"
          title="放大画布"
          onClick={() => tools.zoomin()}
        >
          <ZoomIn data-oa-icon-motion="zoom-in" className="h-3.5 w-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs"
          onClick={() => tools.fitView()}
        >
          <Maximize2 className="h-3.5 w-3.5" />
          居中适配
        </Button>
      </div>
    </div>
  );
}

function WorkflowNodeFocusController({
  focusNodeRequest,
  onSelectNode,
}: {
  focusNodeRequest?: { nodeId: string; nonce: number } | null;
  onSelectNode: (node: FlowNodeEntity) => void;
}) {
  const ctx = useClientContext();
  const tools = usePlaygroundTools();
  const ctxRef = useRef(ctx);
  const toolsRef = useRef(tools);
  const onSelectNodeRef = useRef(onSelectNode);
  const lastHandledNonceRef = useRef<number | null>(null);

  useEffect(() => {
    ctxRef.current = ctx;
    toolsRef.current = tools;
    onSelectNodeRef.current = onSelectNode;
  });

  useEffect(() => {
    if (!focusNodeRequest?.nodeId) return;
    if (lastHandledNonceRef.current === focusNodeRequest.nonce) return;

    let cancelled = false;
    let rafId = 0;
    let fitTimerId = 0;
    let attempts = 0;

    const tryFocus = () => {
      if (cancelled) return;
      const node = ctxRef.current.document.getNode(focusNodeRequest.nodeId);
      if (node) {
        lastHandledNonceRef.current = focusNodeRequest.nonce;
        onSelectNodeRef.current(node);
        fitTimerId = window.setTimeout(() => {
          if (!cancelled) {
            void toolsRef.current.fitView();
          }
        }, 60);
        return;
      }
      attempts += 1;
      if (attempts < 20) {
        rafId = window.requestAnimationFrame(tryFocus);
      }
    };

    tryFocus();
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(fitTimerId);
    };
  }, [focusNodeRequest]);

  return null;
}

interface WorkflowStudioProps {
  flowConfig: AdminTemplate['flowConfig'];
  formSchema: Record<string, unknown>;
  focusNodeRequest?: { nodeId: string; nonce: number } | null;
  onChange: (nextFlow: FlowDefinitionV2) => void;
}

export function WorkflowStudio({
  flowConfig,
  formSchema,
  focusNodeRequest,
  onChange,
}: WorkflowStudioProps) {
  const editorRef = useRef<FixedLayoutPluginContext | null>(null);
  const nodeDataOverridesRef = useRef<Map<string, Partial<CanvasNodeData>>>(
    new Map(),
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedKind, setSelectedKind] = useState<OaCanvasNodeKind | null>(
    null,
  );
  const [selectedData, setSelectedData] =
    useState<Partial<CanvasNodeData> | null>(null);
  const [availableStages, setAvailableStages] = useState<
    Array<{ id: string; title: string }>
  >(() => collectStageNodes(normalizeToFlowV2(flowConfig).nodes));

  const syncFromEditor = useCallback(() => {
    if (!editorRef.current) return;
    const fgJson = editorRef.current.document.toJSON();
    const v2 = fromFlowGramDocument(fgJson);
    const mergedNodes = applyOverrides(v2.nodes, nodeDataOverridesRef.current);
    setAvailableStages(collectStageNodes(mergedNodes));
    onChange({ ...v2, nodes: mergedNodes });
  }, [onChange]);

  const handleSelectNode = useCallback((node: FlowNodeEntity) => {
    setSelectedNodeId(node.id);
    setSelectedKind((node.flowNodeType as OaCanvasNodeKind) || 'approval');
    const baseData = (node.toJSON().data as Partial<CanvasNodeData>) ?? {};
    const override = nodeDataOverridesRef.current.get(node.id) ?? {};
    setSelectedData({ ...baseData, ...override });
  }, []);

  const updateSelectedField = useCallback(
    <K extends keyof CanvasNodeData>(key: K, val: CanvasNodeData[K]) => {
      if (!selectedNodeId || !editorRef.current) return;
      const node = editorRef.current.document.getNode(selectedNodeId);
      if (!node) return;
      const prevOverride =
        nodeDataOverridesRef.current.get(selectedNodeId) ?? {};
      nodeDataOverridesRef.current.set(selectedNodeId, {
        ...prevOverride,
        [key]: val,
      });
      setSelectedData((prev) => ({ ...(prev ?? {}), [key]: val }));
      editorRef.current.operation.setFormValue(node, key, val);
      syncFromEditor();
    },
    [selectedNodeId, syncFromEditor],
  );

  const initialData = useMemo(
    () => toFlowGramDocument(normalizeToFlowV2(flowConfig)),
    // Initialize editor once per mount; key prop on WorkflowStudio resets when switching templates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const materials = useMemo(
    () => ({
      renderDefaultNode: OaNodeCard,
      components: {
        [FlowRendererKey.ADDER]: InlineNodeAdder,
        [FlowRendererKey.DRAG_NODE]: () => null,
        [FlowRendererKey.BRANCH_ADDER]: () => null,
        [FlowRendererKey.DRAGGABLE_ADDER]: () => null,
        [FlowRendererKey.DRAG_HIGHLIGHT_ADDER]: () => null,
        [FlowRendererKey.COLLAPSE]: () => null,
      },
    }),
    [],
  );

  const formFieldLabels = useMemo(() => {
    const props = (formSchema?.properties ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    const map: Record<string, string> = {};
    for (const [key, prop] of Object.entries(props)) {
      map[key] = typeof prop?.title === 'string' && prop.title.trim() ? prop.title.trim() : key;
    }
    return map;
  }, [formSchema]);

  const contextValue = useMemo(
    () => ({
      selectedId: selectedNodeId,
      onSelect: handleSelectNode,
      onChanged: syncFromEditor,
      formFieldLabels,
    }),
    [selectedNodeId, handleSelectNode, syncFromEditor, formFieldLabels],
  );

  return (
    <WorkflowStudioContext.Provider value={contextValue}>
      <FixedLayoutEditorProvider
        ref={editorRef}
        initialData={initialData}
        defaultLayout={FlowLayoutDefault.VERTICAL_FIXED_LAYOUT}
        history={{ enable: true }}
        nodeRegistries={NODE_REGISTRIES}
        materials={materials}
      >
        <WorkflowNodeFocusController
          focusNodeRequest={focusNodeRequest}
          onSelectNode={handleSelectNode}
        />
        <div className="flex min-h-0 flex-1 overflow-hidden rounded-lg border bg-card">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <StudioToolbar onChanged={syncFromEditor} />
            <div className="relative min-h-0 flex-1 bg-muted/25">
              <EditorRenderer />
            </div>
          </div>
          <NodeConfigDrawer
            nodeId={selectedNodeId}
            nodeKind={selectedKind}
            data={selectedData}
            formSchema={formSchema}
            availableStages={availableStages}
            onUpdateField={updateSelectedField}
          />
        </div>
      </FixedLayoutEditorProvider>
    </WorkflowStudioContext.Provider>
  );
}

export default WorkflowStudio;
