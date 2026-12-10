import { useState } from 'react';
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
  Search,
  Table2,
  ToggleLeft,
  Type,
  UserCheck,
  Users,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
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
      {...attributes}
      {...listeners}
      className={cn(
        'group flex cursor-grab items-center justify-between rounded-md border bg-card px-2.5 py-2 text-xs transition-colors hover:border-primary/40 hover:bg-accent/50 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        isDragging && 'opacity-50',
      )}
      onClick={() => { if (!isDragging) onAdd(meta.type); }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isDragging) {
          e.preventDefault();
          onAdd(meta.type);
        } else {
          listeners?.onKeyDown?.(e);
        }
      }}
    >
      <span className="flex items-center gap-2 font-medium text-foreground">
        <Icon className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary" />
        {meta.label}
      </span>
      <Plus className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
    </div>
  );
}

interface ControlPaletteProps {
  onAddControl: (type: OaControlType) => void;
}

const CATEGORIES: OaControlCategory[] = ['basic', 'business', 'layout'];

export function ControlPalette({ onAddControl }: ControlPaletteProps) {
  const [keyword, setKeyword] = useState('');
  const normalized = keyword.trim().toLowerCase();

  const filteredCategories = CATEGORIES.map((cat) => ({
    cat,
    items: CONTROL_CATALOG.filter(
      (c) =>
        c.category === cat &&
        !c.deprecated &&
        (!normalized ||
          c.label.toLowerCase().includes(normalized) ||
          c.type.toLowerCase().includes(normalized)),
    ),
  })).filter((group) => group.items.length > 0);

  return (
    <aside className="flex min-h-0 w-52 shrink-0 flex-col border-r bg-background xl:w-60">
      <div className="space-y-2 border-b px-4 py-3">
        <div>
          <div className="text-xs font-semibold tracking-wide text-foreground">
            控件库
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            点击或拖拽添加到表单画布
          </div>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute top-2 left-2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索控件..."
            aria-label="搜索控件"
            className="h-7 pl-7 text-xs"
          />
        </div>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-3">
        {filteredCategories.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            无匹配控件
          </p>
        ) : (
          filteredCategories.map(({ cat, items }) => (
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
          ))
        )}
      </div>
    </aside>
  );
}
