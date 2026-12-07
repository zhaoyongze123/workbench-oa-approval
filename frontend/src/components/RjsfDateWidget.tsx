import type { WidgetProps } from '@rjsf/utils';
import { DatePicker } from '@/components/ui/date-picker';

export function RjsfDateWidget(props: WidgetProps) {
  const { id, value, disabled, readonly, placeholder, onChange } = props;
  const stringValue = typeof value === 'string' ? value : undefined;

  return (
    <DatePicker
      id={id}
      value={stringValue}
      disabled={Boolean(disabled || readonly)}
      placeholder={placeholder || '请选择日期'}
      onChange={(next) => onChange(next ?? undefined)}
    />
  );
}
