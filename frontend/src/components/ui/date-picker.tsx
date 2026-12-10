import { useRef, useState } from 'react';
import { format, isValid, parse } from 'date-fns';
import { CalendarIcon, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { cn } from '@/lib/utils';

interface DatePickerProps {
  id?: string;
  value?: string;
  onChange: (nextValue: string | undefined) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

function parseIsoDate(value?: string): Date | undefined {
  if (!value) return undefined;
  const parsed = parse(value, 'yyyy-MM-dd', new Date());
  return isValid(parsed) ? parsed : undefined;
}

export function DatePicker({
  id,
  value,
  onChange,
  placeholder = '请选择日期',
  disabled = false,
  className,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = parseIsoDate(value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative w-full">
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            id={id}
            type="button"
            variant="outline"
            disabled={disabled}
            className={cn(
              'h-9 w-full justify-between px-3 text-left font-normal',
              !selected && 'text-muted-foreground',
              selected && !disabled && 'pr-10',
              className,
            )}
          >
            <span className="flex items-center gap-2 truncate">
              <CalendarIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span>{selected ? format(selected, 'yyyy-MM-dd') : placeholder}</span>
            </span>
          </Button>
        </PopoverTrigger>
        {selected && !disabled && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="清除日期"
            className="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-muted-foreground"
            onClick={() => { onChange(undefined); setOpen(false); triggerRef.current?.focus(); }}
          >
            <X data-oa-icon-motion="close" className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          onSelect={(day) => {
            onChange(day ? format(day, 'yyyy-MM-dd') : undefined);
            setOpen(false);
          }}
        />
        <div className="flex items-center justify-between border-t px-3 py-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => {
              onChange(format(new Date(), 'yyyy-MM-dd'));
              setOpen(false);
            }}
          >
            今天
          </Button>
          {selected && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-muted-foreground"
              onClick={() => {
                onChange(undefined);
                setOpen(false);
              }}
            >
              清除
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
