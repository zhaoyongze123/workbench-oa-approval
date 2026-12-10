import { useDirtyNavigation } from '@/lib/view-state';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  History,
  Rocket,
  RotateCcw,
  Save,
  Settings2,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { Textarea } from '@/components/ui/textarea';
import {
  api,
  ApiError,
  type AdminTemplate,
  type TemplateVersionSummary,
} from '@/lib/api';
import { schemaToControls } from '@/studio/form/control-catalog';
import { validateFormDesign } from '@/studio/form/form-validator';
import { validateWorkflowDesign } from '@/studio/workflow/workflow-validator';
import { FormStudio } from '@/studio/form/FormStudio';

const WorkflowStudio = lazy(() => import('@/studio/workflow/WorkflowStudio'));

const CATEGORY_OPTIONS = [
  '考勤休假',
  '财务费控',
  '采购资产',
  '法务合同',
  '人事行政',
  '通用审批',
];

export function TemplateStudioPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [reloadEpoch, setReloadEpoch] = useState(0);

  const templatesQuery = useQuery({
    queryKey: ['admin-templates'],
    queryFn: api.listAdminTemplates,
  });

  const template =
    (templatesQuery.data?.templates ?? []).find((t) => t.id === id) ?? null;

  if (templatesQuery.isLoading) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        正在加载模板工作台...
      </div>
    );
  }

  if (!template) {
    return (
      <div className="mx-auto max-w-xl space-y-4 p-10 text-center">
        <p className="text-sm text-muted-foreground">未找到该审批模板</p>
        <Button variant="outline" onClick={() => void navigate('/templates')}>
          返回模板列表
        </Button>
      </div>
    );
  }

  const reloadLatestTemplate = async () => {
    const latest = await queryClient.fetchQuery({
      queryKey: ['admin-templates'],
      queryFn: api.listAdminTemplates,
      staleTime: 0,
    });
    if (!latest.templates.some((item) => item.id === template.id)) {
      throw new Error('模板已不存在或无权查看');
    }
    setReloadEpoch((epoch) => epoch + 1);
  };

  return (
    <TemplateStudioEditor
      key={`${template.id}:${reloadEpoch}`}
      template={template}
      onReloadLatest={reloadLatestTemplate}
    />
  );
}

function TemplateStudioEditor({
  template,
  onReloadLatest,
}: {
  template: AdminTemplate;
  onReloadLatest: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'form' | 'flow' | 'settings' | 'versions'>('form');
  const [draftLockVersion, setDraftLockVersion] = useState(
    () => template.lockVersion,
  );
  const [name, setName] = useState(() => template.name);
  const [code] = useState(() => template.code);
  const [category, setCategory] = useState(() => template.category || '通用审批');
  const [description, setDescription] = useState(() => template.description || '');
  const [formSchema, setFormSchema] = useState<Record<string, unknown>>(
    () => template.formSchema ?? { type: 'object', properties: {} },
  );
  const [uiSchema, setUiSchema] = useState<Record<string, unknown>>(
    () => template.uiSchema ?? {},
  );
  const [flowConfig, setFlowConfig] = useState<AdminTemplate['flowConfig']>(
    () => template.flowConfig,
  );
  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    JSON.stringify({
      name: template.name,
      category: template.category || '通用审批',
      description: template.description || '',
      formSchema: template.formSchema ?? { type: 'object', properties: {} },
      uiSchema: template.uiSchema ?? {},
      flowConfig: template.flowConfig,
    }),
  );
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [snapshotVersion, setSnapshotVersion] =
    useState<TemplateVersionSummary | null>(null);
  const [pendingRestoreVersion, setPendingRestoreVersion] =
    useState<TemplateVersionSummary | null>(null);
  const [versionConflict, setVersionConflict] = useState(false);
  const [confirmReloadConflict, setConfirmReloadConflict] = useState(false);
  const [isReloadingLatest, setIsReloadingLatest] = useState(false);

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        name,
        category,
        description,
        formSchema,
        uiSchema,
        flowConfig,
      }),
    [name, category, description, formSchema, uiSchema, flowConfig],
  );
  const isDirty = currentSnapshot !== savedSnapshot;
  useDirtyNavigation(isDirty);
  const [validationIssues, setValidationIssues] = useState<Array<{
    scope: 'form' | 'flow';
    message: string;
  }> | null>(null);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  const fieldCount = Object.keys(
    (formSchema?.properties ?? {}) as Record<string, unknown>,
  ).length;
  const nodeCount =
    flowConfig && 'nodes' in flowConfig && Array.isArray(flowConfig.nodes)
      ? flowConfig.nodes.length
      : flowConfig && 'stages' in flowConfig && Array.isArray(flowConfig.stages)
        ? flowConfig.stages.length
        : 0;

  const versionsQuery = useQuery({
    queryKey: ['template-versions', template.id],
    queryFn: () => api.listTemplateVersions(template.id),
    enabled: tab === 'versions',
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!code.trim() || !name.trim()) {
        throw new Error('模板名称与编码不能为空');
      }
      return api.saveTemplate({
        templateId: template.id,
        expectedLockVersion: draftLockVersion,
        code: code.trim(),
        name: name.trim(),
        description: description.trim(),
        category,
        formSchema,
        uiSchema,
        flowDefinition: flowConfig,
      });
    },
    onSuccess: async (saved) => {
      setDraftLockVersion(saved.lockVersion);
      setVersionConflict(false);
      setSavedSnapshot(currentSnapshot);
      toast.success('草稿已保存');
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        setVersionConflict(true);
        toast.error(
          '保存草稿失败：模板已被其他人更新，当前修改已保留；请加载最新版本后重做。',
        );
        return;
      }
      toast.error(err instanceof Error ? err.message : '保存失败');
    },
  });

  const publishMutation = useMutation({
    mutationFn: async () => {
      const saved = await saveMutation.mutateAsync();
      return api.publishTemplate(saved.id, saved.lockVersion);
    },
    onSuccess: async (res) => {
      setConfirmPublish(false);
      setDraftLockVersion(res.templateLockVersion);
      setSavedSnapshot(currentSnapshot);
      toast.success(`已发布新版本 v${res.versionNo}`);
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
      await queryClient.invalidateQueries({ queryKey: ['templates'] });
      await queryClient.invalidateQueries({
        queryKey: ['template-versions', template.id],
      });
    },
    onError: (err) => {
      setConfirmPublish(false);
      if (err instanceof ApiError && err.status === 409) {
        setVersionConflict(true);
      }
      toast.error(err instanceof Error ? err.message : '发布失败');
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (version: TemplateVersionSummary) =>
      api.restoreTemplateVersion(
        template.id,
        version.id,
        draftLockVersion,
        version.canRestoreFullDesign ? 'full' : 'form-only',
      ),
    onSuccess: async (updated, version) => {
      setDraftLockVersion(updated.lockVersion);
      setVersionConflict(false);
      setName(updated.name);
      setCategory(updated.category);
      setDescription(updated.description);
      const nextForm = updated.formSchema ?? { type: 'object', properties: {} };
      const nextUi = updated.uiSchema ?? {};
      const nextFlow = updated.flowConfig;
      setFormSchema(nextForm);
      setUiSchema(nextUi);
      setFlowConfig(nextFlow);
      setSavedSnapshot(
        JSON.stringify({
          name: updated.name,
          category: updated.category,
          description: updated.description,
          formSchema: nextForm,
          uiSchema: nextUi,
          flowConfig: nextFlow,
        }),
      );
      setPendingRestoreVersion(null);
      toast.success(
        version.canRestoreFullDesign
          ? `已将 v${version.versionNo} 的完整设计恢复为草稿；当前生效发起范围保持不变。`
          : `已仅恢复 v${version.versionNo} 的表单与布局；流程、模板信息和当前生效发起范围保持不变。`,
      );
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
    },
    onError: (err) => {
      setPendingRestoreVersion(null);
      if (err instanceof ApiError && err.status === 409) {
        setVersionConflict(true);
        toast.error('恢复版本失败：模板已被其他人更新；请加载最新版本后重试。');
        return;
      }
      toast.error(err instanceof Error ? err.message : '恢复版本失败');
    },
  });

  const runFullValidation = () => {
    const { controls } = schemaToControls(formSchema, uiSchema);
    const formIssues = validateFormDesign(controls).map((i) => ({
      scope: 'form' as const,
      message: i.message,
    }));
    const flowIssues = validateWorkflowDesign(flowConfig, formSchema).map((i) => ({
      scope: 'flow' as const,
      message: i.message,
    }));
    return [...formIssues, ...flowIssues];
  };

  const handleValidateOnly = () => {
    const issues = runFullValidation();
    if (issues.length === 0) {
      toast.success('表单与流程配置校验通过');
      return;
    }
    setValidationIssues(issues);
  };

  const handleRequestPublish = () => {
    const issues = runFullValidation();
    if (issues.length > 0) {
      setValidationIssues(issues);
      return;
    }
    setConfirmPublish(true);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && !e.isComposing && !e.repeat && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!saveMutation.isPending && !publishMutation.isPending) {
          saveMutation.mutate();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveMutation, publishMutation.isPending]);
  const handleBack = () => {
    if (isDirty) {
      setConfirmLeave(true);
      return;
    }
    void navigate('/templates');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="gap-1.5"
            onClick={handleBack}
          >
            <ArrowLeft data-oa-icon-motion="back" className="h-4 w-4" />
            返回
          </Button>
          <div className="flex items-center gap-2">
            <h1 className="text-base font-semibold">{name || template.name}</h1>
            <Badge variant="outline" className="font-normal">
              {category}
            </Badge>
            <Badge variant={template.latestVersionNo > 0 ? 'secondary' : 'outline'}>
              {template.latestVersionNo > 0
                ? `v${template.latestVersionNo}`
                : '未发布'}
            </Badge>
            {isDirty && (
              <Badge variant="outline" className="text-[11px] text-muted-foreground">
                未保存
              </Badge>
            )}
          </div>
        </div>

        <Tabs
          value={tab}
          onValueChange={(v) =>
            setTab(v as 'form' | 'flow' | 'settings' | 'versions')
          }
        >
          <TabsList>
            <TabsTrigger value="form">1. 表单设计</TabsTrigger>
            <TabsTrigger value="flow">2. 流程设计</TabsTrigger>
            <TabsTrigger value="settings">3. 高级设置</TabsTrigger>
            <TabsTrigger value="versions">版本历史</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={handleValidateOnly}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            校验配置
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            data-testid="save-draft-btn"
            disabled={saveMutation.isPending || publishMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            <Save className="h-3.5 w-3.5" />
            保存草稿
          </Button>
          <Button
            type="button"
            size="sm"
            className="gap-1.5"
            disabled={saveMutation.isPending || publishMutation.isPending}
            onClick={handleRequestPublish}
          >
            <Rocket className="h-3.5 w-3.5" />
            发布版本
          </Button>
        </div>
      </header>

      {versionConflict && (
        <div
          className="flex items-center justify-between gap-3 border-b border-destructive/30 bg-destructive/5 px-4 py-2 text-sm"
          role="alert"
        >
          <span>
            模板已被其他人更新。当前本地修改仍保留；加载最新版本会放弃这些未保存修改。
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirmReloadConflict(true)}
          >
            加载最新版本
          </Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
        <Tabs
          value={tab}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <TabsContent
            value="form"
            className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden"
          >
            <FormStudio
              formSchema={formSchema}
              uiSchema={uiSchema}
              flowConfig={flowConfig}
              onChange={({ formSchema: nextForm, uiSchema: nextUi }) => {
                setFormSchema(nextForm);
                setUiSchema(nextUi);
              }}
            />
          </TabsContent>

          <TabsContent
            value="flow"
            className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden"
          >
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
                  正在加载流程设计器...
                </div>
              }
            >
              <WorkflowStudio
                key={template.id}
                flowConfig={flowConfig}
                formSchema={formSchema}
                onChange={(nextFlow) => setFlowConfig(nextFlow)}
              />
            </Suspense>
          </TabsContent>

          <TabsContent
            value="settings"
            className="mt-0 min-h-0 flex-1 overflow-y-auto data-[state=inactive]:hidden"
          >
            <div className="mx-auto max-w-xl py-6">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Settings2 className="h-4 w-4" />
                    模板基础信息
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">模板名称</label>
                    <Input
                      data-testid="tpl-name-input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">所属分类</label>
                    <Select value={category} onValueChange={setCategory}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CATEGORY_OPTIONS.map((c) => (
                          <SelectItem key={c} value={c}>
                            {c}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">模板说明</label>
                    <Textarea
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </div>
                  <details className="rounded-md border bg-muted/20 px-3 py-2 text-xs">
                    <summary className="cursor-pointer font-medium text-muted-foreground">
                      开发者信息
                    </summary>
                    <div className="mt-2 space-y-1.5">
                      <label className="text-xs font-medium">模板编码</label>
                      <Input value={code} disabled />
                    </div>
                  </details>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent
            value="versions"
            className="mt-0 min-h-0 flex-1 overflow-y-auto data-[state=inactive]:hidden"
          >
            <div className="mx-auto max-w-3xl py-6">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <History className="h-4 w-4" />
                    已发布版本
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>版本号</TableHead>
                        <TableHead>字段数</TableHead>
                        <TableHead>节点数</TableHead>
                        <TableHead>发布时间</TableHead>
                        <TableHead className="text-right">操作</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(versionsQuery.data?.versions ?? []).map((v) => (
                        <TableRow key={v.id}>
                          <TableCell className="font-medium">
                            v{v.versionNo}
                          </TableCell>
                          <TableCell>{v.fieldCount}</TableCell>
                          <TableCell>{v.stageCount}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {new Date(v.publishedAt).toLocaleString()}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                data-testid={`view-snapshot-${v.versionNo}`}
                                onClick={() => setSnapshotVersion(v)}
                              >
                                <Eye className="h-3.5 w-3.5" />
                                查看快照
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                data-testid={`restore-version-${v.versionNo}`}
                                onClick={() => setPendingRestoreVersion(v)}
                              >
                                <RotateCcw data-oa-icon-motion="undo" className="h-3.5 w-3.5" />
                                {v.canRestoreFullDesign ? '恢复完整设计' : '仅恢复表单'}
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                      {(versionsQuery.data?.versions ?? []).length === 0 && (
                        <TableRow>
                          <TableCell
                            colSpan={5}
                            className="py-6 text-center text-xs text-muted-foreground"
                          >
                            暂无已发布版本
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      </div>

      <ConfirmDialog
        open={confirmReloadConflict}
        onOpenChange={setConfirmReloadConflict}
        title="加载最新模板版本？"
        description="重新加载会丢弃当前未保存的修改，并以服务器上的最新草稿继续编辑。"
        confirmLabel="加载最新版本"
        cancelLabel="继续保留本地修改"
        variant="destructive"
        loading={isReloadingLatest}
        onConfirm={async () => {
          setIsReloadingLatest(true);
          try {
            await onReloadLatest();
            setConfirmReloadConflict(false);
            setVersionConflict(false);
          } catch (error) {
            toast.error(
              `加载最新草稿失败：${error instanceof Error ? error.message : '请求失败'}；当前本地修改已保留。`,
            );
          } finally {
            setIsReloadingLatest(false);
          }
        }}
      />

      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        title="放弃未保存的修改？"
        description="当前模板存在未保存的表单或流程修改，离开后将丢失这些更改。"
        confirmLabel="确认离开"
        cancelLabel="继续编辑"
        variant="destructive"
        onConfirm={() => {
          setConfirmLeave(false);
          void navigate('/templates');
        }}
      />

      <ConfirmDialog
        open={confirmPublish}
        onOpenChange={setConfirmPublish}
        title="确认发布新版本？"
        description={`将基于当前配置（${fieldCount} 个表单字段、${nodeCount} 个流程节点）发布新版本并立即对可见员工生效。`}
        confirmLabel="确认发布"
        loading={publishMutation.isPending}
        onConfirm={() => publishMutation.mutate()}
      />

      <ConfirmDialog
        open={Boolean(pendingRestoreVersion)}
        onOpenChange={(open) => !open && setPendingRestoreVersion(null)}
        title={`确认将 v${pendingRestoreVersion?.versionNo ?? ''} 恢复为当前草稿？`}
        description={
          pendingRestoreVersion?.canRestoreFullDesign
            ? '将恢复该版本的模板信息、表单、布局和流程为当前草稿。当前生效的发起范围保持不变；恢复后可继续编辑或重新发布。'
            : '该历史版本没有完整的流程设计快照。本操作只恢复表单和布局，保留当前草稿流程、模板信息及当前生效的发起范围。'
        }
        confirmLabel={pendingRestoreVersion?.canRestoreFullDesign ? '确认恢复完整设计' : '确认仅恢复表单'}
        loading={restoreMutation.isPending}
        onConfirm={() => {
          if (pendingRestoreVersion) {
            restoreMutation.mutate(pendingRestoreVersion);
          }
        }}
      />

      <Dialog
        open={Boolean(validationIssues)}
        onOpenChange={(open) => !open && setValidationIssues(null)}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              配置校验未通过（{validationIssues?.length ?? 0} 项待修正）
            </DialogTitle>
          </DialogHeader>
          <div className="max-h-72 space-y-2 overflow-y-auto">
            {validationIssues?.map((issue, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-3 rounded-md border bg-muted/20 px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Badge
                    variant={issue.scope === 'form' ? 'secondary' : 'outline'}
                    className="shrink-0 text-[10px]"
                  >
                    {issue.scope === 'form' ? '表单' : '流程'}
                  </Badge>
                  <span className="text-foreground">{issue.message}</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 shrink-0 px-2 text-xs"
                  onClick={() => {
                    setTab(issue.scope === 'form' ? 'form' : 'flow');
                    setValidationIssues(null);
                  }}
                >
                  去定位
                </Button>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(snapshotVersion)}
        onOpenChange={(open) => !open && setSnapshotVersion(null)}
      >
        <DialogContent className="max-w-lg p-6 space-y-4">
          <DialogHeader className="pr-6">
            <DialogTitle>
              版本快照 v{snapshotVersion?.versionNo ?? ''}
            </DialogTitle>
          </DialogHeader>
          {snapshotVersion && (
            <div className="space-y-4 text-sm">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  发布时间：
                  {new Date(snapshotVersion.publishedAt).toLocaleString('zh-CN')}
                </span>
                <span>
                  {snapshotVersion.fieldCount} 个字段 ·{' '}
                  {snapshotVersion.stageCount} 个流程节点
                </span>
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-foreground">
                  表单字段列表
                </div>
                <div className="max-h-60 space-y-1 overflow-y-auto rounded-md border p-2.5">
                  {Object.entries(
                    (snapshotVersion.formSchema?.properties ?? {}) as Record<
                      string,
                      { title?: string; type?: string }
                    >,
                  ).map(([key, prop]) => (
                    <div
                      key={key}
                      className="flex items-center justify-between rounded bg-muted/30 px-2.5 py-1.5 text-xs"
                    >
                      <span className="font-medium">
                        {prop.title || key}
                      </span>
                      <span className="text-muted-foreground">
                        {prop.type || 'string'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default TemplateStudioPage;
