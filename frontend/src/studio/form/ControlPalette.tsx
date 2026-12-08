import { useDraggable } from '@dnd-kit/core';
import {
  AlignLeft,
  Calendar,
  CalendarRange,
  CheckSquare,
  CircleDollarSign,
  FileText,
  Hash,
  ListChecks,
  Minus,
  Paperclip,
  Plus,
  Table2,
  ToggleLeft,
  Type,
  UserCheck,
  Users,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  CONTROL_CATALOG,
  CONTROL_CATEGORY_LABELS,
  type OaControlCategory,
  type OaControlMeta,
  type OaControlType,
} from './control-catalog';

const CONTROL_ICONS: Record<OaControlType, typeof Type> = {
  text: Type,
  textarea: AlignLeft,
  number: Hash,
  currency: CircleDollarSign,
  select: ListChecks,
  multiselect: CheckSquare,
  switch: ToggleLeft,
  date: Calendar,
  daterange: CalendarRange,
  user: UserCheck,
  dept: Users,
  attachment: Paperclip,
  subtable: Table2,
  divider: Minus,
  note: FileText,
};

interface PaletteItemProps {
  meta: OaControlMeta;
  onAdd: (type: OaControlType) => void;
}

function PaletteItem({ meta, onAdd }: PaletteItemProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `palette:${meta.type}`,
    data: { source: 'palette', controlType: meta.type },
  });
  const Icon = CONTROL_ICONS[meta.type];

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className={cn(
        'group flex cursor-grab items-center justify-between rounded-md border bg-card px-2.5 py-2 text-xs transition-colors hover:border-primary/40 hover:bg-accent/50 active:cursor-grabbing',
        isDragging && 'opacity-50',
      )}
      onClick={() => onAdd(meta.type)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onAdd(meta.type);
        }
      }}
    >
      <span className="flex items-center gap-2 font-medium text-foreground">
        <Icon className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary" />
        {meta.label}
      </span>
      <Plus className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
    </div>
  );
}

interface ControlPaletteProps {
  onAddControl: (type: OaControlType) => void;
}

const CATEGORIES: OaControlCategory[] = ['basic', 'business', 'layout'];

export function ControlPalette({ onAddControl }: ControlPaletteProps) {
  return (
    <aside className="flex min-h-0 w-52 shrink-0 flex-col border-r bg-background xl:w-60">
      <div className="border-b px-4 py-3">
        <div className="text-xs font-semibold tracking-wide text-foreground">
          控件库
        </div>
        <div className="mt-0.5 text-[11px] text-muted-foreground">
          点击或拖拽添加到表单画布
        </div>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-3">
        {CATEGORIES.map((cat) => {
          const items = CONTROL_CATALOG.filter(
            (c) => c.category === cat && !c.deprecated,
          );
          return (
            <div key={cat} className="space-y-2">
              <div className="px-1 text-[11px] font-medium text-muted-foreground">
                {CONTROL_CATEGORY_LABELS[cat]}
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {items.map((meta) => (
                  <PaletteItem
                    key={meta.type}
                    meta={meta}
                    onAdd={onAddControl}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
