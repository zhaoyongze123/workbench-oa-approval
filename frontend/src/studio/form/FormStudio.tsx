import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  closestCenter,
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { arrayMove } from '@dnd-kit/sortable';
import {
  CONTROL_CATALOG,
  controlsToSchema,
  createControlItem,
  schemaToControls,
  type FormControlItem,
  type OaControlType,
} from './control-catalog';
import { ControlPalette } from './ControlPalette';
import { FieldInspector } from './FieldInspector';
import { FormCanvas } from './FormCanvas';

interface FormStudioProps {
  formSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
  onChange: (next: {
    formSchema: Record<string, unknown>;
    uiSchema: Record<string, unknown>;
  }) => void;
}

export function FormStudio({ formSchema, uiSchema, onChange }: FormStudioProps) {
  const parsed = useMemo(
    () => schemaToControls(formSchema, uiSchema),
    [formSchema, uiSchema],
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(
    parsed.controls[0]?.key ?? null,
  );
  const [activeDragLabel, setActiveDragLabel] = useState<string | null>(null);
  const [past, setPast] = useState<
    Array<{ formSchema: Record<string, unknown>; uiSchema: Record<string, unknown> }>
  >([]);
  const [future, setFuture] = useState<
    Array<{ formSchema: Record<string, unknown>; uiSchema: Record<string, unknown> }>
  >([]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const commitControls = (nextControls: FormControlItem[], nextSelected?: string | null) => {
    setPast((prev) => [...prev.slice(-29), { formSchema, uiSchema }]);
    setFuture([]);
    const { formSchema: nextSchema, uiSchema: nextUi } = controlsToSchema(
      nextControls,
      parsed.rootExtras,
      parsed.rootUiExtras,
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
    commitControls(next, nextKey);
  };

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current as
      | { source: 'palette'; controlType: OaControlType }
      | { source: 'canvas'; index: number }
      | undefined;
    if (data?.source === 'palette') {
      const label =
        CONTROL_CATALOG.find((c) => c.type === data.controlType)?.label ??
        data.controlType;
      setActiveDragLabel(label);
    } else if (data?.source === 'canvas') {
      const item = parsed.controls[data.index];
      setActiveDragLabel(item?.title ?? null);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragLabel(null);
    const { active, over } = event;
    if (!over) return;

    const activeData = active.data.current as
      | { source: 'palette'; controlType: OaControlType }
      | { source: 'canvas'; index: number }
      | undefined;

    if (activeData?.source === 'palette') {
      const overIdx = parsed.controls.findIndex((c) => c.key === over.id);
      handleAddControl(
        activeData.controlType,
        overIdx >= 0 ? overIdx : parsed.controls.length,
      );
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
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-lg border bg-background">
        <ControlPalette onAddControl={(t) => handleAddControl(t)} />
        <FormCanvas
          controls={parsed.controls}
          rootExtras={parsed.rootExtras}
          rootUiExtras={parsed.rootUiExtras}
          selectedKey={selectedKey}
          onSelectKey={setSelectedKey}
          onMove={handleMove}
          onDuplicate={handleDuplicate}
          onDelete={handleDelete}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          onUndo={handleUndo}
          onRedo={handleRedo}
        />
        <FieldInspector
          selected={selectedItem}
          allControls={parsed.controls}
          formSchema={formSchema}
          uiSchema={uiSchema}
          onUpdate={handleUpdateSelected}
        />
      </div>

      <DragOverlay>
        {activeDragLabel ? (
          <div className="rounded-md border bg-card px-3 py-1.5 text-xs font-medium shadow-md">
            {activeDragLabel}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
