import { useDirtyNavigation } from '@/lib/view-state';
import { useSessionViewState } from '@/lib/view-state';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  Search,
  Shield,
  ShieldOff,
  Trash2,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { DataTablePagination } from '@/components/composite/DataTablePagination';
import { EmptyState } from '@/components/composite/EmptyState';
import { FormDialog } from '@/components/composite/FormDialog';
import { FormDrawer } from '@/components/composite/FormDrawer';
import { MemberGroupPicker } from '@/components/composite/MemberGroupPicker';
import { PresenceSlide } from '@/components/motion/MotionPrimitives';
import { DepartmentManagerTab } from '@/components/users/DepartmentManagerTab';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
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
import {
  formatAuditAction,
  formatAuditDetail,
  formatTaskStatus,
  formatTaskType,
} from '@/lib/audit-formatter';
import { formatStageTitle } from '@/lib/stage-formatter';

export function UsersAdminPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useSessionViewState<'users' | 'groups' | 'departments'>('usersadmin:tab', 'users');
  const [search, setSearch] = useSessionViewState('usersadmin:search', '');
  const [roleFilter, setRoleFilter] = useSessionViewState<'all' | 'admin' | 'member'>('usersadmin:roleFilter', 'all');
  const [statusFilter, setStatusFilter] = useSessionViewState<'all' | 'active' | 'disabled'>('usersadmin:statusFilter', 'all');
  const [page, setPage] = useSessionViewState('usersadmin:page', 1);
  const [pageSize, setPageSize] = useSessionViewState('usersadmin:pageSize', 10);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [detailUserId, setDetailUserId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Disable user modal/sheet state (handles pending tasks)
  const [disableTarget, setDisableTarget] = useState<AdminUserItem | null>(null);
  const [pendingPolicy, setPendingPolicy] = useState<'reassign' | 'cancel'>('reassign');
  const [reassignToUserId, setReassignToUserId] = useState('');

  // Group editor state
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<UserGroupItem | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupMembers, setGroupMembers] = useState<string[]>([]);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<UserGroupItem | null>(null);
  const [confirmBulkDisable, setConfirmBulkDisable] = useState(false);

  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
  const usersQuery = useQuery({
    queryKey: ['admin-users', search, roleFilter, statusFilter, page, pageSize],
    queryFn: () =>
      api.listAdminUsers({
        search,
        role: roleFilter,
        status: statusFilter,
        limit: pageSize,
        offset: (page - 1) * pageSize,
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
  const deptsQuery = useQuery({
    queryKey: ['admin-departments'],
    queryFn: api.listAdminDepartments,
  });
  const detailQuery = useQuery({
    queryKey: ['admin-user-detail', detailUserId],
    queryFn: () => api.getAdminUserDetail(detailUserId!),
    enabled: Boolean(detailUserId),
  });

  const [orgOverride, setOrgOverride] = useState<{
    userId: string;
    departmentId: string;
    managerId: string;
  } | null>(null);
  const currentOrgDeptId =
    orgOverride?.userId === detailUserId
      ? orgOverride.departmentId
      : (detailQuery.data?.user.departmentId ?? '__none__');
  const currentOrgManagerId =
    orgOverride?.userId === detailUserId
      ? orgOverride.managerId
      : (detailQuery.data?.user.managerId ?? '__none__');
  const savedOrgDeptId = detailQuery.data?.user.departmentId ?? '__none__';
  const savedOrgManagerId = detailQuery.data?.user.managerId ?? '__none__';
  const hasOrgChanges =
    currentOrgDeptId !== savedOrgDeptId ||
    currentOrgManagerId !== savedOrgManagerId;

  const invalidateUsers = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-users'] }),
      queryClient.invalidateQueries({ queryKey: ['users'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-user-detail'] }),
      queryClient.invalidateQueries({ queryKey: ['user-groups'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-departments'] }),
    ]);
  };

  useDirtyNavigation(groupDialogOpen || Boolean(orgOverride && orgOverride.userId === detailUserId) || Boolean(disableTarget));
  const roleMutation = useMutation({
    mutationFn: ({ id, role }: { id: string; role: 'admin' | 'member' }) =>
      api.updateUserRole(id, role),
    onSuccess: async (_, vars) => {
      setActionError(null);
      toast.success(vars.role === 'admin' ? '已设为管理员' : '已撤销管理员权限');
      await invalidateUsers();
    },
    onError: (err) => {
      setActionError(err.message);
      toast.error(err.message);
    },
  });

  const updateOrgMutation = useMutation({
    mutationFn: ({
      id,
      departmentId,
      managerId,
    }: {
      id: string;
      departmentId: string;
      managerId: string;
    }) =>
      api.updateUserOrg(id, {
        departmentId: departmentId === '__none__' ? null : departmentId,
        managerId: managerId === '__none__' ? null : managerId,
      }),
    onSuccess: async () => {
      setActionError(null);
      setOrgOverride(null);
      toast.success('组织与汇报关系已更新');
      await invalidateUsers();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '更新失败');
    },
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
    onSuccess: async (_, vars) => {
      setActionError(null);
      setDisableTarget(null);
      setReassignToUserId('');
      toast.success(vars.isActive ? '已启用用户' : '已停用用户');
      await invalidateUsers();
    },
    onError: (err) => {
      setActionError(err.message);
      toast.error(err.message);
    },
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
      setConfirmBulkDisable(false);
      toast.success('批量操作已完成');
      await invalidateUsers();
    },
    onError: (err) => {
      setConfirmBulkDisable(false);
      setActionError(err.message);
      toast.error(err.message);
    },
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
      setGroupDialogOpen(false);
      setEditingGroup(null);
      toast.success(editingGroup ? '用户组已更新' : '用户组已创建');
      await invalidateUsers();
    },
    onError: (err) => {
      setActionError(err.message);
      toast.error(err.message);
    },
  });

  const deleteGroupMutation = useMutation({
    mutationFn: api.deleteUserGroup,
    onSuccess: async () => {
      setActionError(null);
      setDeleteGroupTarget(null);
      toast.success('用户组已删除');
      await invalidateUsers();
    },
    onError: (err) => {
      setDeleteGroupTarget(null);
      setActionError(err.message);
      toast.error(err.message);
    },
  });

  const items = useMemo(() => usersQuery.data?.items ?? [], [usersQuery.data]);
  const summary = usersQuery.data?.summary ?? {
    total: 0,
    admins: 0,
    members: 0,
    disabled: 0,
  };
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
    setGroupDialogOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">用户管理</h1>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled
            title="Workbench 目前不提供目录主动拉取接口，用户信息通过平台同步推送更新"
          >
            用户目录由 Workbench 推送
          </Button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {actionError}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-sm motion-reduce:hover:translate-y-0">
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">全部用户</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {summary.total}
            </div>
          </CardContent>
        </Card>
        <Card className="hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-sm motion-reduce:hover:translate-y-0">
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">管理员</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {summary.admins}
            </div>
          </CardContent>
        </Card>
        <Card className="hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-sm motion-reduce:hover:translate-y-0">
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">普通用户</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {summary.members}
            </div>
          </CardContent>
        </Card>
        <Card className="hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-sm motion-reduce:hover:translate-y-0">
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
        onValueChange={(v) => setTab(v as 'users' | 'groups' | 'departments')}
      >
        <TabsList>
          <TabsTrigger value="users">用户列表</TabsTrigger>
          <TabsTrigger value="groups">用户组管理</TabsTrigger>
          <TabsTrigger value="departments">部门管理</TabsTrigger>
        </TabsList>

        <TabsContent value="users" className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="group/search relative w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground transition-[color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] group-focus-within/search:scale-105 group-focus-within/search:text-foreground" />
                <Input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="搜索姓名、邮箱或用户 ID..."
                  className="h-9 pl-8 text-sm"
                />
              </div>
              <Select
                value={roleFilter}
                onValueChange={(v) => {
                  setRoleFilter(v as 'all' | 'admin' | 'member');
                  setPage(1);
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
                  setPage(1);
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

            <PresenceSlide show={selectedIds.length > 0}>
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
                  onClick={() => setConfirmBulkDisable(true)}
                >
                  停用
                </Button>
              </div>
            </PresenceSlide>
          </div>

          <Table>
            <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="全选当前页用户"
                      disabled={items.length === 0}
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
                  <TableHead>部门</TableHead>
                  <TableHead>直属主管</TableHead>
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
                      colSpan={8}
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
                            aria-label={`选择 ${u.displayName}`}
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
                              <button type="button" className="cursor-pointer rounded-sm text-left font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={(event) => { event.stopPropagation(); setDetailUserId(u.id); }}>
                                {u.displayName}
                              </button>
                              <div className="text-xs text-muted-foreground">
                                {u.email || u.workbenchUserId}
                              </div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {u.department || '未分配'}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {u.managerName || '未设置'}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              u.role === 'admin' ? 'info' : 'secondary'
                            }
                          >
                            {u.role === 'admin' ? '管理员' : '普通用户'}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={u.isActive ? 'success' : 'destructive'}>
                              {u.isActive ? '正常' : '停用'}
                            </Badge>
                            {!u.platformActive && (
                              <Badge variant="secondary">Workbench 已停用</Badge>
                            )}
                          </div>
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

          <DataTablePagination
            page={page}
            pageSize={pageSize}
            total={usersQuery.data?.total ?? 0}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </TabsContent>

        <TabsContent value="groups" className="mt-4 space-y-4">
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              className="gap-1.5"
              onClick={() => openGroupEditor()}
            >
              <Plus data-oa-icon-motion="add" className="h-3.5 w-3.5" />
              新建用户组
            </Button>
          </div>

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
                    <TableCell className="tabular-nums">
                      {g.members.length} 人
                    </TableCell>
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
                          aria-label={`删除用户组 ${g.name}`}
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                          onClick={() => setDeleteGroupTarget(g)}
                        >
                          <Trash2 data-oa-icon-motion="remove" className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {(groupsQuery.data?.groups ?? []).length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="p-0">
                      <EmptyState
                        icon={<Users className="h-5 w-5" />}
                        title="暂无用户组"
                        description="创建用户组后，可用于配置模板可见范围或审批节点的批量人员选择。"
                      />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
          </Table>
        </TabsContent>
        <TabsContent value="departments" className="mt-4">
          <DepartmentManagerTab users={allActiveUsersQuery.data?.users ?? []} />
        </TabsContent>
      </Tabs>

      {/* User Detail Drawer */}
      <FormDrawer
        open={Boolean(detailUserId)}
        onOpenChange={(open) => !open && setDetailUserId(null)}
        title={detailQuery.data?.user.displayName ?? '用户详情'}
        subtitle={
          detailQuery.data ? (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span>{detailQuery.data.user.email || '未配置邮箱'}</span>
              <Badge
                variant={
                  detailQuery.data.user.role === 'admin' ? 'info' : 'secondary'
                }
              >
                {detailQuery.data.user.role === 'admin' ? '管理员' : '普通用户'}
              </Badge>
              <Badge
                variant={
                  detailQuery.data.user.isActive ? 'success' : 'destructive'
                }
              >
                {detailQuery.data.user.isActive ? '正常' : '已停用'}
              </Badge>
            </div>
          ) : undefined
        }
        className="w-[460px] sm:max-w-[460px]"
      >
        {detailQuery.data && (
          <div className="space-y-5 text-xs">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-lg border bg-muted/25 p-3">
                <div className="text-muted-foreground">发起审批</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">
                  {detailQuery.data.stats.initiatedCount}
                </div>
              </div>
              <div className="rounded-lg border bg-muted/25 p-3">
                <div className="text-muted-foreground">当前待办</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">
                  {detailQuery.data.stats.pendingTaskCount}
                </div>
              </div>
              <div className="rounded-lg border bg-muted/25 p-3">
                <div className="text-muted-foreground">已处理</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">
                  {detailQuery.data.stats.handledCount}
                </div>
              </div>
            </div>

            <Separator />
            <div className="space-y-3">
              <div className="font-semibold">组织与汇报关系</div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">
                    所属部门
                  </label>
                  <Select
                    value={currentOrgDeptId}
                    onValueChange={(v) =>
                      setOrgOverride({
                        userId: detailQuery.data!.user.id,
                        departmentId: v,
                        managerId: currentOrgManagerId,
                      })
                    }
                  >
                    <SelectTrigger aria-label="所属部门" className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">未分配</SelectItem>
                      {(deptsQuery.data?.departments ?? []).map((d) => (
                        <SelectItem key={d.id} value={d.id}>
                          {d.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">
                    直属主管
                  </label>
                  <Select
                    value={currentOrgManagerId}
                    onValueChange={(v) =>
                      setOrgOverride({
                        userId: detailQuery.data!.user.id,
                        departmentId: currentOrgDeptId,
                        managerId: v,
                      })
                    }
                  >
                    <SelectTrigger aria-label="直属主管" className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">未设置</SelectItem>
                      {(allActiveUsersQuery.data?.users ?? [])
                        .filter((u) => u.id !== detailQuery.data?.user.id)
                        .map((u) => (
                          <SelectItem key={u.id} value={u.id}>
                            {u.displayName}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                className="h-8 text-xs"
                disabled={updateOrgMutation.isPending || !hasOrgChanges}
                onClick={() =>
                  updateOrgMutation.mutate({
                    id: detailQuery.data!.user.id,
                    departmentId: currentOrgDeptId,
                    managerId: currentOrgManagerId,
                  })
                }
              >
                {updateOrgMutation.isPending ? '保存中…' : '保存组织关系'}
              </Button>
            </div>

            <Separator />
            <div className="space-y-2">
              <div className="font-semibold">最近审批任务</div>
              {detailQuery.data.recentTasks.length === 0 ? (
                <div className="rounded-md border border-dashed bg-muted/20 px-3 py-4 text-center text-xs text-muted-foreground">
                  暂无任务记录
                </div>
              ) : (
                <div className="space-y-1.5">
                  {detailQuery.data.recentTasks.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between rounded-md border bg-card px-2.5 py-2"
                    >
                      <span>
                        {formatStageTitle(t.stageId)}（{formatTaskType(t.taskType)}）
                      </span>
                      <Badge variant="outline">
                        {formatTaskStatus(t.status)}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <Separator />
            <div className="space-y-2">
              <div className="font-semibold">权限与状态审计日志</div>
              {detailQuery.data.auditLogs.length === 0 ? (
                <div className="rounded-md border border-dashed bg-muted/20 px-3 py-4 text-center text-xs text-muted-foreground">
                  暂无变更记录
                </div>
              ) : (
                <div className="space-y-1.5">
                  {detailQuery.data.auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="space-y-0.5 rounded border bg-muted/20 px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between font-medium">
                        <span>{formatAuditAction(log.action)}</span>
                        <span className="text-[11px] text-muted-foreground">
                          {new Date(log.createdAt).toLocaleString('zh-CN')}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {formatAuditDetail(log.action, log.afterJson)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </FormDrawer>

      {/* Disable User Pending Task Handling Dialog */}
      <FormDialog
        open={Boolean(disableTarget)}
        onOpenChange={(open) => !open && setDisableTarget(null)}
        title="停用用户并处置待办任务"
        description={
          disableTarget
            ? `用户「${disableTarget.displayName}」当前仍有 ${disableTarget.pendingTaskCount} 条待办审批任务，请选择处置方式。`
            : undefined
        }
        size="sm"
        submitLabel="确认停用并处置待办"
        submitVariant="destructive"
        submitting={statusMutation.isPending}
        submitDisabled={pendingPolicy === 'reassign' && !reassignToUserId}
        onSubmit={() => {
          if (!disableTarget) return;
          statusMutation.mutate({
            id: disableTarget.id,
            isActive: false,
            pendingTaskPolicy: pendingPolicy,
            reassignToUserId:
              pendingPolicy === 'reassign' ? reassignToUserId : undefined,
          });
        }}
      >
        {disableTarget && (
          <div className="space-y-4 text-sm">
            <div className="space-y-1.5">
              <label className="text-xs font-medium">待办处置方式</label>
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
                </SelectContent>
              </Select>
            </div>

            {pendingPolicy === 'reassign' && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium">待办承接人</label>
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
              </div>
            )}
          </div>
        )}
      </FormDialog>

      {/* Group Editor Dialog */}
      <FormDialog
        open={groupDialogOpen}
        onOpenChange={setGroupDialogOpen}
        title={editingGroup ? '编辑用户组' : '新建用户组'}
        description="用于配置模板可见范围或审批节点的批量人员选择。"
        size="md"
        submitLabel="保存用户组"
        submitting={saveGroupMutation.isPending}
        submitDisabled={!groupName.trim()}
        onSubmit={() => saveGroupMutation.mutate()}
      >
        <div className="space-y-4 text-sm">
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
            <MemberGroupPicker
              mode="users-only"
              users={allActiveUsersQuery.data?.users ?? []}
              selectedUserIds={groupMembers}
              onChangeUsers={setGroupMembers}
              searchPlaceholder="搜索成员姓名或邮箱…"
            />
          </div>
        </div>
      </FormDialog>

      <ConfirmDialog
        open={Boolean(deleteGroupTarget)}
        onOpenChange={(open) => !open && setDeleteGroupTarget(null)}
        title="确认删除用户组"
        description={`删除「${deleteGroupTarget?.name ?? ''}」后，引用该用户组的模板范围与审批规则将不再包含其成员。`}
        confirmLabel="确认删除"
        variant="destructive"
        loading={deleteGroupMutation.isPending}
        onConfirm={() => {
          if (deleteGroupTarget) {
            deleteGroupMutation.mutate(deleteGroupTarget.id);
          }
        }}
      />

      <ConfirmDialog
        open={confirmBulkDisable}
        onOpenChange={setConfirmBulkDisable}
        title="确认批量停用用户"
        description={`将停用已选中的 ${selectedIds.length} 名用户，并自动取消其名下待办任务，确认继续吗？`}
        confirmLabel="确认停用"
        variant="destructive"
        loading={bulkMutation.isPending}
        onConfirm={() => bulkMutation.mutate('disable')}
      />
    </div>
  );
}

export default UsersAdminPage;
