import type { WidgetProps } from '@rjsf/utils';
import { Badge } from '@/components/ui/badge';
import { DatePicker } from '@/components/ui/date-picker';

function parseRangeValue(value: unknown): { start?: string; end?: string } {
  if (typeof value === 'string' && value.includes('~')) {
    const [s, e] = value.split('~').map((part) => part.trim());
    return { start: s || undefined, end: e || undefined };
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    return {
      start: typeof obj.start === 'string' ? obj.start : undefined,
      end: typeof obj.end === 'string' ? obj.end : undefined,
    };
  }
  return {};
}

function diffDays(start?: string, end?: string): number | null {
  if (!start || !end) return null;
  const s = new Date(start);
  const e = new Date(end);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null;
  const days = Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  return days >= 0 ? days : null;
}

export function DateRangeWidget(props: WidgetProps) {
  const { id, value, disabled, readonly, schema, onChange } = props;
  const isObjectSchema = schema.type === 'object';
  const { start, end } = parseRangeValue(value);
  const days = diffDays(start, end);
  const isDisabled = Boolean(disabled || readonly);

  const emit = (nextStart?: string, nextEnd?: string) => {
    if (!nextStart && !nextEnd) {
      onChange(undefined);
      return;
    }
    if (isObjectSchema) {
      onChange({ start: nextStart ?? '', end: nextEnd ?? '' });
    } else {
      onChange(`${nextStart ?? ''} ~ ${nextEnd ?? ''}`);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <DatePicker
          id={`${id}-start`}
          value={start}
          disabled={isDisabled}
          placeholder="开始日期"
          onChange={(next) => emit(next, end)}
        />
        <DatePicker
          id={`${id}-end`}
          value={end}
          disabled={isDisabled}
          placeholder="结束日期"
          onChange={(next) => emit(start, next)}
        />
      </div>
      {days !== null && (
        <div className="flex items-center gap-1.5">
          <Badge variant="secondary" className="text-[11px] font-normal">
            共 {days} 天
          </Badge>
        </div>
      )}
    </div>
  );
}
