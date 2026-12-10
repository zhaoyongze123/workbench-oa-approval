import { useMemo, useState } from 'react';
import { Check, Search, User, Users, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

export interface PickerUserItem {
  id: string;
  displayName: string;
  email?: string;
}

export interface PickerGroupItem {
  id: string;
  name: string;
  memberCount?: number;
}

export interface MemberGroupPickerProps {
  users: PickerUserItem[];
  groups?: PickerGroupItem[];
  selectedUserIds: string[];
  selectedGroupIds?: string[];
  onChangeUsers: (ids: string[]) => void;
  onChangeGroups?: (ids: string[]) => void;
  mode?: 'users-only' | 'groups-only' | 'users-and-groups';
  searchPlaceholder?: string;
  emptyGroupsHint?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Searchable member & user-group selector with Selected Chips bar.
 * Replaces raw unsearchable checkbox lists across admin and approval flows.
 */
export function MemberGroupPicker({
  users,
  groups = [],
  selectedUserIds,
  selectedGroupIds = [],
  onChangeUsers,
  onChangeGroups,
  mode = 'users-and-groups',
  searchPlaceholder = '搜索成员姓名、邮箱或用户组…',
  emptyGroupsHint = '暂无可用用户组，可前往「用户管理 -> 用户组管理」创建。',
  disabled = false,
  className,
}: MemberGroupPickerProps) {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'users' | 'groups'>('users');

  const userMap = useMemo(
    () => new Map(users.map((u) => [u.id, u])),
    [users],
  );
  const groupMap = useMemo(
    () => new Map(groups.map((g) => [g.id, g])),
    [groups],
  );

  const q = search.trim().toLowerCase();

  const filteredUsers = useMemo(() => {
    if (!q) return users;
    return users.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        (u.email ?? '').toLowerCase().includes(q),
    );
  }, [users, q]);

  const filteredGroups = useMemo(() => {
    if (!q) return groups;
    return groups.filter((g) => g.name.toLowerCase().includes(q));
  }, [groups, q]);

  const toggleUser = (id: string) => {
    if (disabled) return;
    onChangeUsers(
      selectedUserIds.includes(id)
        ? selectedUserIds.filter((x) => x !== id)
        : [...selectedUserIds, id],
    );
  };

  const toggleGroup = (id: string) => {
    if (disabled || !onChangeGroups) return;
    onChangeGroups(
      selectedGroupIds.includes(id)
        ? selectedGroupIds.filter((x) => x !== id)
        : [...selectedGroupIds, id],
    );
  };

  const totalSelected = selectedUserIds.length + selectedGroupIds.length;

  const clearAll = () => {
    if (disabled) return;
    onChangeUsers([]);
    onChangeGroups?.([]);
  };

  const renderUserList = () => (
    <div className="max-h-56 space-y-1 overflow-y-auto overscroll-contain rounded-md border bg-background p-1.5">
      {filteredUsers.length === 0 ? (
        <div className="py-6 text-center text-xs text-muted-foreground">
          {q ? '未找到匹配的成员' : '暂无可选成员'}
        </div>
      ) : (
        filteredUsers.map((u) => {
          const checked = selectedUserIds.includes(u.id);
          return (
            <button
              key={u.id}
              type="button"
              disabled={disabled}
              aria-pressed={checked}
              onClick={() => toggleUser(u.id)}
              className={cn(
                'flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                checked
                  ? 'bg-accent text-accent-foreground'
                  : 'hover:bg-muted/60',
                disabled && 'cursor-not-allowed opacity-50',
              )}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium">
                  {u.displayName.slice(0, 1)}
                </span>
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground">
                    {u.displayName}
                  </div>
                  {u.email && (
                    <div className="truncate text-[11px] text-muted-foreground">
                      {u.email}
                    </div>
                  )}
                </div>
              </div>
              <span
                className={cn(
                  'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                  checked
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-input bg-background',
                )}
              >
                {checked && <Check className="oa-motion-check h-3 w-3" />}
              </span>
            </button>
          );
        })
      )}
    </div>
  );

  const renderGroupList = () => (
    <div className="max-h-56 space-y-1 overflow-y-auto overscroll-contain rounded-md border bg-background p-1.5">
      {groups.length === 0 ? (
        <div className="px-3 py-6 text-center text-xs text-muted-foreground">
          {emptyGroupsHint}
        </div>
      ) : filteredGroups.length === 0 ? (
        <div className="py-6 text-center text-xs text-muted-foreground">
          未找到匹配的用户组
        </div>
      ) : (
        filteredGroups.map((g) => {
          const checked = selectedGroupIds.includes(g.id);
          return (
            <button
              key={g.id}
              type="button"
              disabled={disabled}
              aria-pressed={checked}
              onClick={() => toggleGroup(g.id)}
              className={cn(
                'flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                checked
                  ? 'bg-accent text-accent-foreground'
                  : 'hover:bg-muted/60',
                disabled && 'cursor-not-allowed opacity-50',
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-medium text-foreground">
                  {g.name}
                </span>
                {typeof g.memberCount === 'number' && (
                  <span className="text-[11px] text-muted-foreground">
                    ({g.memberCount} 人)
                  </span>
                )}
              </div>
              <span
                className={cn(
                  'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                  checked
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-input bg-background',
                )}
              >
                {checked && <Check className="oa-motion-check h-3 w-3" />}
              </span>
            </button>
          );
        })
      )}
    </div>
  );

  return (
    <div className={cn('space-y-3', className)}>
      {totalSelected > 0 && (
        <div className="rounded-md border bg-muted/30 p-2.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>已选择 {totalSelected} 项</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-5 px-1.5 text-[11px]"
              disabled={disabled}
              onClick={clearAll}
            >
              清空
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {selectedGroupIds.map((gid) => {
              const g = groupMap.get(gid);
              return (
                <Badge
                  key={`g-${gid}`}
                  variant="secondary"
                  className="gap-1 pr-1 font-normal"
                >
                  <Users className="h-3 w-3 text-muted-foreground" />
                  <span>{g?.name ?? '用户组'}</span>
                  <button
                    type="button"
                    aria-label={`移除 ${g?.name ?? gid}`}
                    disabled={disabled}
                    onClick={() => toggleGroup(gid)}
                    className="rounded-sm p-0.5 hover:bg-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X data-oa-icon-motion="close" className="h-3 w-3" />
                  </button>
                </Badge>
              );
            })}
            {selectedUserIds.map((uid) => {
              const u = userMap.get(uid);
              return (
                <Badge
                  key={`u-${uid}`}
                  variant="outline"
                  className="gap-1 bg-background pr-1 font-normal"
                >
                  <User className="h-3 w-3 text-muted-foreground" />
                  <span>{u?.displayName ?? '成员'}</span>
                  <button
                    type="button"
                    aria-label={`移除 ${u?.displayName ?? uid}`}
                    disabled={disabled}
                    onClick={() => toggleUser(uid)}
                    className="rounded-sm p-0.5 hover:bg-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X data-oa-icon-motion="close" className="h-3 w-3" />
                  </button>
                </Badge>
              );
            })}
          </div>
        </div>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          disabled={disabled}
          className="h-8 pl-8 text-xs"
        />
      </div>

      {mode === 'users-and-groups' ? (
        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as 'users' | 'groups')}
          className="space-y-2"
        >
          <TabsList className="h-8">
            <TabsTrigger value="users" className="h-6 px-2.5 text-xs">
              成员 ({users.length})
            </TabsTrigger>
            <TabsTrigger value="groups" className="h-6 px-2.5 text-xs">
              用户组 ({groups.length})
            </TabsTrigger>
          </TabsList>
          <TabsContent value="users" className="mt-0">
            {renderUserList()}
          </TabsContent>
          <TabsContent value="groups" className="mt-0">
            {renderGroupList()}
          </TabsContent>
        </Tabs>
      ) : mode === 'groups-only' ? (
        renderGroupList()
      ) : (
        renderUserList()
      )}
    </div>
  );
}
