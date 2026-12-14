import { useDirtyNavigation } from '@/lib/view-state';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, Download } from 'lucide-react';
import { toast } from 'sonner';
import { AdminAttachmentManager } from '@/components/files/AdminAttachmentManager';
import { formatFileSize } from '@/components/files/file-utils';
import {
  SaveAnimatedIcon,
  StatefulButton,
  TrashAnimatedIcon,
  UndoAnimatedIcon,
} from '@/components/motion';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, type SystemSettingsBundle } from '@/lib/api';

type SettingsTab = 'general' | 'approval' | 'notification' | 'file' | 'workbench';

export function SettingsAdminPage() {
  const settingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: api.getSettings,
  });
  const statusQuery = useQuery({
    queryKey: ['admin-system-status'],
    queryFn: api.getSystemStatus,
  });

  if (settingsQuery.isLoading || !settingsQuery.data) {
    return (
      <div className="max-w-4xl rounded-lg border bg-card p-10 text-center text-sm text-muted-foreground">
        加载系统设置中…
      </div>
    );
  }

  return (
    <SettingsEditor
      initialData={settingsQuery.data}
      statusData={statusQuery.data}
    />
  );
}

function SettingsEditor({
  initialData,
  statusData,
}: {
  initialData: SystemSettingsBundle;
  statusData: Awaited<ReturnType<typeof api.getSystemStatus>> | undefined;
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<SystemSettingsBundle>(initialData);
  const [tab, setTab] = useState<SettingsTab>('general');
  const [pendingTab, setPendingTab] = useState<SettingsTab | null>(null);
  const [resetTarget, setResetTarget] = useState<
    keyof SystemSettingsBundle | null
  >(null);
  const [confirmPruneAudit, setConfirmPruneAudit] = useState(false);
  const [savedCategorySignal, setSavedCategorySignal] = useState<
    Record<string, number>
  >({});

  const backupsQuery = useQuery({
    queryKey: ['admin-backups'],
    queryFn: api.listBackups,
  });

  const isDirty = (cat: keyof SystemSettingsBundle) =>
    JSON.stringify(draft[cat]) !== JSON.stringify(initialData[cat]);

  const tabDirty = (t: SettingsTab) => {
    if (t === 'general') return isDirty('general');
    if (t === 'approval') return isDirty('approval');
    if (t === 'notification') return isDirty('notification');
    if (t === 'file') return isDirty('file') || isDirty('data');
    if (t === 'workbench') return isDirty('security');
    return false;
  };

  const anyDirty =
    isDirty('general') ||
    isDirty('approval') ||
    isDirty('notification') ||
    isDirty('file') ||
    isDirty('data') ||
    isDirty('security');
  useDirtyNavigation(anyDirty);

  const handleTabChange = (nextTab: string) => {
    const typed = nextTab as SettingsTab;
    if (typed === tab) return;
    if (tabDirty(tab)) {
      setPendingTab(typed);
      return;
    }
    setTab(typed);
  };

  const saveMutation = useMutation({
    mutationFn: ({
      category,
      patch,
    }: {
      category: keyof SystemSettingsBundle;
      patch: Record<string, unknown>;
    }) => api.updateSettingsCategory(category, patch),
    onSuccess: (updated, vars) => {
      setSavedCategorySignal((prev) => ({
        ...prev,
        [vars.category]: (prev[vars.category] ?? 0) + 1,
      }));
      toast.success('设置已保存');
      setDraft((prev) => ({
        ...prev,
        [vars.category]: updated[vars.category],
      }));
      void qc.invalidateQueries({ queryKey: ['admin-settings'] });
      void qc.invalidateQueries({ queryKey: ['public-settings'] });
      void qc.invalidateQueries({ queryKey: ['attachment-config'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '保存失败');
    },
  });

  const resetMutation = useMutation({
    mutationFn: (category: keyof SystemSettingsBundle) =>
      api.resetSettingsCategory(category),
    onSuccess: (updated, category) => {
      toast.success('已恢复默认设置');
      setDraft((prev) => ({
        ...prev,
        [category]: updated[category],
      }));
      setResetTarget(null);
      void qc.invalidateQueries({ queryKey: ['admin-settings'] });
      void qc.invalidateQueries({ queryKey: ['public-settings'] });
      void qc.invalidateQueries({ queryKey: ['attachment-config'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '恢复默认失败');
    },
  });

  const backupMutation = useMutation({
    mutationFn: () => api.backupDatabase(),
    onSuccess: (res) => {
      toast.success(`备份完成：${res.filename} (${formatFileSize(res.sizeBytes)})`);
      setDraft((prev) => ({
        ...prev,
        data: { ...prev.data, lastBackupAt: res.createdAt },
      }));
      void qc.invalidateQueries({ queryKey: ['admin-settings'] });
      void qc.invalidateQueries({ queryKey: ['admin-backups'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '备份失败');
    },
  });

  const pruneAuditMutation = useMutation({
    mutationFn: () => api.pruneAuditLogs(draft.security.auditRetentionDays),
    onSuccess: (res) => {
      toast.success(`已清理 ${res.deletedCount} 条过期审计日志`);
      setConfirmPruneAudit(false);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '清理失败');
    },
  });

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight">系统设置</h1>
        {anyDirty && (
          <Badge variant="warning" className="text-xs">
            有未保存更改
          </Badge>
        )}
      </div>

      <Tabs activationMode="manual" value={tab} onValueChange={handleTabChange}>
        <TabsList>
          <TabsTrigger value="general">通用设置</TabsTrigger>
          <TabsTrigger value="approval">审批规则</TabsTrigger>
          <TabsTrigger value="notification">通知催办</TabsTrigger>
          <TabsTrigger value="file">附件与数据</TabsTrigger>
          <TabsTrigger value="workbench">Workbench 与状态</TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold">基础平台设置</CardTitle>
                <Badge variant="secondary" className="text-[11px]">
                  立即全局生效
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="max-w-md space-y-1.5">
                <label className="text-xs font-medium" htmlFor="setting-app-name">
                  平台显示名称
                </label>
                <Input
                  id="setting-app-name"
                  value={draft.general.appName}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      general: { ...p.general, appName: e.target.value },
                    }))
                  }
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatefulButton
                  variant="default"
                  size="sm"
                  className="gap-1.5"
                  loading={
                    saveMutation.isPending &&
                    saveMutation.variables?.category === 'general'
                  }
                  disabled={saveMutation.isPending}
                  successSignal={savedCategorySignal.general ?? 0}
                  idleIcon={<SaveAnimatedIcon className="h-3.5 w-3.5" />}
                  idleLabel="保存通用设置"
                  loadingLabel="保存中…"
                  successLabel="已保存"
                  onClick={() =>
                    saveMutation.mutate({
                      category: 'general',
                      patch: draft.general,
                    })
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setResetTarget('general')}
                >
                  <UndoAnimatedIcon className="h-3.5 w-3.5" />
                  恢复默认
                </Button>
                {isDirty('general') && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setDraft((p) => ({ ...p, general: initialData.general }))
                    }
                  >
                    放弃修改
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="approval" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold">审批流转默认策略</CardTitle>
                <Badge variant="secondary" className="text-[11px]">
                  立即全局生效
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="max-w-xs space-y-1.5">
                <label className="text-xs font-medium">空审批人默认处理</label>
                <Select
                  value={draft.approval.defaultEmptyPolicy}
                  onValueChange={(v: 'admin' | 'auto_pass') =>
                    setDraft((p) => ({
                      ...p,
                      approval: { ...p.approval, defaultEmptyPolicy: v },
                    }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="admin">转交管理员兜底</SelectItem>
                    <SelectItem value="auto_pass">自动跳过通过</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={draft.approval.allowWithdraw}
                  onCheckedChange={(c) =>
                    setDraft((p) => ({
                      ...p,
                      approval: { ...p.approval, allowWithdraw: Boolean(c) },
                    }))
                  }
                />
                允许发起人在审批流转中主动撤回申请
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={draft.approval.requireRejectComment}
                  onCheckedChange={(c) =>
                    setDraft((p) => ({
                      ...p,
                      approval: {
                        ...p.approval,
                        requireRejectComment: Boolean(c),
                      },
                    }))
                  }
                />
                审批驳回时必须填写驳回理由
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <StatefulButton
                  variant="default"
                  size="sm"
                  className="gap-1.5"
                  loading={
                    saveMutation.isPending &&
                    saveMutation.variables?.category === 'approval'
                  }
                  disabled={saveMutation.isPending}
                  successSignal={savedCategorySignal.approval ?? 0}
                  idleIcon={<SaveAnimatedIcon className="h-3.5 w-3.5" />}
                  idleLabel="保存审批规则"
                  loadingLabel="保存中…"
                  successLabel="已保存"
                  onClick={() =>
                    saveMutation.mutate({
                      category: 'approval',
                      patch: draft.approval,
                    })
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setResetTarget('approval')}
                >
                  <UndoAnimatedIcon className="h-3.5 w-3.5" />
                  恢复默认
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="notification" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold">通知与超时催办</CardTitle>
                <Badge variant="secondary" className="text-[11px]">
                  立即全局生效
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={draft.notification.inAppEnabled}
                  onCheckedChange={(c) =>
                    setDraft((p) => ({
                      ...p,
                      notification: {
                        ...p.notification,
                        inAppEnabled: Boolean(c),
                      },
                    }))
                  }
                />
                启用站内消息通知（关闭后将停止生成待办/结果/催办站内信，抄送记录除外）
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={draft.notification.reminderEnabled}
                  onCheckedChange={(c) =>
                    setDraft((p) => ({
                      ...p,
                      notification: {
                        ...p.notification,
                        reminderEnabled: Boolean(c),
                      },
                    }))
                  }
                />
                启用审批超时自动催办定时扫描
              </label>
              <div className="max-w-xs space-y-1.5">
                <label className="text-xs font-medium">催办冷却间隔 (小时)</label>
                <Input
                  type="number"
                  min={1}
                  max={72}
                  value={draft.notification.reminderCooldownHours}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      notification: {
                        ...p.notification,
                        reminderCooldownHours: Number(e.target.value) || 4,
                      },
                    }))
                  }
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatefulButton
                  variant="default"
                  size="sm"
                  className="gap-1.5"
                  loading={
                    saveMutation.isPending &&
                    saveMutation.variables?.category === 'notification'
                  }
                  disabled={saveMutation.isPending}
                  successSignal={savedCategorySignal.notification ?? 0}
                  idleIcon={<SaveAnimatedIcon className="h-3.5 w-3.5" />}
                  idleLabel="保存通知设置"
                  loadingLabel="保存中…"
                  successLabel="已保存"
                  onClick={() =>
                    saveMutation.mutate({
                      category: 'notification',
                      patch: draft.notification,
                    })
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setResetTarget('notification')}
                >
                  <UndoAnimatedIcon className="h-3.5 w-3.5" />
                  恢复默认
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="file" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold">附件上传限制与清理策略</CardTitle>
                <Badge variant="secondary" className="text-[11px]">
                  上传实时校验 · 每小时定时清理
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium">单文件大小上限 (MB)</label>
                  <Input
                    type="number"
                    min={1}
                    max={50}
                    value={draft.file.maxSizeMb}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        file: {
                          ...p.file,
                          maxSizeMb: Number(e.target.value) || 10,
                        },
                      }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium">孤立附件保留时长 (小时)</label>
                  <Input
                    type="number"
                    min={1}
                    value={draft.file.orphanRetentionHours}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        file: {
                          ...p.file,
                          orphanRetentionHours: Number(e.target.value) || 24,
                        },
                      }))
                    }
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatefulButton
                  variant="default"
                  size="sm"
                  className="gap-1.5"
                  loading={
                    saveMutation.isPending &&
                    saveMutation.variables?.category === 'file'
                  }
                  disabled={saveMutation.isPending}
                  successSignal={savedCategorySignal.file ?? 0}
                  idleIcon={<SaveAnimatedIcon className="h-3.5 w-3.5" />}
                  idleLabel="保存文件策略"
                  loadingLabel="保存中…"
                  successLabel="已保存"
                  onClick={() =>
                    saveMutation.mutate({
                      category: 'file',
                      patch: draft.file,
                    })
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setResetTarget('file')}
                >
                  <UndoAnimatedIcon className="h-3.5 w-3.5" />
                  恢复默认
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold">SQLite 数据库备份与保留</CardTitle>
                <Badge variant="secondary" className="text-[11px]">
                  支持在线热备份与下载
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-48 space-y-1.5">
                  <label className="text-xs font-medium">备份保留天数</label>
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    value={draft.data.backupRetentionDays}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        data: {
                          ...p.data,
                          backupRetentionDays: Number(e.target.value) || 30,
                        },
                      }))
                    }
                  />
                </div>
                <StatefulButton
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  loading={
                    saveMutation.isPending &&
                    saveMutation.variables?.category === 'data'
                  }
                  disabled={saveMutation.isPending}
                  successSignal={savedCategorySignal.data ?? 0}
                  idleIcon={<SaveAnimatedIcon className="h-3.5 w-3.5" />}
                  idleLabel="保存保留策略"
                  loadingLabel="保存中…"
                  successLabel="已保存"
                  onClick={() =>
                    saveMutation.mutate({
                      category: 'data',
                      patch: {
                        backupRetentionDays: draft.data.backupRetentionDays,
                      },
                    })
                  }
                />
                <Button
                  type="button"
                  size="sm"
                  className="gap-1.5"
                  disabled={backupMutation.isPending}
                  onClick={() => backupMutation.mutate()}
                >
                  <Database className="h-3.5 w-3.5" />
                  立即备份 SQLite 数据库
                </Button>
                {draft.data.lastBackupAt && (
                  <span className="text-xs text-muted-foreground">
                    上次备份：{new Date(draft.data.lastBackupAt).toLocaleString('zh-CN')}
                  </span>
                )}
              </div>

              <Table>
                <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">备份文件名</TableHead>
                      <TableHead className="text-xs">大小</TableHead>
                      <TableHead className="text-xs">备份时间</TableHead>
                      <TableHead className="text-right text-xs">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {!backupsQuery.data || backupsQuery.data.items.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={4}
                          className="py-6 text-center text-xs text-muted-foreground"
                        >
                          暂无数据库备份记录
                        </TableCell>
                      </TableRow>
                    ) : (
                      backupsQuery.data.items.map((item) => (
                        <TableRow key={item.filename}>
                          <TableCell className="font-mono text-xs">
                            {item.filename}
                          </TableCell>
                          <TableCell className="text-xs tabular-nums">
                            {formatFileSize(item.sizeBytes)}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground tabular-nums">
                            {new Date(item.createdAt).toLocaleString('zh-CN')}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button asChild variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs">
                              <a
                                href={api.getBackupDownloadUrl(item.filename)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                <Download data-oa-icon-motion="down" className="h-3.5 w-3.5" />
                                下载
                              </a>
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
              </Table>
            </CardContent>
          </Card>

          <AdminAttachmentManager />
        </TabsContent>

        <TabsContent value="workbench" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-semibold">
                Workbench 集成与系统运行状态
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {statusData ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1 rounded-md border p-3">
                    <div className="text-muted-foreground">服务健康状态</div>
                    <div className="flex items-center gap-2 font-medium">
                      <Badge
                        variant={
                          statusData.status === 'ok' ||
                          statusData.status === 'healthy'
                            ? 'success'
                            : 'warning'
                        }
                      >
                        {statusData.status === 'ok' ||
                        statusData.status === 'healthy'
                          ? '运行正常'
                          : statusData.status}
                      </Badge>
                      <span>v{statusData.version} · {statusData.nodeVersion}</span>
                    </div>
                  </div>
                  <div className="space-y-1 rounded-md border p-3">
                    <div className="text-muted-foreground">Workbench 应用配置</div>
                    <div className="font-medium">
                      App ID: {statusData.workbench.applicationId} · Scopes:{' '}
                      {statusData.workbench.registeredScopes.join(', ')}
                    </div>
                  </div>
                  <div className="space-y-1 rounded-md border p-3">
                    <div className="text-muted-foreground">核心数据规模</div>
                    <div className="font-medium tabular-nums">
                      用户 {statusData.counts.users} · 模板 {statusData.counts.templates} · 审批单 {statusData.counts.instances} · 附件 {statusData.counts.attachments}
                    </div>
                  </div>
                  <div className="space-y-1 rounded-md border p-3">
                    <div className="text-muted-foreground">最近用户同步</div>
                    <div className="font-medium">
                      {statusData.workbench.lastSyncedAt
                        ? new Date(statusData.workbench.lastSyncedAt).toLocaleString('zh-CN')
                        : '尚未执行手动同步'}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-muted-foreground">加载状态中...</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold">
                  安全审计日志保留策略
                </CardTitle>
                <Badge variant="secondary" className="text-[11px]">
                  每日定时任务自动清理
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-48 space-y-1.5">
                  <label className="text-xs font-medium">审计日志保留天数</label>
                  <Input
                    type="number"
                    min={7}
                    max={3650}
                    value={draft.security.auditRetentionDays}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        security: {
                          ...p.security,
                          auditRetentionDays: Number(e.target.value) || 180,
                        },
                      }))
                    }
                  />
                </div>
                <StatefulButton
                  variant="default"
                  size="sm"
                  className="gap-1.5"
                  loading={
                    saveMutation.isPending &&
                    saveMutation.variables?.category === 'security'
                  }
                  disabled={saveMutation.isPending}
                  successSignal={savedCategorySignal.security ?? 0}
                  idleIcon={<SaveAnimatedIcon className="h-3.5 w-3.5" />}
                  idleLabel="保存保留天数"
                  loadingLabel="保存中…"
                  successLabel="已保存"
                  onClick={() =>
                    saveMutation.mutate({
                      category: 'security',
                      patch: draft.security,
                    })
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setConfirmPruneAudit(true)}
                >
                  <TrashAnimatedIcon className="h-3.5 w-3.5" />
                  清理过期审计日志
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setResetTarget('security')}
                >
                  <UndoAnimatedIcon className="h-3.5 w-3.5" />
                  恢复默认
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={Boolean(pendingTab)}
        onOpenChange={(open) => !open && setPendingTab(null)}
        title="放弃未保存的设置修改？"
        description="当前标签页存在未保存的修改，切换后将丢失这些更改。"
        confirmLabel="放弃并切换"
        cancelLabel="继续编辑"
        variant="destructive"
        onConfirm={() => {
          if (tab === 'general') {
            setDraft((p) => ({ ...p, general: initialData.general }));
          } else if (tab === 'approval') {
            setDraft((p) => ({ ...p, approval: initialData.approval }));
          } else if (tab === 'notification') {
            setDraft((p) => ({ ...p, notification: initialData.notification }));
          } else if (tab === 'file') {
            setDraft((p) => ({
              ...p,
              file: initialData.file,
              data: initialData.data,
            }));
          } else if (tab === 'workbench') {
            setDraft((p) => ({ ...p, security: initialData.security }));
          }
          if (pendingTab) setTab(pendingTab);
          setPendingTab(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(resetTarget)}
        onOpenChange={(open) => !open && setResetTarget(null)}
        title="恢复该分类的默认设置？"
        description="将把当前分类的所有配置项恢复为系统默认值并记录审计日志。"
        confirmLabel="确认恢复默认"
        cancelLabel="取消"
        variant="destructive"
        onConfirm={() => {
          if (resetTarget) resetMutation.mutate(resetTarget);
        }}
      />

      <ConfirmDialog
        open={confirmPruneAudit}
        onOpenChange={setConfirmPruneAudit}
        title="清理过期审计日志？"
        description={`将永久删除超过 ${draft.security.auditRetentionDays} 天的系统与权限审计记录。`}
        confirmLabel="确认清理"
        cancelLabel="取消"
        variant="destructive"
        onConfirm={() => pruneAuditMutation.mutate()}
      />
    </div>
  );
}

export default SettingsAdminPage;
