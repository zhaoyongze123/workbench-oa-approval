import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, SlidersHorizontal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { api, type AdminTemplate, type TemplateLaunchPolicy } from '@/lib/api';

export function PermissionsAdminPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'templates' | 'audit'>('templates');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditType, setAuditType] = useState('all');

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
    queryKey: ['admin-audit-logs', auditSearch, auditType],
    queryFn: () =>
      api.listAuditLogs({
        search: auditSearch,
        targetType: auditType,
        limit: 30,
      }),
    enabled: tab === 'audit',
  });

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
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
      await queryClient.invalidateQueries({ queryKey: ['templates'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
  });

  const openPolicySheet = (tpl: AdminTemplate) => {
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
          <div className="rounded-lg border bg-card">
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
                        <div className="text-xs text-muted-foreground">
                          {tpl.code}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{tpl.category}</Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={isRestricted ? 'secondary' : 'default'}>
                          {isRestricted
                            ? `指定范围（${(policy.allowedUserIds?.length ?? 0)} 人 / ${(policy.allowedGroupIds?.length ?? 0)} 组）`
                            : '全员可发起'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1 text-xs"
                          onClick={() => openPolicySheet(tpl)}
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          配置范围
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        <TabsContent value="audit" className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="搜索动作或目标 ID..."
                className="h-9 pl-8 text-sm"
              />
            </div>
            <Select value={auditType} onValueChange={setAuditType}>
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

          <div className="rounded-lg border bg-card">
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
                      <Badge variant="outline">{log.action}</Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      {log.targetType}:{log.targetId.slice(0, 12)}
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                      {log.afterJson}
                    </TableCell>
                  </TableRow>
                ))}
                {(auditQuery.data?.items ?? []).length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="py-8 text-center text-xs text-muted-foreground"
                    >
                      暂无审计日志
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>
      </Tabs>

      <Sheet
        open={Boolean(editingTpl)}
        onOpenChange={(open) => !open && setEditingTpl(null)}
      >
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>配置发起权限：{editingTpl?.name}</SheetTitle>
          </SheetHeader>
          {editingTpl && (
            <div className="mt-4 space-y-4 text-sm">
              <div className="space-y-1.5">
                <label className="text-xs font-medium">权限模式</label>
                <Select
                  value={policyMode}
                  onValueChange={(v) =>
                    setPolicyMode(v as 'all' | 'restricted')
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全员可发起</SelectItem>
                    <SelectItem value="restricted">仅指定成员/用户组可发起</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {policyMode === 'restricted' && (
                <>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">允许的用户组</label>
                    <div className="max-h-36 space-y-1 overflow-y-auto rounded-md border p-2">
                      {(groupsQuery.data?.groups ?? []).map((g) => (
                        <div key={g.id} className="flex items-center gap-2 py-0.5">
                          <Checkbox
                            id={`lp-grp-${g.id}`}
                            checked={allowedGroups.includes(g.id)}
                            onCheckedChange={(checked) =>
                              setAllowedGroups((prev) =>
                                checked
                                  ? [...prev, g.id]
                                  : prev.filter((x) => x !== g.id),
                              )
                            }
                          />
                          <label
                            htmlFor={`lp-grp-${g.id}`}
                            className="cursor-pointer text-xs"
                          >
                            {g.name}
                          </label>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">允许的个人</label>
                    <div className="max-h-44 space-y-1 overflow-y-auto rounded-md border p-2">
                      {(usersQuery.data?.users ?? []).map((u) => (
                        <div key={u.id} className="flex items-center gap-2 py-0.5">
                          <Checkbox
                            id={`lp-usr-${u.id}`}
                            checked={allowedUsers.includes(u.id)}
                            onCheckedChange={(checked) =>
                              setAllowedUsers((prev) =>
                                checked
                                  ? [...prev, u.id]
                                  : prev.filter((x) => x !== u.id),
                              )
                            }
                          />
                          <label
                            htmlFor={`lp-usr-${u.id}`}
                            className="cursor-pointer text-xs"
                          >
                            {u.displayName}
                          </label>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              <Button
                className="w-full"
                disabled={policyMutation.isPending}
                onClick={() =>
                  policyMutation.mutate({
                    templateId: editingTpl.id,
                    policy: {
                      mode: policyMode,
                      allowedUserIds: allowedUsers,
                      allowedGroupIds: allowedGroups,
                    },
                  })
                }
              >
                保存权限配置
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

export default PermissionsAdminPage;
