import { useDirtyNavigation } from '@/lib/view-state';
import { useSessionViewState } from '@/lib/view-state';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { DataTablePagination } from '@/components/composite/DataTablePagination';
import { EmptyState } from '@/components/composite/EmptyState';
import { FormDialog } from '@/components/composite/FormDialog';
import { MemberGroupPicker } from '@/components/composite/MemberGroupPicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, type AdminTemplate, type TemplateLaunchPolicy } from '@/lib/api';
import {
  formatAuditAction,
  formatAuditDetail,
  formatAuditTarget,
} from '@/lib/audit-formatter';
import { cn } from '@/lib/utils';

export function PermissionsAdminPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useSessionViewState<'templates' | 'audit'>('permissionsadmin:tab', 'templates');
  const [auditSearch, setAuditSearch] = useSessionViewState('permissionsadmin:auditSearch', '');
  const [auditType, setAuditType] = useSessionViewState('permissionsadmin:auditType', 'all');
  const [auditPage, setAuditPage] = useSessionViewState('permissionsadmin:auditPage', 1);
  const [auditPageSize, setAuditPageSize] = useSessionViewState('permissionsadmin:auditPageSize', 20);

  const [editingTpl, setEditingTpl] = useState<AdminTemplate | null>(null);
  const [policyMode, setPolicyMode] = useState<'all' | 'restricted'>('all');
  const [allowedUsers, setAllowedUsers] = useState<string[]>([]);
  const [allowedGroups, setAllowedGroups] = useState<string[]>([]);

  const templatesQuery = useQuery({
    queryKey: ['admin-templates'],
    queryFn: api.listAdminTemplates,
  });
  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
  });
  const groupsQuery = useQuery({
    queryKey: ['user-groups'],
    queryFn: api.listUserGroups,
  });
  const auditQuery = useQuery({
    queryKey: [
      'admin-audit-logs',
      auditSearch,
      auditType,
      auditPage,
      auditPageSize,
    ],
    queryFn: () =>
      api.listAuditLogs({
        search: auditSearch,
        targetType: auditType,
        limit: auditPageSize,
        offset: (auditPage - 1) * auditPageSize,
      }),
    enabled: tab === 'audit',
  });

  const lookupMaps = useMemo(
    () => ({
      users: new Map(
        (usersQuery.data?.users ?? []).map((u) => [u.id, u.displayName]),
      ),
      groups: new Map(
        (groupsQuery.data?.groups ?? []).map((g) => [g.id, g.name]),
      ),
      templates: new Map(
        (templatesQuery.data?.templates ?? []).map((t) => [t.id, t.name]),
      ),
    }),
    [usersQuery.data, groupsQuery.data, templatesQuery.data],
  );

  useDirtyNavigation(Boolean(editingTpl));
  const policyMutation = useMutation({
    mutationFn: ({
      templateId,
      policy,
    }: {
      templateId: string;
      policy: TemplateLaunchPolicy;
    }) => api.setTemplateLaunchPolicy(templateId, policy),
    onSuccess: async () => {
      setEditingTpl(null);
      toast.success('模板发起权限已更新');
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
      await queryClient.invalidateQueries({ queryKey: ['templates'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '保存失败');
    },
  });

  const openPolicyDialog = (tpl: AdminTemplate) => {
    const cur = tpl.launchPolicy ?? { mode: 'all' };
    setEditingTpl(tpl);
    setPolicyMode(cur.mode);
    setAllowedUsers(cur.allowedUserIds ?? []);
    setAllowedGroups(cur.allowedGroupIds ?? []);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">权限管理</h1>
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as 'templates' | 'audit')}
      >
        <TabsList>
          <TabsTrigger value="templates">模板发起权限</TabsTrigger>
          <TabsTrigger value="audit">权限与操作审计</TabsTrigger>
        </TabsList>

        <TabsContent value="templates" className="mt-4">
          <Table>
            <TableHeader>
                <TableRow>
                  <TableHead>审批模板</TableHead>
                  <TableHead>分类</TableHead>
                  <TableHead>可见发起范围</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(templatesQuery.data?.templates ?? []).map((tpl) => {
                  const policy = tpl.launchPolicy ?? { mode: 'all' };
                  const isRestricted = policy.mode === 'restricted';
                  return (
                    <TableRow key={tpl.id}>
                      <TableCell>
                        <div className="font-medium">{tpl.name}</div>
                        {tpl.description && (
                          <div className="line-clamp-1 text-xs text-muted-foreground">
                            {tpl.description}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{tpl.category}</Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={isRestricted ? 'warning' : 'success'}>
                          {isRestricted
                            ? `指定范围（${policy.allowedUserIds?.length ?? 0} 人 / ${policy.allowedGroupIds?.length ?? 0} 组）`
                            : '全员可发起'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1 text-xs"
                          onClick={() => openPolicyDialog(tpl)}
                        >
                          <SlidersHorizontal
                            data-oa-icon-motion="settings"
                            className="h-3.5 w-3.5"
                          />
                          配置范围
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
          </Table>
        </TabsContent>

        <TabsContent value="audit" className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="group/search relative w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground transition-[color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] group-focus-within/search:scale-105 group-focus-within/search:text-foreground" />
              <Input
                value={auditSearch}
                onChange={(e) => {
                  setAuditSearch(e.target.value);
                  setAuditPage(1);
                }}
                placeholder="搜索操作人或变更记录…"
                className="h-9 pl-8 text-sm"
              />
            </div>
            <Select
              value={auditType}
              onValueChange={(v) => {
                setAuditType(v);
                setAuditPage(1);
              }}
            >
              <SelectTrigger className="h-9 w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部类型</SelectItem>
                <SelectItem value="user">用户权限/状态</SelectItem>
                <SelectItem value="user_group">用户组</SelectItem>
                <SelectItem value="settings">系统设置</SelectItem>
                <SelectItem value="database">数据库备份</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Table>
            <TableHeader>
                <TableRow>
                  <TableHead>时间</TableHead>
                  <TableHead>操作人</TableHead>
                  <TableHead>动作</TableHead>
                  <TableHead>目标</TableHead>
                  <TableHead>变更详情</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(auditQuery.data?.items ?? []).map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(log.createdAt).toLocaleString('zh-CN')}
                    </TableCell>
                    <TableCell className="font-medium">
                      {log.actorName ?? log.actorId}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-normal">
                        {formatAuditAction(log.action)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      {formatAuditTarget(
                        log.targetType,
                        log.targetId,
                        lookupMaps,
                      )}
                    </TableCell>
                    <TableCell className="max-w-sm truncate text-xs text-muted-foreground">
                      {formatAuditDetail(log.action, log.afterJson)}
                    </TableCell>
                  </TableRow>
                ))}
                {(auditQuery.data?.items ?? []).length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="p-0">
                      <EmptyState
                        icon={<ShieldCheck className="h-5 w-5" />}
                        title="暂无审计日志"
                        description="当管理员变更用户权限、用户组或系统设置时，操作记录将自动归档于此。"
                      />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
          </Table>

          <DataTablePagination
            page={auditPage}
            pageSize={auditPageSize}
            total={auditQuery.data?.total ?? 0}
            onPageChange={setAuditPage}
            onPageSizeChange={(size) => {
              setAuditPageSize(size);
              setAuditPage(1);
            }}
          />
        </TabsContent>
      </Tabs>

      <FormDialog
        open={Boolean(editingTpl)}
        onOpenChange={(open) => !open && setEditingTpl(null)}
        title={`配置发起权限：${editingTpl?.name ?? ''}`}
        description="设置哪些员工或用户组可以在「发起审批」中看到并使用此模板。"
        size="md"
        submitLabel="保存权限配置"
        submitting={policyMutation.isPending}
        onSubmit={() => {
          if (!editingTpl) return;
          policyMutation.mutate({
            templateId: editingTpl.id,
            policy: {
              mode: policyMode,
              allowedUserIds: allowedUsers,
              allowedGroupIds: allowedGroups,
            },
          });
        }}
      >
        <div className="space-y-4 text-sm">
          <div className="space-y-2">
            <label className="text-xs font-medium text-foreground">
              可见发起范围
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                aria-pressed={policyMode === 'all'}
                disabled={policyMutation.isPending}
                onClick={() => setPolicyMode('all')}
                className={cn(
                  'rounded-lg border p-3 text-left transition-[background-color,border-color,box-shadow,transform,scale] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] active:scale-[0.985] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 disabled:cursor-not-allowed motion-reduce:active:scale-none',
                  policyMode === 'all'
                    ? 'border-primary bg-accent/60 shadow-xs'
                    : 'hover:-translate-y-0.5 hover:border-foreground/20 hover:bg-muted/40 hover:shadow-xs motion-reduce:hover:translate-y-0',
                )}
              >
                <div className="text-xs font-semibold">全员可发起</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  所有启用账号均可发起此审批
                </div>
              </button>
              <button
                type="button"
                aria-pressed={policyMode === 'restricted'}
                disabled={policyMutation.isPending}
                onClick={() => setPolicyMode('restricted')}
                className={cn(
                  'rounded-lg border p-3 text-left transition-[background-color,border-color,box-shadow,transform,scale] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] active:scale-[0.985] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 disabled:cursor-not-allowed motion-reduce:active:scale-none',
                  policyMode === 'restricted'
                    ? 'border-primary bg-accent/60 shadow-xs'
                    : 'hover:-translate-y-0.5 hover:border-foreground/20 hover:bg-muted/40 hover:shadow-xs motion-reduce:hover:translate-y-0',
                )}
              >
                <div className="text-xs font-semibold">指定成员/用户组</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  仅所选成员或用户组可见
                </div>
              </button>
            </div>
          </div>

          {policyMode === 'restricted' && (
            <div className="space-y-2">
              <label className="text-xs font-medium text-foreground">
                选择允许发起的成员或用户组
              </label>
              <MemberGroupPicker
                users={usersQuery.data?.users ?? []}
                groups={(groupsQuery.data?.groups ?? []).map((g) => ({
                  id: g.id,
                  name: g.name,
                  memberCount: g.members.length,
                }))}
                selectedUserIds={allowedUsers}
                selectedGroupIds={allowedGroups}
                onChangeUsers={setAllowedUsers}
                onChangeGroups={setAllowedGroups}
              />
            </div>
          )}
        </div>
      </FormDialog>
    </div>
  );
}

export default PermissionsAdminPage;
