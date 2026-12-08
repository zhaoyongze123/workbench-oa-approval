import {
  Calendar,
  CalendarRange,
  ChevronDown,
  Paperclip,
  Users,
} from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import { type FormControlItem } from './control-catalog';

interface FieldVisualPreviewProps {
  item: FormControlItem;
}

/**
 * Form-like visual representation of a control inside the Form Studio canvas.
 * Purely presentational (pointer-events-none) so clicking/dragging the card
 * never triggers inner input focus. Uses semantic tokens only.
 */
export function FieldVisualPreview({ item }: FieldVisualPreviewProps) {
  const placeholder = item.placeholder || '请输入';

  switch (item.controlType) {
    case 'divider':
      return (
        <div className="py-1.5">
          <Separator />
        </div>
      );

    case 'note':
      return (
        <div className="rounded-md border border-dashed bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          {item.description || '说明文字内容将在表单中作为提示信息展示'}
        </div>
      );

    case 'textarea':
      return (
        <div className="min-h-14 rounded-md border bg-background px-3 py-2 text-xs text-muted-foreground">
          {item.placeholder || '请输入详细内容'}
        </div>
      );

    case 'number':
      return (
        <div className="flex h-8 items-center justify-between rounded-md border bg-background px-3 text-xs text-muted-foreground">
          <span>{item.placeholder || '0'}</span>
          <span className="text-[11px]">数值</span>
        </div>
      );

    case 'currency':
      return (
        <div className="flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">¥</span>
          <span>{item.placeholder || '0.00'}</span>
        </div>
      );

    case 'select':
      return (
        <div className="flex h-8 items-center justify-between rounded-md border bg-background px-3 text-xs text-muted-foreground">
          <span className="truncate">{item.placeholder || '请选择'}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
        </div>
      );

    case 'multiselect':
      return (
        <div className="flex min-h-8 flex-wrap items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-xs text-muted-foreground">
          {(item.enumValues.length > 0
            ? item.enumValues.slice(0, 3)
            : ['选项一', '选项二']
          ).map((opt) => (
              <span
                key={opt}
                className="rounded-sm border bg-muted/50 px-1.5 py-0.5 text-[11px] text-foreground"
              >
                {opt}
              </span>
            ),
          )}
        </div>
      );

    case 'switch':
      return (
        <div className="flex h-8 items-center justify-between rounded-md border bg-background px-3 text-xs text-muted-foreground">
          <span>{item.description || '开关状态'}</span>
          <span className="inline-flex h-4 w-7 items-center rounded-full bg-muted p-0.5">
            <span className="h-3 w-3 rounded-full bg-background shadow-xs" />
          </span>
        </div>
      );

    case 'date':
      return (
        <div className="flex h-8 items-center justify-between rounded-md border bg-background px-3 text-xs text-muted-foreground">
          <span>{item.placeholder || '选择日期'}</span>
          <Calendar className="h-3.5 w-3.5 shrink-0 opacity-60" />
        </div>
      );

    case 'daterange':
      return (
        <div className="flex h-8 items-center justify-between rounded-md border bg-background px-3 text-xs text-muted-foreground">
          <span className="truncate">开始日期 ~ 结束日期</span>
          <CalendarRange className="h-3.5 w-3.5 shrink-0 opacity-60" />
        </div>
      );

    case 'user':
    case 'dept':
      return (
        <div className="flex h-8 items-center justify-between rounded-md border bg-background px-3 text-xs text-muted-foreground">
          <span className="truncate">
            {item.placeholder ||
              (item.controlType === 'dept' ? '选择部门' : '选择人员')}
          </span>
          <Users className="h-3.5 w-3.5 shrink-0 opacity-60" />
        </div>
      );

    case 'attachment':
      return (
        <div className="flex h-10 items-center gap-2 rounded-md border border-dashed bg-muted/20 px-3 text-xs text-muted-foreground">
          <Paperclip className="h-3.5 w-3.5 shrink-0 opacity-60" />
          <span className="truncate">点击或拖拽上传附件</span>
        </div>
      );

    case 'subtable': {
      const cols =
        item.subtableColumns && item.subtableColumns.length > 0
          ? item.subtableColumns.slice(0, 3)
          : [
              { key: 'col1', title: '明细项', type: 'text' as const },
              { key: 'col2', title: '金额', type: 'currency' as const },
            ];
      return (
        <div className="overflow-hidden rounded-md border bg-background text-[11px]">
          <div className="grid grid-cols-3 border-b bg-muted/40 px-2.5 py-1.5 font-medium text-muted-foreground">
            {cols.map((col) => (
              <span key={col.key} className="truncate">
                {col.title}
              </span>
            ))}
          </div>
          <div className="px-2.5 py-1.5 text-muted-foreground">
            + 添加明细行（共 {item.subtableColumns?.length ?? cols.length} 列）
          </div>
        </div>
      );
    }

    case 'text':
    default:
      return (
        <div className="flex h-8 items-center rounded-md border bg-background px-3 text-xs text-muted-foreground">
          <span className="truncate">{placeholder}</span>
        </div>
      );
  }
}
