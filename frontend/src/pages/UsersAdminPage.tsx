import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldOff,
  Trash2,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  api,
  type AdminUserItem,
  type UserGroupItem,
} from '@/lib/api';

const PAGE_SIZE = 10;

export function UsersAdminPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'users' | 'groups'>('users');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'admin' | 'member'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled'>('all');
  const [page, setPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [detailUserId, setDetailUserId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  // Disable user modal/sheet state (handles pending tasks)
  const [disableTarget, setDisableTarget] = useState<AdminUserItem | null>(null);
  const [pendingPolicy, setPendingPolicy] = useState<'reassign' | 'cancel'>('reassign');
  const [reassignToUserId, setReassignToUserId] = useState('');

  // Group editor state
  const [groupSheetOpen, setGroupSheetOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<UserGroupItem | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupMembers, setGroupMembers] = useState<string[]>([]);

  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
  const usersQuery = useQuery({
    queryKey: ['admin-users', search, roleFilter, statusFilter, page],
    queryFn: () =>
      api.listAdminUsers({
        search,
        role: roleFilter,
        status: statusFilter,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      }),
  });
  const allActiveUsersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
  });
  const groupsQuery = useQuery({
    queryKey: ['user-groups'],
    queryFn: api.listUserGroups,
  });
  const detailQuery = useQuery({
    queryKey: ['admin-user-detail', detailUserId],
    queryFn: () => api.getAdminUserDetail(detailUserId!),
    enabled: Boolean(detailUserId),
  });

  const invalidateUsers = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-users'] }),
      queryClient.invalidateQueries({ queryKey: ['users'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-user-detail'] }),
      queryClient.invalidateQueries({ queryKey: ['user-groups'] }),
    ]);
  };

  const syncMutation = useMutation({
    mutationFn: api.syncUsers,
    onSuccess: async (res) => {
      setActionError(null);
      setSyncNotice(`已同步 ${res.totalUsers} 名用户`);
      await invalidateUsers();
    },
    onError: (err) => setActionError(err.message),
  });

  const roleMutation = useMutation({
    mutationFn: ({ id, role }: { id: string; role: 'admin' | 'member' }) =>
      api.updateUserRole(id, role),
    onSuccess: async () => {
      setActionError(null);
      await invalidateUsers();
    },
    onError: (err) => setActionError(err.message),
  });

  const statusMutation = useMutation({
    mutationFn: (payload: {
      id: string;
      isActive: boolean;
      pendingTaskPolicy?: 'reassign' | 'cancel';
      reassignToUserId?: string;
    }) =>
      api.updateUserStatus(payload.id, {
        isActive: payload.isActive,
        pendingTaskPolicy: payload.pendingTaskPolicy,
        reassignToUserId: payload.reassignToUserId,
      }),
    onSuccess: async () => {
      setActionError(null);
      setDisableTarget(null);
      setReassignToUserId('');
      await invalidateUsers();
    },
    onError: (err) => setActionError(err.message),
  });

  const bulkMutation = useMutation({
    mutationFn: (action: 'enable' | 'disable' | 'grant_admin' | 'revoke_admin') =>
      api.bulkUsers({
        userIds: selectedIds,
        action,
        pendingTaskPolicy: action === 'disable' ? 'cancel' : undefined,
      }),
    onSuccess: async () => {
      setActionError(null);
      setSelectedIds([]);
      await invalidateUsers();
    },
    onError: (err) => setActionError(err.message),
  });

  const saveGroupMutation = useMutation({
    mutationFn: () => {
      if (editingGroup) {
        return api.updateUserGroup(editingGroup.id, {
          name: groupName,
          description: groupDesc,
          memberIds: groupMembers,
        });
      }
      return api.createUserGroup({
        name: groupName,
        description: groupDesc,
        memberIds: groupMembers,
      });
    },
    onSuccess: async () => {
      setActionError(null);
      setGroupSheetOpen(false);
      setEditingGroup(null);
      await invalidateUsers();
    },
    onError: (err) => setActionError(err.message),
  });

  const deleteGroupMutation = useMutation({
    mutationFn: api.deleteUserGroup,
    onSuccess: async () => {
      setActionError(null);
      await invalidateUsers();
    },
    onError: (err) => setActionError(err.message),
  });

  const items = useMemo(() => usersQuery.data?.items ?? [], [usersQuery.data]);
  const summary = usersQuery.data?.summary ?? {
    total: 0,
    admins: 0,
    members: 0,
    disabled: 0,
  };
  const totalPages = Math.max(
    1,
    Math.ceil((usersQuery.data?.total ?? 0) / PAGE_SIZE),
  );
  const currentUserId = meQuery.data?.user.localUserId;

  const openGroupEditor = (group?: UserGroupItem) => {
    if (group) {
      setEditingGroup(group);
      setGroupName(group.name);
      setGroupDesc(group.description);
      setGroupMembers(group.members.map((m) => m.userId));
    } else {
      setEditingGroup(null);
      setGroupName('');
      setGroupDesc('');
      setGroupMembers([]);
    }
    setGroupSheetOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">用户管理</h1>
        <div className="flex items-center gap-2">
          {syncNotice && (
            <span className="text-xs text-muted-foreground">{syncNotice}</span>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={syncMutation.isPending}
            onClick={() => syncMutation.mutate()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            同步用户
          </Button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {actionError}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">全部用户</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {summary.total}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">管理员</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {summary.admins}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">普通用户</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {summary.members}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">已停用</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {summary.disabled}
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as 'users' | 'groups')}
      >
        <TabsList>
          <TabsTrigger value="users">用户列表</TabsTrigger>
          <TabsTrigger value="groups">用户组管理</TabsTrigger>
        </TabsList>

        <TabsContent value="users" className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                  placeholder="搜索姓名、邮箱或用户 ID..."
                  className="h-9 pl-8 text-sm"
                />
              </div>
              <Select
                value={roleFilter}
                onValueChange={(v) => {
                  setRoleFilter(v as 'all' | 'admin' | 'member');
                  setPage(0);
                }}
              >
                <SelectTrigger className="h-9 w-32 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部身份</SelectItem>
                  <SelectItem value="admin">管理员</SelectItem>
                  <SelectItem value="member">普通用户</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v as 'all' | 'active' | 'disabled');
                  setPage(0);
                }}
              >
                <SelectTrigger className="h-9 w-32 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部状态</SelectItem>
                  <SelectItem value="active">正常</SelectItem>
                  <SelectItem value="disabled">已停用</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {selectedIds.length > 0 && (
              <div className="flex items-center gap-1.5 rounded-md border bg-muted/30 px-2.5 py-1 text-xs">
                <span>已选 {selectedIds.length} 人</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => bulkMutation.mutate('grant_admin')}
                >
                  设为管理员
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => bulkMutation.mutate('revoke_admin')}
                >
                  撤销管理员
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => bulkMutation.mutate('enable')}
                >
                  启用
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-destructive"
                  onClick={() => bulkMutation.mutate('disable')}
                >
                  停用
                </Button>
              </div>
            )}
          </div>

          <div className="rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      checked={
                        items.length > 0 && selectedIds.length === items.length
                      }
                      onCheckedChange={(checked) =>
                        setSelectedIds(
                          checked ? items.map((u) => u.id) : [],
                        )
                      }
                    />
                  </TableHead>
                  <TableHead>用户</TableHead>
                  <TableHead>身份</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>待办</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="py-10 text-center text-sm text-muted-foreground"
                    >
                      暂无匹配用户
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((u) => {
                    const isSelf = u.id === currentUserId;
                    return (
                      <TableRow
                        key={u.id}
                        className="cursor-pointer"
                        onClick={() => setDetailUserId(u.id)}
                      >
                        <TableCell onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={selectedIds.includes(u.id)}
                            onCheckedChange={(checked) =>
                              setSelectedIds((prev) =>
                                checked
                                  ? [...prev, u.id]
                                  : prev.filter((x) => x !== u.id),
                              )
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                              {u.displayName.slice(0, 1)}
                            </div>
                            <div>
                              <div className="font-medium text-foreground">
                                {u.displayName}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {u.email || u.workbenchUserId}
                              </div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              u.role === 'admin' ? 'default' : 'secondary'
                            }
                          >
                            {u.role === 'admin' ? '管理员' : '普通用户'}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={u.isActive ? 'outline' : 'destructive'}>
                            {u.isActive ? '正常' : '停用'}
                          </Badge>
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {u.pendingTaskCount}
                        </TableCell>
                        <TableCell
                          className="text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1 px-2 text-xs"
                              disabled={isSelf || roleMutation.isPending}
                              onClick={() =>
                                roleMutation.mutate({
                                  id: u.id,
                                  role: u.role === 'admin' ? 'member' : 'admin',
                                })
                              }
                            >
                              {u.role === 'admin' ? (
                                <>
                                  <ShieldOff className="h-3.5 w-3.5" />
                                  撤销管理
                                </>
                              ) : (
                                <>
                                  <Shield className="h-3.5 w-3.5" />
                                  设为管理
                                </>
                              )}
                            </Button>

                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1 px-2 text-xs"
                              disabled={isSelf || statusMutation.isPending}
                              onClick={() => {
                                if (!u.isActive) {
                                  statusMutation.mutate({
                                    id: u.id,
                                    isActive: true,
                                  });
                                } else if (u.pendingTaskCount > 0) {
                                  setDisableTarget(u);
                                } else {
                                  statusMutation.mutate({
                                    id: u.id,
                                    isActive: false,
                                  });
                                }
                              }}
                            >
                              {u.isActive ? (
                                <>
                                  <UserX className="h-3.5 w-3.5" />
                                  停用
                                </>
                              ) : (
                                <>
                                  <UserCheck className="h-3.5 w-3.5" />
                                  启用
                                </>
                              )}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              第 {page + 1} / {totalPages} 页 · 共 {usersQuery.data?.total ?? 0} 条
            </span>
            <div className="flex gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                上一页
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                下一页
              </Button>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="groups" className="mt-4 space-y-4">
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              className="gap-1.5"
              onClick={() => openGroupEditor()}
            >
              <Plus className="h-3.5 w-3.5" />
              新建用户组
            </Button>
          </div>

          <div className="rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>用户组名称</TableHead>
                  <TableHead>说明</TableHead>
                  <TableHead>成员数</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(groupsQuery.data?.groups ?? []).map((g) => (
                  <TableRow key={g.id}>
                    <TableCell className="font-medium">
                      <span className="flex items-center gap-1.5">
                        <Users className="h-3.5 w-3.5 text-muted-foreground" />
                        {g.name}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {g.description || '—'}
                    </TableCell>
                    <TableCell>{g.members.length} 人</TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => openGroupEditor(g)}
                        >
                          编辑成员
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                          onClick={() => deleteGroupMutation.mutate(g.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {(groupsQuery.data?.groups ?? []).length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={4}
                      className="py-8 text-center text-xs text-muted-foreground"
                    >
                      暂无用户组，点击右上角「新建用户组」
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>
      </Tabs>

      {/* User Detail Sheet */}
      <Sheet
        open={Boolean(detailUserId)}
        onOpenChange={(open) => !open && setDetailUserId(null)}
      >
        <SheetContent className="w-[460px] overflow-y-auto sm:max-w-[460px]">
          <SheetHeader>
            <SheetTitle>
              {detailQuery.data?.user.displayName ?? '用户详情'}
            </SheetTitle>
          </SheetHeader>
          {detailQuery.data && (
            <div className="mt-4 space-y-5 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-md border p-2.5">
                  <div className="text-muted-foreground">发起审批</div>
                  <div className="mt-1 text-lg font-semibold">
                    {detailQuery.data.stats.initiatedCount}
                  </div>
                </div>
                <div className="rounded-md border p-2.5">
                  <div className="text-muted-foreground">当前待办</div>
                  <div className="mt-1 text-lg font-semibold">
                    {detailQuery.data.stats.pendingTaskCount}
                  </div>
                </div>
                <div className="rounded-md border p-2.5">
                  <div className="text-muted-foreground">已处理</div>
                  <div className="mt-1 text-lg font-semibold">
                    {detailQuery.data.stats.handledCount}
                  </div>
                </div>
              </div>

              <Separator />
              <div className="space-y-2">
                <div className="font-semibold">最近审批任务</div>
                {detailQuery.data.recentTasks.length === 0 ? (
                  <p className="text-muted-foreground">暂无任务记录</p>
                ) : (
                  <div className="space-y-1.5">
                    {detailQuery.data.recentTasks.map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between rounded border px-2.5 py-1.5"
                      >
                        <span>
                          {t.stageId} ({t.taskType})
                        </span>
                        <Badge variant="outline">{t.status}</Badge>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <Separator />
              <div className="space-y-2">
                <div className="font-semibold">权限与状态审计日志</div>
                {detailQuery.data.auditLogs.length === 0 ? (
                  <p className="text-muted-foreground">暂无变更记录</p>
                ) : (
                  <div className="space-y-1.5">
                    {detailQuery.data.auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="rounded border bg-muted/20 px-2.5 py-1.5"
                      >
                        <div className="flex items-center justify-between font-medium">
                          <span>{log.action}</span>
                          <span className="text-[11px] text-muted-foreground">
                            {new Date(log.createdAt).toLocaleString('zh-CN')}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Disable User Pending Task Handling Sheet */}
      <Sheet
        open={Boolean(disableTarget)}
        onOpenChange={(open) => !open && setDisableTarget(null)}
      >
        <SheetContent>
          <SheetHeader>
            <SheetTitle>停用用户并处置待办任务</SheetTitle>
          </SheetHeader>
          {disableTarget && (
            <div className="mt-4 space-y-4 text-sm">
              <p className="text-xs text-muted-foreground">
                用户「{disableTarget.displayName}」当前仍有{' '}
                {disableTarget.pendingTaskCount} 条待办审批任务，请选择处置方式：
              </p>
              <Select
                value={pendingPolicy}
                onValueChange={(v) =>
                  setPendingPolicy(v as 'reassign' | 'cancel')
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="reassign">转交指定成员继续处理</SelectItem>
                  <SelectItem value="cancel">取消该用户全部待办任务</SelectItem>
                </SelectContent>
              </Select>

              {pendingPolicy === 'reassign' && (
                <Select
                  value={reassignToUserId}
                  onValueChange={setReassignToUserId}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="选择待办承接人..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(allActiveUsersQuery.data?.users ?? [])
                      .filter((u) => u.id !== disableTarget.id)
                      .map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          {u.displayName}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              )}

              <Button
                className="w-full"
                variant="destructive"
                disabled={
                  statusMutation.isPending ||
                  (pendingPolicy === 'reassign' && !reassignToUserId)
                }
                onClick={() =>
                  statusMutation.mutate({
                    id: disableTarget.id,
                    isActive: false,
                    pendingTaskPolicy: pendingPolicy,
                    reassignToUserId:
                      pendingPolicy === 'reassign'
                        ? reassignToUserId
                        : undefined,
                  })
                }
              >
                确认停用并处置待办
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Group Editor Sheet */}
      <Sheet open={groupSheetOpen} onOpenChange={setGroupSheetOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editingGroup ? '编辑用户组' : '新建用户组'}</SheetTitle>
          </SheetHeader>
          <div className="mt-4 space-y-4 text-sm">
            <div className="space-y-1.5">
              <label className="text-xs font-medium">用户组名称</label>
              <Input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="例如：财务复核组"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">说明</label>
              <Input
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                placeholder="可选用途说明"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">选择组成员</label>
              <div className="max-h-60 space-y-1 overflow-y-auto rounded-md border p-2">
                {(allActiveUsersQuery.data?.users ?? []).map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center gap-2 rounded px-1 py-1 hover:bg-muted/40"
                  >
                    <Checkbox
                      id={`grp-member-${u.id}`}
                      checked={groupMembers.includes(u.id)}
                      onCheckedChange={(checked) =>
                        setGroupMembers((prev) =>
                          checked
                            ? [...prev, u.id]
                            : prev.filter((x) => x !== u.id),
                        )
                      }
                    />
                    <label
                      htmlFor={`grp-member-${u.id}`}
                      className="flex-1 cursor-pointer text-xs"
                    >
                      {u.displayName}
                    </label>
                  </div>
                ))}
              </div>
            </div>
            <Button
              className="w-full"
              disabled={!groupName.trim() || saveGroupMutation.isPending}
              onClick={() => saveGroupMutation.mutate()}
            >
              保存用户组
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

export default UsersAdminPage;
