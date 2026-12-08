import { useMemo, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import {
  SortableContext,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import Form from '@rjsf/shadcn';
import type { RJSFSchema } from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  GripVertical,
  Monitor,
  PenLine,
  Redo2,
  Smartphone,
  Trash2,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  OA_RJSF_FIELDS,
  OA_RJSF_TEMPLATES,
  OA_RJSF_WIDGETS,
} from '@/components/rjsf-widgets';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  CONTROL_CATALOG,
  controlsToSchema,
  type FormControlItem,
} from './control-catalog';
import {
  applyFormulasAndLinkage,
  buildRuntimeSchemaAndUi,
} from './linkage-engine';

interface SortableFieldCardProps {
  item: FormControlItem;
  index: number;
  total: number;
  selected: boolean;
  onSelect: () => void;
  onMove: (from: number, to: number) => void;
  onDuplicate: (index: number) => void;
  onDelete: (index: number) => void;
}

function SortableFieldCard({
  item,
  index,
  total,
  selected,
  onSelect,
  onMove,
  onDuplicate,
  onDelete,
}: SortableFieldCardProps) {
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
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const metaLabel =
    CONTROL_CATALOG.find((c) => c.type === item.controlType)?.label ??
    item.controlType;

  return (
    <div
      ref={setNodeRef}
      style={style}
      onClick={onSelect}
      className={cn(
        'group relative rounded-lg border bg-card p-3.5 transition-all',
        item.colSpan === 6 ? 'col-span-12 md:col-span-6' : 'col-span-12',
        selected
          ? 'border-primary ring-2 ring-primary/15'
          : 'border-border hover:border-primary/40',
        isDragging && 'opacity-50 shadow-lg',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            className="cursor-grab text-muted-foreground hover:text-foreground active:cursor-grabbing"
            aria-label={`拖拽排序 ${item.title}`}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-medium text-foreground">
                {item.title}
              </span>
              {item.required && (
                <span className="text-xs font-semibold text-destructive">*</span>
              )}
              <Badge
                variant="secondary"
                className="shrink-0 whitespace-nowrap text-[10px] font-normal"
              >
                {metaLabel}
              </Badge>
              {item.colSpan === 6 && (
                <Badge
                  variant="outline"
                  className="shrink-0 whitespace-nowrap text-[10px] font-normal"
                >
                  半行
                </Badge>
              )}
              {item.formula && (
                <Badge
                  variant="outline"
                  className="shrink-0 whitespace-nowrap text-[10px] font-normal"
                >
                  公式
                </Badge>
              )}
              {(item.linkage?.whenField ||
                (item.linkage?.conditions &&
                  item.linkage.conditions.length > 0)) && (
                <Badge
                  variant="outline"
                  className="shrink-0 whitespace-nowrap text-[10px] font-normal"
                >
                  联动
                </Badge>
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              {item.placeholder || item.description || '点击右侧配置字段属性'}
            </div>
          </div>
        </div>

        <div
          className={cn(
            'flex items-center gap-0.5 transition-opacity',
            selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0"
            disabled={index === 0}
            aria-label="上移"
            onClick={() => onMove(index, index - 1)}
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0"
            disabled={index === total - 1}
            aria-label="下移"
            onClick={() => onMove(index, index + 1)}
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0"
            aria-label="复制字段"
            onClick={() => onDuplicate(index)}
          >
            <Copy className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
            aria-label="删除字段"
            onClick={() => onDelete(index)}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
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
  onSelectKey: (key: string) => void;
  onMove: (from: number, to: number) => void;
  onDuplicate: (index: number) => void;
  onDelete: (index: number) => void;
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
  onSelectKey,
  onMove,
  onDuplicate,
  onDelete,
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
    () => controlsToSchema(controls, rootExtras, rootUiExtras),
    [controls, rootExtras, rootUiExtras],
  );

  const { visibleSchema, visibleUiSchema } = useMemo(
    () => buildRuntimeSchemaAndUi(formSchema, uiSchema, previewData),
    [formSchema, uiSchema, previewData],
  );

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/25">
      <div className="flex items-center justify-between border-b bg-background px-4 py-2.5">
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
                <Undo2 className="h-3.5 w-3.5" />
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
                <Redo2 className="h-3.5 w-3.5" />
                重做
              </Button>
            </div>
          )}
          <span>共 {controls.length} 个控件</span>
        </div>
        <div className="flex items-center gap-2">
          {mode === 'preview' && (
            <div className="flex items-center gap-1 rounded-md border bg-muted/40 p-0.5">
              <Button
                type="button"
                variant={previewViewport === 'desktop' ? 'secondary' : 'ghost'}
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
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
              onClick={() => setMode('design')}
            >
              <PenLine className="h-3.5 w-3.5" />
              设计画布
            </Button>
            <Button
              type="button"
              variant={mode === 'preview' ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={() => setMode('preview')}
            >
              <Eye className="h-3.5 w-3.5" />
              真实预览
            </Button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        <div
          className={cn(
            'mx-auto',
            mode === 'preview' && previewViewport === 'mobile'
              ? 'max-w-sm'
              : 'max-w-2xl',
          )}
        >
          {mode === 'design' ? (
            <div
              ref={setNodeRef}
              className={cn(
                'min-h-[420px] rounded-xl border bg-background p-5 shadow-xs transition-colors',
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
                  <div className="grid grid-cols-12 gap-2.5">
                    {controls.map((item, idx) => (
                      <SortableFieldCard
                        key={item.key}
                        item={item}
                        index={idx}
                        total={controls.length}
                        selected={selectedKey === item.key}
                        onSelect={() => onSelectKey(item.key)}
                        onMove={onMove}
                        onDuplicate={onDuplicate}
                        onDelete={onDelete}
                      />
                    ))}
                  </div>
                </SortableContext>
              )}
            </div>
          ) : (
            <div className="rounded-xl border bg-background p-6 shadow-xs">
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
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
