import { useMemo } from 'react';
import type { WidgetProps } from '@rjsf/utils';
import { useQuery } from '@tanstack/react-query';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { api } from '@/lib/api';

const PRESET_DEPARTMENTS = [
  '研发部',
  '产品部',
  '财务部',
  '人事行政部',
  '法务部',
  '市场部',
  '运营部',
];

export function DeptPickerWidget(props: WidgetProps) {
  const { id, value, disabled, readonly, placeholder, onChange } = props;
  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
    staleTime: 60_000,
  });

  const departments = useMemo(() => {
    const set = new Set<string>(PRESET_DEPARTMENTS);
    for (const u of usersQuery.data?.users ?? []) {
      if (u.department) set.add(u.department);
    }
    return Array.from(set);
  }, [usersQuery.data]);

  const currentValue = typeof value === 'string' && value ? value : undefined;

  return (
    <Select
      value={currentValue}
      disabled={Boolean(disabled || readonly)}
      onValueChange={(next) => onChange(next)}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={placeholder || '请选择部门'} />
      </SelectTrigger>
      <SelectContent>
        {departments.map((dept) => (
          <SelectItem key={dept} value={dept}>
            {dept}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
