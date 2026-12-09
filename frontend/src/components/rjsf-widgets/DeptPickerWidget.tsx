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
  '信息部',
  '产品研发部',
  '财务部',
  '人事行政部',
  '法务部',
  '市场部',
  '运营部',
];

export function DeptPickerWidget(props: WidgetProps) {
  const { id, value, disabled, readonly, placeholder, onChange } = props;
  const deptsQuery = useQuery({
    queryKey: ['departments'],
    queryFn: api.listDepartments,
    staleTime: 60_000,
  });
  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
    staleTime: 60_000,
  });

  const departments = useMemo(() => {
    const dbDepts = (deptsQuery.data?.departments ?? []).map((d) => d.name);
    if (dbDepts.length > 0) {
      return dbDepts;
    }
    const set = new Set<string>(PRESET_DEPARTMENTS);
    for (const u of usersQuery.data?.users ?? []) {
      if (u.department) set.add(u.department);
    }
    return Array.from(set);
  }, [deptsQuery.data, usersQuery.data]);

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
