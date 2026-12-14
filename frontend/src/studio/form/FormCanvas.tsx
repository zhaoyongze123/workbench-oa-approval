import { useMemo, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import {
  SortableContext,
  defaultAnimateLayoutChanges,
  rectSortingStrategy,
  useSortable,
  type AnimateLayoutChanges,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import Form from '@rjsf/shadcn';
import type { RJSFSchema } from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';
import {
  ArrowDown,
  ArrowUp,
  Columns2,
  GitBranch,
  GripVertical,
  Monitor,
  Rows2,
  Smartphone,
} from 'lucide-react';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { toast } from 'sonner';
import {
  CopyAnimatedIcon,
  EyeAnimatedIcon,
  PenLineAnimatedIcon,
  RedoAnimatedIcon,
  TrashAnimatedIcon,
  UndoAnimatedIcon,
} from '@/components/motion';
import {
  OA_RJSF_FIELDS,
  OA_RJSF_TEMPLATES,
  OA_RJSF_WIDGETS,
} from '@/components/rjsf-widgets';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  FORM_GRID_CANVAS_CLASS,
  FORM_GRID_CONTAINER_CLASS,
  getFieldGridSpanClass,
} from '@/lib/form-grid-layout';
import { MOTION_DURATION, MOTION_EASE } from '@/lib/motion';
import { cn } from '@/lib/utils';
import type { OaFormRule } from '../../../../src/shared/form-rules/index.js';
import {
  controlsToSchema,
  type FormControlItem,
} from './control-catalog';
import { FieldVisualPreview } from './FieldVisualPreview';
import {
  applyFormulasAndLinkage,
  buildRuntimeSchemaAndUi,
} from './linkage-engine';

const animateLayoutChanges: AnimateLayoutChanges = (args) =>
  defaultAnimateLayoutChanges({ ...args, wasDragging: true });

interface SortableFieldCardProps {
  item: FormControlItem;
  index: number;
  total: number;
  selected: boolean;
  hasLinkedRule?: boolean;
  isDropTarget: boolean;
  dropPosition: 'before' | 'after' | null;
  onSelect: () => void;
  onMove: (from: number, to: number) => void;
  onToggleColSpan?: (index: number) => void;
  onDuplicate: (index: number) => void;
  onDelete: (index: number) => void;
}
function SortableFieldCard({
  item,
  index,
  total,
  selected,
  hasLinkedRule = false,
  isDropTarget,
  dropPosition,
  onSelect,
  onMove,
  onToggleColSpan,
  onDuplicate,
  onDelete,
}: SortableFieldCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: item.key,
    data: { source: 'canvas', index },
    animateLayoutChanges: prefersReducedMotion ? () => false : animateLayoutChanges,
  });

  // Use CSS.Translate (not CSS.Transform) so mixed-span cards never scaleX/scaleY deform.
  const style = {
    transform: CSS.Translate.toString(transform),
    transition: prefersReducedMotion ? undefined : transition,
  };

  const isHalf = item.colSpan === 6;
  const hasLinkage = Boolean(
    hasLinkedRule ||
      item.linkage?.whenField ||
      (item.linkage?.conditions && item.linkage.conditions.length > 0),
  );

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-testid={`canvas-field-${item.key}`}
      data-col-span={item.colSpan ?? 12}
      data-dragging={isDragging ? 'true' : 'false'}
      onClick={onSelect}
      className={cn(
        'group relative rounded-lg border bg-card p-3.5 transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--ease-out-expo)]',
        getFieldGridSpanClass(item.colSpan),
        selected && !isDragging
          ? 'border-primary ring-2 ring-primary/15 shadow-xs'
          : 'border-border hover:border-primary/40 hover:shadow-2xs',
        isDragging &&
          'border-dashed border-primary/50 bg-primary/5 shadow-none',
        isDropTarget && !isDragging && 'ring-2 ring-primary/40 border-primary',
      )}
    >
      {isDropTarget && !isDragging && dropPosition && (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute z-20 rounded-full bg-primary',
            isHalf
              ? cn(
                  'top-2 bottom-2 w-1',
                  dropPosition === 'before' ? '-left-2' : '-right-2',
                )
              : cn(
                  'left-2 right-2 h-1',
                  dropPosition === 'before' ? '-top-2' : '-bottom-2',
                ),
          )}
        />
      )}

      {!isDragging && (
        <div
          className={cn(
            'absolute -top-3 right-2 z-10 flex items-center gap-0.5 rounded-md border bg-background px-1 py-0.5 shadow-xs transition-[opacity,transform,translate] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)]',
            selected
              ? 'scale-100 translate-y-0 opacity-100'
              : 'pointer-events-none scale-95 translate-y-1 opacity-0 group-hover:pointer-events-auto group-hover:scale-100 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:scale-100 group-focus-within:translate-y-0 group-focus-within:opacity-100',
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {onToggleColSpan && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-1.5 text-[11px]"
              aria-label={isHalf ? '切换为整行' : '切换为半行'}
              onClick={() => onToggleColSpan(index)}
            >
              {isHalf ? (
                <>
                  <Rows2 className="h-3 w-3" />
                  <span>整行</span>
                </>
              ) : (
                <>
                  <Columns2 className="h-3 w-3" />
                  <span>半行</span>
                </>
              )}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0"
            disabled={index === 0}
            aria-label="上移"
            title="上移"
            onClick={() => onMove(index, index - 1)}
          >
            <ArrowUp data-oa-icon-motion="up" className="h-3 w-3" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0"
            disabled={index === total - 1}
            aria-label="下移"
            title="下移"
            onClick={() => onMove(index, index + 1)}
          >
            <ArrowDown data-oa-icon-motion="down" className="h-3 w-3" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0"
            aria-label="复制字段"
            title="复制字段"
            onClick={() => onDuplicate(index)}
          >
            <CopyAnimatedIcon className="h-3 w-3" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
            aria-label="删除字段"
            title="删除字段"
            onClick={() => onDelete(index)}
          >
            <TrashAnimatedIcon className="h-3 w-3" />
          </Button>
        </div>
      )}

      <div className={cn('space-y-2', isDragging && 'opacity-35')}>
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            className="shrink-0 cursor-grab touch-none rounded-xs text-muted-foreground hover:text-foreground active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`拖拽排序 ${item.title}`}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="h-4 w-4" />
          </button>
          <span
            title={item.title}
            className="min-w-0 flex-1 truncate text-sm font-medium text-foreground"
          >
            {item.title}
          </span>
          {item.required && (
            <span className="shrink-0 text-xs font-semibold text-destructive">
              *
            </span>
          )}
          {item.formula && (
            <Badge
              variant="outline"
              className="shrink-0 whitespace-nowrap text-[10px] font-normal"
            >
              公式
            </Badge>
          )}
          {hasLinkage && (
            <Badge
              variant="outline"
              className="shrink-0 whitespace-nowrap text-[10px] font-normal"
            >
              联动
            </Badge>
          )}
        </div>

        <div className="pointer-events-none select-none">
          <FieldVisualPreview item={item} />
          {item.description && item.controlType !== 'note' && (
            <p className="mt-1 truncate text-[11px] text-muted-foreground">
              {item.description}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
interface FormCanvasProps {
  controls: FormControlItem[];
  rootExtras: Record<string, unknown>;
  rootUiExtras: Record<string, unknown>;
  selectedKey: string | null;
  rules?: OaFormRule[];
  rulesCount?: number;
  linkedFieldKeys?: Set<string>;
  activeDragId?: string | null;
  overId?: string | null;
  overPosition?: 'before' | 'after' | null;
  onSelectKey: (key: string) => void;
  onMove: (from: number, to: number) => void;
  onToggleColSpan?: (index: number) => void;
  onDuplicate: (index: number) => void;
  onDelete: (index: number) => void;
  onOpenRules?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
}

export function FormCanvas({
  controls,
  rootExtras,
  rootUiExtras,
  selectedKey,
  rules,
  rulesCount = 0,
  linkedFieldKeys,
  activeDragId = null,
  overId = null,
  overPosition = null,
  onSelectKey,
  onMove,
  onToggleColSpan,
  onDuplicate,
  onDelete,
  onOpenRules,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
}: FormCanvasProps) {
  const [mode, setMode] = useState<'design' | 'preview'>('design');
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'mobile'>(
    'desktop',
  );
  const [previewData, setPreviewData] = useState<Record<string, unknown>>({});

  const { setNodeRef, isOver } = useDroppable({
    id: 'form-canvas-dropzone',
  });

  const { formSchema, uiSchema } = useMemo(
    () =>
      controlsToSchema(
        controls,
        rootExtras,
        rootUiExtras,
        rules,
      ),
    [controls, rootExtras, rootUiExtras, rules],
  );

  const { visibleSchema, visibleUiSchema } = useMemo(
    () => buildRuntimeSchemaAndUi(formSchema, uiSchema, previewData),
    [formSchema, uiSchema, previewData],
  );

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/25">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-background px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {onUndo && onRedo && (
            <div className="flex items-center gap-1 pr-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                disabled={!canUndo}
                onClick={onUndo}
              >
                <UndoAnimatedIcon className="h-3.5 w-3.5" />
                撤销
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                disabled={!canRedo}
                onClick={onRedo}
              >
                <RedoAnimatedIcon className="h-3.5 w-3.5" />
                重做
              </Button>
            </div>
          )}
          <span className="shrink-0 whitespace-nowrap">
            共 {controls.length} 个控件
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {onOpenRules && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={onOpenRules}
            >
              <GitBranch data-oa-icon-motion="settings" className="h-3.5 w-3.5" />
              联动规则{rulesCount > 0 ? ` (${rulesCount})` : ''}
            </Button>
          )}
          {mode === 'preview' && (
            <div className="flex items-center gap-1 rounded-md border bg-muted/40 p-0.5">
              <Button
                type="button"
                variant={previewViewport === 'desktop' ? 'secondary' : 'ghost'}
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                aria-pressed={previewViewport === 'desktop'}
                onClick={() => setPreviewViewport('desktop')}
              >
                <Monitor className="h-3.5 w-3.5" />
                桌面端
              </Button>
              <Button
                type="button"
                variant={previewViewport === 'mobile' ? 'secondary' : 'ghost'}
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                aria-pressed={previewViewport === 'mobile'}
                onClick={() => setPreviewViewport('mobile')}
              >
                <Smartphone className="h-3.5 w-3.5" />
                移动端
              </Button>
            </div>
          )}
          <div className="flex items-center gap-1 rounded-md border bg-muted/40 p-0.5">
            <Button
              type="button"
              variant={mode === 'design' ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 gap-1.5 px-2.5 text-xs"
              aria-pressed={mode === 'design'}
              onClick={() => setMode('design')}
            >
              <PenLineAnimatedIcon className="h-3.5 w-3.5" />
              设计画布
            </Button>
            <Button
              type="button"
              variant={mode === 'preview' ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 gap-1.5 px-2.5 text-xs"
              aria-pressed={mode === 'preview'}
              onClick={() => setMode('preview')}
            >
              <EyeAnimatedIcon className="h-3.5 w-3.5" />
              真实预览
            </Button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 sm:p-4 xl:p-6">
        <div
          className={cn(
            'mx-auto transition-[max-width] duration-300 ease-[var(--ease-out-expo)]',
            mode === 'preview' && previewViewport === 'mobile'
              ? 'max-w-sm'
              : 'max-w-2xl',
          )}
        >
          <AnimatePresence mode="wait" initial={false}>
            {mode === 'design' ? (
              <m.div
                key="canvas-design"
                initial={{ opacity: 0, y: 10 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: {
                    duration: MOTION_DURATION.normal,
                    ease: MOTION_EASE.outExpo,
                  },
                }}
                exit={{
                  opacity: 0,
                  y: -4,
                  transition: { duration: 0.09, ease: MOTION_EASE.inOutCubic },
                }}
              >
                <div
                  ref={setNodeRef}
                  data-testid="form-canvas-dropzone"
                  className={cn(
                    FORM_GRID_CONTAINER_CLASS,
                    'min-h-[420px] rounded-xl border bg-background p-3 shadow-xs transition-colors sm:p-5',
                    isOver && 'border-primary bg-primary/5',
                  )}
                >
                  {controls.length === 0 ? (
                    <div className="flex h-72 flex-col items-center justify-center rounded-lg border border-dashed text-center">
                      <p className="text-sm font-medium text-foreground">
                        画布暂无表单控件
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        请从左侧控件库点击或拖拽控件到此处
                      </p>
                    </div>
                  ) : (
                    <SortableContext
                      items={controls.map((c) => c.key)}
                      strategy={rectSortingStrategy}
                    >
                      <div className={FORM_GRID_CANVAS_CLASS}>
                        {controls.map((item, idx) => (
                          <SortableFieldCard
                            key={item.key}
                            item={item}
                            index={idx}
                            total={controls.length}
                            selected={selectedKey === item.key}
                            hasLinkedRule={linkedFieldKeys?.has(item.key) ?? false}
                            isDropTarget={
                              overId === item.key && activeDragId !== item.key
                            }
                            dropPosition={
                              overId === item.key ? overPosition : null
                            }
                            onSelect={() => onSelectKey(item.key)}
                            onMove={onMove}
                            onToggleColSpan={onToggleColSpan}
                            onDuplicate={onDuplicate}
                            onDelete={onDelete}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  )}
                </div>
              </m.div>
            ) : (
              <m.div
                key="canvas-preview"
                initial={{ opacity: 0, y: 10 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: {
                    duration: MOTION_DURATION.normal,
                    ease: MOTION_EASE.outExpo,
                  },
                }}
                exit={{
                  opacity: 0,
                  y: -4,
                  transition: { duration: 0.09, ease: MOTION_EASE.inOutCubic },
                }}
                data-testid="form-preview-container"
                className="rounded-xl border bg-background p-6 shadow-xs"
              >
                {controls.length === 0 ? (
                  <p className="py-12 text-center text-sm text-muted-foreground">
                    暂无控件可预览
                  </p>
                ) : (
                  <Form
                    schema={visibleSchema as RJSFSchema}
                    uiSchema={visibleUiSchema}
                    formData={previewData}
                    validator={validator}
                    widgets={OA_RJSF_WIDGETS}
                    fields={OA_RJSF_FIELDS}
                    templates={OA_RJSF_TEMPLATES}
                    onChange={(e) => {
                      const raw = (e.formData ?? {}) as Record<string, unknown>;
                      const { nextData } = applyFormulasAndLinkage(
                        formSchema,
                        raw,
                      );
                      setPreviewData(nextData);
                    }}
                    onSubmit={() => {
                      toast.success('表单校验通过，可正常提交');
                    }}
                  >
                    <div className="pt-2">
                      <Button type="submit" size="sm">
                        测试表单校验
                      </Button>
                    </div>
                  </Form>
                )}
              </m.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </main>
  );
}
