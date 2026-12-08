import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, RotateCcw, Save } from 'lucide-react';
import { toast } from 'sonner';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AdminAttachmentManager } from '@/components/files/AdminAttachmentManager';
import { api, type SystemSettingsBundle } from '@/lib/api';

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
      <div className="p-8 text-center text-sm text-muted-foreground">
        正在加载系统设置...
      </div>
    );
  }

  return (
    <SettingsAdminEditor
      initial={settingsQuery.data}
      statusData={statusQuery.data}
    />
  );
}

function SettingsAdminEditor({
  initial,
  statusData,
}: {
  initial: SystemSettingsBundle;
  statusData?: Awaited<ReturnType<typeof api.getSystemStatus>>;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('general');
  const [savedSnapshot, setSavedSnapshot] = useState<SystemSettingsBundle>(initial);
  const [draft, setDraft] = useState<SystemSettingsBundle>(initial);
  const [pendingTab, setPendingTab] = useState<string | null>(null);

  const isCategoryDirty = (category: keyof SystemSettingsBundle) =>
    JSON.stringify(draft[category]) !== JSON.stringify(savedSnapshot[category]);

  const currentTabDirty =
    tab === 'general' || tab === 'approval' || tab === 'notification' || tab === 'file'
      ? isCategoryDirty(tab)
      : false;

  const handleTabChange = (nextTab: string) => {
    if (currentTabDirty) {
      setPendingTab(nextTab);
      return;
    }
    setTab(nextTab);
  };

  const resetCategory = (category: keyof SystemSettingsBundle) => {
    setDraft((prev) => ({
      ...prev,
      [category]: savedSnapshot[category],
    }));
  };

  const saveMutation = useMutation({
    mutationFn: ({
      category,
      patch,
    }: {
      category: keyof SystemSettingsBundle;
      patch: Record<string, unknown>;
    }) => api.updateSettingsCategory(category, patch),
    onSuccess: async (updated) => {
      setSavedSnapshot(updated);
      setDraft(updated);
      toast.success('设置已保存');
      await queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '保存设置失败');
    },
  });

  const backupMutation = useMutation({
    mutationFn: api.backupDatabase,
    onSuccess: async (res) => {
      toast.success(`备份完成：${res.filename}`);
      await queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '数据库备份失败');
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-semibold tracking-tight">系统设置</h1>
          {currentTabDirty && (
            <Badge variant="secondary" className="text-[11px]">
              有未保存修改
            </Badge>
          )}
        </div>
        {currentTabDirty && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1 text-xs text-muted-foreground"
            onClick={() => resetCategory(tab as keyof SystemSettingsBundle)}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            撤销修改
          </Button>
        )}
      </div>

      <Tabs value={tab} onValueChange={handleTabChange}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="general">通用设置</TabsTrigger>
          <TabsTrigger value="approval">审批规则</TabsTrigger>
          <TabsTrigger value="notification">通知催办</TabsTrigger>
          <TabsTrigger value="file">附件与数据</TabsTrigger>
          <TabsTrigger value="workbench">Workbench 与状态</TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-semibold">基础配置</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="space-y-1.5">
                <label className="text-xs font-medium">应用名称</label>
                <Input
                  value={draft.general.appName}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      general: { ...p.general, appName: e.target.value },
                    }))
                  }
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium">默认语言</label>
                  <Select
                    value={draft.general.locale}
                    onValueChange={(v) =>
                      setDraft((p) => ({
                        ...p,
                        general: { ...p.general, locale: v },
                      }))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="zh-CN">简体中文 (zh-CN)</SelectItem>
                      <SelectItem value="en-US">English (en-US)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium">系统时区</label>
                  <Input
                    value={draft.general.timezone}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        general: { ...p.general, timezone: e.target.value },
                      }))
                    }
                  />
                </div>
              </div>
              <Button
                size="sm"
                className="gap-1.5"
                disabled={saveMutation.isPending}
                onClick={() =>
                  saveMutation.mutate({
                    category: 'general',
                    patch: draft.general,
                  })
                }
              >
                <Save className="h-3.5 w-3.5" />
                保存通用设置
              </Button>
            </CardContent>
          </Card>
          <AdminAttachmentManager />
        </TabsContent>

        <TabsContent value="approval" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-semibold">默认审批策略</CardTitle>
              <p className="text-xs text-muted-foreground">
                新建模板的默认规则，不影响已发布模板与运行中实例。
              </p>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="space-y-1.5">
                <label className="text-xs font-medium">默认审批人为空策略</label>
                <Select
                  value={draft.approval.defaultEmptyPolicy}
                  onValueChange={(v) =>
                    setDraft((p) => ({
                      ...p,
                      approval: {
                        ...p.approval,
                        defaultEmptyPolicy: v as 'admin' | 'auto_pass',
                      },
                    }))
                  }
                >
                  <SelectTrigger className="w-60">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="admin">转交管理员处理</SelectItem>
                    <SelectItem value="auto_pass">自动通过</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="set-allow-withdraw"
                  checked={draft.approval.allowWithdraw}
                  onCheckedChange={(checked) =>
                    setDraft((p) => ({
                      ...p,
                      approval: {
                        ...p.approval,
                        allowWithdraw: Boolean(checked),
                      },
                    }))
                  }
                />
                <label htmlFor="set-allow-withdraw" className="cursor-pointer text-xs">
                  允许发起人撤回审批中的单据
                </label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="set-require-reject"
                  checked={draft.approval.requireRejectComment}
                  onCheckedChange={(checked) =>
                    setDraft((p) => ({
                      ...p,
                      approval: {
                        ...p.approval,
                        requireRejectComment: Boolean(checked),
                      },
                    }))
                  }
                />
                <label htmlFor="set-require-reject" className="cursor-pointer text-xs">
                  驳回时强制要求填写驳回原因
                </label>
              </div>
              <Button
                size="sm"
                className="gap-1.5"
                disabled={saveMutation.isPending}
                onClick={() =>
                  saveMutation.mutate({
                    category: 'approval',
                    patch: draft.approval,
                  })
                }
              >
                <Save className="h-3.5 w-3.5" />
                保存审批规则
              </Button>
            </CardContent>
          </Card>
          <AdminAttachmentManager />
        </TabsContent>

        <TabsContent value="notification" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-semibold">通知与定时催办</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="set-reminder-enabled"
                  checked={draft.notification.reminderEnabled}
                  onCheckedChange={(checked) =>
                    setDraft((p) => ({
                      ...p,
                      notification: {
                        ...p.notification,
                        reminderEnabled: Boolean(checked),
                      },
                    }))
                  }
                />
                <label htmlFor="set-reminder-enabled" className="cursor-pointer text-xs">
                  开启待办超时自动催办（Cron 巡检）
                </label>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium">重复催办冷却时间（小时）</label>
                <Input
                  type="number"
                  min={1}
                  className="w-40"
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
              <Button
                size="sm"
                className="gap-1.5"
                disabled={saveMutation.isPending}
                onClick={() =>
                  saveMutation.mutate({
                    category: 'notification',
                    patch: draft.notification,
                  })
                }
              >
                <Save className="h-3.5 w-3.5" />
                保存通知设置
              </Button>
            </CardContent>
          </Card>
          <AdminAttachmentManager />
        </TabsContent>

        <TabsContent value="file" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-semibold">附件限制与数据备份</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-3">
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
                  <label className="text-xs font-medium">孤儿附件保留 (小时)</label>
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
                <Button
                  size="sm"
                  className="gap-1.5"
                  disabled={saveMutation.isPending}
                  onClick={() =>
                    saveMutation.mutate({
                      category: 'file',
                      patch: draft.file,
                    })
                  }
                >
                  <Save className="h-3.5 w-3.5" />
                  保存文件策略
                </Button>
                <Button
                  type="button"
                  variant="outline"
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
            </CardContent>
          </Card>
          <AdminAttachmentManager />
        </TabsContent>

        <TabsContent value="workbench" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-semibold">
                Workbench 集成与系统运行状态
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {statusData ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-md border p-3 space-y-1">
                    <div className="text-muted-foreground">服务健康状态</div>
                    <div className="flex items-center gap-2 font-medium">
                      <Badge>{statusData.status}</Badge>
                      <span>v{statusData.version} · {statusData.nodeVersion}</span>
                    </div>
                  </div>
                  <div className="rounded-md border p-3 space-y-1">
                    <div className="text-muted-foreground">Workbench 应用配置</div>
                    <div className="font-medium">
                      App ID: {statusData.workbench.applicationId} · Scopes:{' '}
                      {statusData.workbench.registeredScopes.join(', ')}
                    </div>
                  </div>
                  <div className="rounded-md border p-3 space-y-1">
                    <div className="text-muted-foreground">核心数据规模</div>
                    <div className="font-medium tabular-nums">
                      用户 {statusData.counts.users} · 模板 {statusData.counts.templates} · 审批单 {statusData.counts.instances} · 附件 {statusData.counts.attachments}
                    </div>
                  </div>
                  <div className="rounded-md border p-3 space-y-1">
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
          <AdminAttachmentManager />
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
          if (
            tab === 'general' ||
            tab === 'approval' ||
            tab === 'notification' ||
            tab === 'file'
          ) {
            resetCategory(tab);
          }
          if (pendingTab) setTab(pendingTab);
          setPendingTab(null);
        }}
      />
    </div>
  );
}

export default SettingsAdminPage;
