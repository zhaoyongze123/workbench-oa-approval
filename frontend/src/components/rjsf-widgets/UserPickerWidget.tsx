import { useMemo, useState } from 'react';
import type { WidgetProps } from '@rjsf/utils';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronsUpDown, User, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

export function UserPickerWidget(props: WidgetProps) {
  const { id, value, disabled, readonly, schema, options, onChange } = props;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
    staleTime: 60_000,
  });

  const users = useMemo(() => usersQuery.data?.users ?? [], [usersQuery.data]);
  const isMultiple = schema.type === 'array' || Boolean(options?.multiple);
  const selectedIds: string[] = useMemo(() => {
    if (isMultiple) {
      return Array.isArray(value)
        ? value.filter((v): v is string => typeof v === 'string')
        : [];
    }
    return typeof value === 'string' && value ? [value] : [];
  }, [isMultiple, value]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.department.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q),
    );
  }, [users, search]);

  const userNameMap = useMemo(
    () => new Map(users.map((u) => [u.id, u.displayName])),
    [users],
  );

  const toggleUser = (userId: string) => {
    if (isMultiple) {
      const next = selectedIds.includes(userId)
        ? selectedIds.filter((item) => item !== userId)
        : [...selectedIds, userId];
      onChange(next.length > 0 ? next : undefined);
    } else {
      onChange(selectedIds[0] === userId ? undefined : userId);
      setOpen(false);
    }
  };

  const isDisabled = Boolean(disabled || readonly);

  return (
    <div className="space-y-1.5">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            disabled={isDisabled}
            className="w-full justify-between font-normal"
          >
            <span className="flex items-center gap-1.5 truncate text-sm">
              <User className="h-3.5 w-3.5 text-muted-foreground" />
              {selectedIds.length === 0 ? (
                <span className="text-muted-foreground">
                  {isMultiple ? '选择人员（可多选）' : '选择人员'}
                </span>
              ) : (
                <span>
                  {selectedIds
                    .map((uid) => userNameMap.get(uid) ?? uid)
                    .join('、')}
                </span>
              )}
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-2" align="start">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索姓名或部门..."
            className="mb-2 h-8 text-xs"
          />
          <div className="max-h-48 space-y-0.5 overflow-y-auto">
            {filteredUsers.map((u) => {
              const checked = selectedIds.includes(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => toggleUser(u.id)}
                  className={cn(
                    'flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent',
                    checked && 'bg-accent/70 font-medium',
                  )}
                >
                  <div>
                    <div>{u.displayName}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {u.department} · {u.role}
                    </div>
                  </div>
                  {checked && <Check className="h-3.5 w-3.5 text-primary" />}
                </button>
              );
            })}
            {filteredUsers.length === 0 && (
              <p className="py-3 text-center text-xs text-muted-foreground">
                未找到匹配成员
              </p>
            )}
          </div>
        </PopoverContent>
      </Popover>

      {selectedIds.length > 0 && !isDisabled && (
        <div className="flex flex-wrap gap-1">
          {selectedIds.map((uid) => (
            <Badge
              key={uid}
              variant="secondary"
              className="gap-1 text-xs font-normal"
            >
              {userNameMap.get(uid) ?? uid}
              <button
                type="button"
                aria-label={`移除 ${uid}`}
                onClick={() => toggleUser(uid)}
                className="rounded-full hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
