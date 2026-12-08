import { useCallback, useEffect, useMemo, useState } from 'react';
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
  type DragStartEvent,
  type DropAnimation,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { GripVertical } from 'lucide-react';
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
  onChange: (next: {
    formSchema: Record<string, unknown>;
    uiSchema: Record<string, unknown>;
  }) => void;
}

type ActiveDragItem =
  | { source: 'palette'; id: string; meta: OaControlMeta }
  | { source: 'canvas'; id: string; item: FormControlItem };

const DROP_ANIMATION: DropAnimation = {
  duration: 180,
  easing: 'cubic-bezier(0.18, 0.67, 0.6, 1.22)',
};

export function FormStudio({ formSchema, uiSchema, onChange }: FormStudioProps) {
  const parsed = useMemo(
    () => schemaToControls(formSchema, uiSchema),
    [formSchema, uiSchema],
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(
    parsed.controls[0]?.key ?? null,
  );
  const [activeDrag, setActiveDrag] = useState<ActiveDragItem | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [overPosition, setOverPosition] = useState<'before' | 'after' | null>(
    null,
  );
  const [rulesDialogOpen, setRulesDialogOpen] = useState(false);
  const [focusRuleId, setFocusRuleId] = useState<string | null>(null);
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
    const pointerCollisions = pointerWithin(args);
    if (pointerCollisions.length > 0) return pointerCollisions;
    const rectCollisions = rectIntersection(args);
    if (rectCollisions.length > 0) return rectCollisions;
    return closestCenter(args);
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
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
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

  const handleDelete = (index: number) => {
    const target = parsed.controls[index];
    const next = parsed.controls.filter((_, i) => i !== index);
    const nextSel =
      selectedKey === target?.key ? (next[0]?.key ?? null) : selectedKey;
    commitControls(next, nextSel);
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

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) {
      setOverId(null);
      setOverPosition(null);
      return;
    }
    const overKey = String(over.id);
    setOverId(overKey);

    if (overKey === 'form-canvas-dropzone') {
      setOverPosition('after');
      return;
    }

    const overItem = parsed.controls.find((c) => c.key === overKey);
    const activeRect = active.rect.current.translated ?? active.rect.current.initial;
    if (overItem && activeRect) {
      if (overItem.colSpan === 6) {
        const activeCenterX = activeRect.left + activeRect.width / 2;
        const overCenterX = over.rect.left + over.rect.width / 2;
        setOverPosition(activeCenterX < overCenterX ? 'before' : 'after');
      } else {
        const activeCenterY = activeRect.top + activeRect.height / 2;
        const overCenterY = over.rect.top + over.rect.height / 2;
        setOverPosition(activeCenterY < overCenterY ? 'before' : 'after');
      }
    } else {
      setOverPosition('after');
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    const dropPos = overPosition;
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
      const newIndex = parsed.controls.findIndex((c) => c.key === over.id);
      if (oldIndex >= 0 && newIndex >= 0) {
        handleMove(oldIndex, newIndex);
      }
    }
  };

  const selectedItem =
    parsed.controls.find((c) => c.key === selectedKey) ?? null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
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

      <DragOverlay dropAnimation={DROP_ANIMATION}>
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
