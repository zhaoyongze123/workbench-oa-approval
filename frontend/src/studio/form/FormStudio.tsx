import { useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragMoveEvent,
  type DragStartEvent,
  type DropAnimation,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { GripVertical } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import type { AdminTemplate, FlowNodeV2 } from '@/lib/api';
import type { OaFormRule } from '../../../../src/shared/form-rules/index.js';
import {
  CONTROL_CATALOG,
  controlsToSchema,
  createControlItem,
  renameFieldInRules,
  schemaToControls,
  type FormControlItem,
  type OaControlMeta,
  type OaControlType,
} from './control-catalog';
import { ControlPalette } from './ControlPalette';
import { FieldInspector } from './FieldInspector';
import { FieldVisualPreview } from './FieldVisualPreview';
import { FormCanvas } from './FormCanvas';
import { LinkageRulesDialog } from './LinkageRulesDialog';

interface FormStudioProps {
  formSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
  flowConfig?: AdminTemplate['flowConfig'];
  focusFieldRequest?: { key: string; nonce: number } | null;
  onChange: (next: {
    formSchema: Record<string, unknown>;
    uiSchema: Record<string, unknown>;
  }) => void;
}

function collectFlowReferences(
  key: string,
  nodes: FlowNodeV2[],
  out: string[],
) {
  for (const n of nodes) {
    if (n.data?.conditionFeel && n.data.conditionFeel.includes(`form.${key}`)) {
      out.push(`流程分支条件「${n.data.title || n.id}」`);
    }
    if (n.data?.formFieldKey === key) {
      out.push(`流程节点审批人「${n.data.title || n.id}」`);
    }
    if (n.branches && n.branches.length > 0) {
      collectFlowReferences(key, n.branches, out);
    }
  }
}

function findFieldReferences(
  key: string,
  controls: FormControlItem[],
  rules: OaFormRule[],
  flowConfig?: AdminTemplate['flowConfig'],
): string[] {
  const refs: string[] = [];
  for (const c of controls) {
    if (c.key !== key && c.formula && new RegExp(`\\b${key}\\b`).test(c.formula)) {
      refs.push(`表单计算公式「${c.title}」`);
    }
  }
  for (const r of rules) {
    const ruleJson = JSON.stringify(r);
    if (ruleJson.includes(`"${key}"`)) {
      refs.push(`表单联动规则「${r.name}」`);
    }
  }
  if (flowConfig && 'schemaVersion' in flowConfig && flowConfig.schemaVersion === 2) {
    collectFlowReferences(key, flowConfig.nodes, refs);
  } else if (flowConfig && 'stages' in flowConfig) {
    for (const st of flowConfig.stages) {
      if (st.conditionFeel && st.conditionFeel.includes(`form.${key}`)) {
        refs.push(`流程条件「${st.name}」`);
      }
    }
  }
  return refs;
}

type ActiveDragItem =
  | { source: 'palette'; id: string; meta: OaControlMeta }
  | { source: 'canvas'; id: string; item: FormControlItem };

const DROP_ANIMATION: DropAnimation = {
  duration: 180,
  easing: 'cubic-bezier(0.18, 0.67, 0.6, 1.22)',
};

export function FormStudio({
  formSchema,
  uiSchema,
  flowConfig,
  focusFieldRequest,
  onChange,
}: FormStudioProps) {
  const prefersReducedMotion = useReducedMotion();
  const parsed = useMemo(
    () => schemaToControls(formSchema, uiSchema),
    [formSchema, uiSchema],
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(
    parsed.controls[0]?.key ?? null,
  );

  const lastHandledFocusNonceRef = useRef<number | null>(null);

  useEffect(() => {
    if (!focusFieldRequest?.key) return;
    if (lastHandledFocusNonceRef.current === focusFieldRequest.nonce) return;
    const match = parsed.controls.find((c) => c.key === focusFieldRequest.key);
    if (!match) return;
    lastHandledFocusNonceRef.current = focusFieldRequest.nonce;
    const rafId = window.requestAnimationFrame(() => {
      setSelectedKey(match.key);
      const card = document.querySelector<HTMLElement>(
        `[data-testid="canvas-field-${match.key}"]`,
      );
      card?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [focusFieldRequest, parsed.controls]);
  const [activeDrag, setActiveDrag] = useState<ActiveDragItem | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [overPosition, setOverPosition] = useState<'before' | 'after' | null>(
    null,
  );
  const [rulesDialogOpen, setRulesDialogOpen] = useState(false);
  const [focusRuleId, setFocusRuleId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{
    index: number;
    title: string;
    refs: string[];
  } | null>(null);
  const [targetFieldKey, setTargetFieldKey] = useState<string | null>(null);
  const [past, setPast] = useState<
    Array<{ formSchema: Record<string, unknown>; uiSchema: Record<string, unknown> }>
  >([]);
  const [future, setFuture] = useState<
    Array<{ formSchema: Record<string, unknown>; uiSchema: Record<string, unknown> }>
  >([]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Pointer-first collision detection prevents jitter when dragging across mixed-span cards.
  const collisionDetection: CollisionDetection = useCallback((args) => {
    const prioritizeFields = (collisions: ReturnType<CollisionDetection>) => {
      const fields = collisions.filter((collision) => collision.id !== 'form-canvas-dropzone');
      return fields.length ? fields : collisions;
    };
    if (args.pointerCoordinates) {
      // Outside the canvas, dropping must cancel instead of snapping to the nearest field.
      return prioritizeFields(pointerWithin(args));
    }
    const rectCollisions = rectIntersection(args);
    if (rectCollisions.length > 0) return prioritizeFields(rectCollisions);
    return prioritizeFields(closestCenter(args));
  }, []);

  const commitControls = (
    nextControls: FormControlItem[],
    nextSelected?: string | null,
    nextRules: OaFormRule[] = parsed.rules,
  ) => {
    setPast((prev) => [...prev.slice(-29), { formSchema, uiSchema }]);
    setFuture([]);
    const { formSchema: nextSchema, uiSchema: nextUi } = controlsToSchema(
      nextControls,
      parsed.rootExtras,
      parsed.rootUiExtras,
      nextRules,
    );
    onChange({ formSchema: nextSchema, uiSchema: nextUi });
    if (nextSelected !== undefined) {
      setSelectedKey(nextSelected);
    }
  };

  const handleUndo = useCallback(() => {
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [{ formSchema, uiSchema }, ...f.slice(0, 29)]);
    onChange(prev);
  }, [past, formSchema, uiSchema, onChange]);

  const handleRedo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-29), { formSchema, uiSchema }]);
    onChange(next);
  }, [future, formSchema, uiSchema, onChange]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || document.querySelector('[role="dialog"][data-state="open"]')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const handleAddControl = (type: OaControlType, insertIndex?: number) => {
    const existingKeys = new Set(parsed.controls.map((c) => c.key));
    const item = createControlItem(type, existingKeys);
    const next = [...parsed.controls];
    if (
      insertIndex !== undefined &&
      insertIndex >= 0 &&
      insertIndex <= next.length
    ) {
      next.splice(insertIndex, 0, item);
    } else {
      next.push(item);
    }
    commitControls(next, item.key);
  };

  const handleMove = (from: number, to: number) => {
    if (to < 0 || to >= parsed.controls.length) return;
    commitControls(arrayMove(parsed.controls, from, to));
  };

  const handleToggleColSpan = (index: number) => {
    const target = parsed.controls[index];
    if (!target) return;
    const nextColSpan: 12 | 6 = target.colSpan === 6 ? 12 : 6;
    const next = parsed.controls.map((item, i) =>
      i === index ? { ...item, colSpan: nextColSpan } : item,
    );
    commitControls(next, target.key);
  };

  const handleDuplicate = (index: number) => {
    const source = parsed.controls[index];
    if (!source) return;
    const existingKeys = new Set(parsed.controls.map((c) => c.key));
    let copyKey = `${source.key}_copy`;
    let n = 2;
    while (existingKeys.has(copyKey)) {
      copyKey = `${source.key}_copy_${n}`;
      n += 1;
    }
    const cloned: FormControlItem = {
      ...source,
      key: copyKey,
      title: `${source.title}（副本）`,
    };
    const next = [...parsed.controls];
    next.splice(index + 1, 0, cloned);
    commitControls(next, cloned.key);
  };

  const performDelete = (index: number) => {
    const target = parsed.controls[index];
    const next = parsed.controls.filter((_, i) => i !== index);
    const nextSel =
      selectedKey === target?.key ? (next[0]?.key ?? null) : selectedKey;
    commitControls(next, nextSel);
  };

  const handleDelete = (index: number) => {
    const target = parsed.controls[index];
    if (!target) return;
    const refs = findFieldReferences(
      target.key,
      parsed.controls,
      parsed.rules,
      flowConfig,
    );
    if (refs.length > 0) {
      setPendingDelete({ index, title: target.title, refs });
      return;
    }
    performDelete(index);
  };

  const handleUpdateSelected = (patch: Partial<FormControlItem>) => {
    if (!selectedKey) return;
    const nextKey = patch.key?.trim() || selectedKey;
    const next = parsed.controls.map((item) =>
      item.key === selectedKey ? { ...item, ...patch, key: nextKey } : item,
    );
    const nextRules =
      nextKey !== selectedKey
        ? renameFieldInRules(parsed.rules, selectedKey, nextKey)
        : parsed.rules;
    commitControls(next, nextKey, nextRules);
  };

  const openRulesDialog = (
    ruleId: string | null = null,
    targetKey: string | null = null,
  ) => {
    setFocusRuleId(ruleId);
    setTargetFieldKey(targetKey);
    setRulesDialogOpen(true);
  };

  const linkedFieldKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const rule of parsed.rules) {
      if (!rule.enabled) continue;
      for (const action of rule.actions) {
        for (const tf of action.targetFields) {
          keys.add(tf);
        }
      }
    }
    return keys;
  }, [parsed.rules]);

  const clearDragState = () => {
    setActiveDrag(null);
    setOverId(null);
    setOverPosition(null);
  };

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current as
      | { source: 'palette'; controlType: OaControlType }
      | { source: 'canvas'; index: number }
      | undefined;
    if (data?.source === 'palette') {
      const meta = CONTROL_CATALOG.find((c) => c.type === data.controlType);
      if (meta) {
        setActiveDrag({
          source: 'palette',
          id: String(event.active.id),
          meta,
        });
      }
    } else if (data?.source === 'canvas') {
      const item = parsed.controls[data.index];
      if (item) {
        setActiveDrag({
          source: 'canvas',
          id: String(event.active.id),
          item,
        });
      }
    }
  };

  const resolveDropPosition = (event: DragMoveEvent | DragOverEvent | DragEndEvent): 'before' | 'after' => {
    const { active, over } = event;
    if (!over || over.id === 'form-canvas-dropzone') return 'after';
    const overItem = parsed.controls.find((item) => item.key === over.id);
    const sourceIndex = parsed.controls.findIndex((item) => item.key === active.id);
    const targetIndex = parsed.controls.findIndex((item) => item.key === over.id);
    // Keep the visual marker consistent with arrayMove's actual destination.
    if (sourceIndex >= 0 && targetIndex >= 0) return sourceIndex < targetIndex ? 'after' : 'before';
    const activeRect = active.rect.current.translated ?? active.rect.current.initial;
    if (!overItem || !activeRect) return 'after';
    if (overItem.colSpan === 6) {
      return activeRect.left + activeRect.width / 2 < over.rect.left + over.rect.width / 2 ? 'before' : 'after';
    }
    return activeRect.top + activeRect.height / 2 < over.rect.top + over.rect.height / 2 ? 'before' : 'after';
  };

  const handleDragOver = (event: DragMoveEvent | DragOverEvent) => {
    if (!event.over) {
      setOverId(null);
      setOverPosition(null);
      return;
    }
    setOverId(String(event.over.id));
    setOverPosition(resolveDropPosition(event));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    const dropPos = resolveDropPosition(event);
    clearDragState();
    if (!over) return;

    const activeData = active.data.current as
      | { source: 'palette'; controlType: OaControlType }
      | { source: 'canvas'; index: number }
      | undefined;

    if (activeData?.source === 'palette') {
      const overIdx = parsed.controls.findIndex((c) => c.key === over.id);
      const insertIdx =
        overIdx >= 0
          ? overIdx + (dropPos === 'after' ? 1 : 0)
          : parsed.controls.length;
      handleAddControl(activeData.controlType, insertIdx);
      return;
    }

    if (activeData?.source === 'canvas' && active.id !== over.id) {
      const oldIndex = parsed.controls.findIndex((c) => c.key === active.id);
      const newIndex = over.id === 'form-canvas-dropzone'
        ? parsed.controls.length - 1
        : parsed.controls.findIndex((c) => c.key === over.id);
      if (oldIndex >= 0 && newIndex >= 0 && oldIndex !== newIndex) {
        handleMove(oldIndex, newIndex);
      }
    }
  };

  const selectedItem =
    parsed.controls.find((c) => c.key === selectedKey) ?? null;

  return (
    <DndContext
      sensors={sensors}
      accessibility={{ screenReaderInstructions: { draggable: '按空格键开始拖动，使用方向键移动，空格键放置，Escape 取消。也可使用字段工具栏移动。' } }}
      collisionDetection={collisionDetection}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragMove={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={clearDragState}
    >
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-lg border bg-background">
        <ControlPalette onAddControl={(t) => handleAddControl(t)} />
        <FormCanvas
          controls={parsed.controls}
          rootExtras={parsed.rootExtras}
          rootUiExtras={parsed.rootUiExtras}
          selectedKey={selectedKey}
          rules={parsed.rules}
          rulesCount={parsed.rules.length}
          linkedFieldKeys={linkedFieldKeys}
          activeDragId={activeDrag?.id ?? null}
          overId={overId}
          overPosition={overPosition}
          onSelectKey={setSelectedKey}
          onMove={handleMove}
          onToggleColSpan={handleToggleColSpan}
          onDuplicate={handleDuplicate}
          onDelete={handleDelete}
          onOpenRules={() => openRulesDialog()}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          onUndo={handleUndo}
          onRedo={handleRedo}
        />
        <FieldInspector
          selected={selectedItem}
          allControls={parsed.controls}
          rules={parsed.rules}
          formSchema={formSchema}
          uiSchema={uiSchema}
          onUpdate={handleUpdateSelected}
          onOpenRulesForField={(ruleId, targetKey) =>
            openRulesDialog(ruleId ?? null, targetKey ?? null)
          }
        />
      </div>

      <LinkageRulesDialog
        open={rulesDialogOpen}
        onOpenChange={setRulesDialogOpen}
        controls={parsed.controls}
        rules={parsed.rules}
        initialFocusRuleId={focusRuleId}
        initialTargetFieldKey={targetFieldKey}
        onSaveRules={(nextRules) =>
          commitControls(parsed.controls, selectedKey, nextRules)
        }
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={`确认删除字段「${pendingDelete?.title ?? ''}」？`}
        description={`该字段当前被以下配置引用，删除后可能导致关联规则失效：${(pendingDelete?.refs ?? []).join('、')}。`}
        confirmLabel="仍要删除"
        variant="destructive"
        onConfirm={() => {
          if (pendingDelete) performDelete(pendingDelete.index);
          setPendingDelete(null);
        }}
      />

      <DragOverlay dropAnimation={prefersReducedMotion ? null : DROP_ANIMATION}>
        {activeDrag?.source === 'canvas' ? (
          <div
            data-testid="dnd-drag-overlay"
            className="w-72 rounded-lg border border-primary bg-card p-3.5 shadow-lg ring-2 ring-primary/20"
          >
            <div className="flex items-center gap-1.5">
              <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                {activeDrag.item.title}
              </span>
              {activeDrag.item.required && (
                <span className="shrink-0 text-xs font-semibold text-destructive">
                  *
                </span>
              )}
            </div>
            <div className="mt-2 pointer-events-none select-none">
              <FieldVisualPreview item={activeDrag.item} />
            </div>
          </div>
        ) : activeDrag?.source === 'palette' ? (
          <div
            data-testid="dnd-drag-overlay"
            className="w-56 rounded-md border border-primary bg-card px-3 py-2 text-xs font-medium shadow-lg ring-2 ring-primary/20"
          >
            + {activeDrag.meta.label}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
