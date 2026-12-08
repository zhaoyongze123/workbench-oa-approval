import { useMemo, useState } from 'react';
import Form from '@rjsf/shadcn';
import type { RJSFSchema } from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Search, UserCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { MemberGroupPicker } from '@/components/composite/MemberGroupPicker';
import {
  OA_RJSF_FIELDS,
  OA_RJSF_TEMPLATES,
  OA_RJSF_WIDGETS,
} from '@/components/rjsf-widgets';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { api, type DirectoryUser, type PublishedTemplate } from '@/lib/api';
import { buildStageTitleMap, formatStageTitle } from '@/lib/stage-formatter';
import { cn } from '@/lib/utils';
import {
  applyFormulasAndLinkage,
  buildVisibleSchemaAndUi,
} from '@/studio/form/linkage-engine';

interface FlowRulePreview {
  mode: 'all' | 'any' | 'sequential';
  assigneeType?: string;
  assigneeIds?: string[];
  assigneeRole?: string;
  nodeType?: 'approval' | 'handling';
}

const TEMPLATE_CATEGORIES = [
  '全部',
  '人事行政',
  '财务管理',
  '采购资产',
  '法务综合',
  '通用',
];

function hasFormContent(data: Record<string, unknown>): boolean {
  return Object.values(data).some(
    (v) => v !== undefined && v !== null && v !== '',
  );
}

export function NewApprovalPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<PublishedTemplate | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<PublishedTemplate | null>(
    null,
  );
  const [tplSearch, setTplSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('全部');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const [selectedApprovers, setSelectedApprovers] = useState<
    Record<string, string[]>
  >({});
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );

  const templatesQuery = useQuery({
    queryKey: ['templates'],
    queryFn: api.listTemplates,
  });
  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
  });

  const userMap = useMemo(
    () =>
      new Map<string, DirectoryUser>(
        (usersQuery.data?.users ?? []).map((u) => [u.id, u]),
      ),
    [usersQuery.data],
  );

  const templates = useMemo(
    () => templatesQuery.data?.templates ?? [],
    [templatesQuery.data],
  );
  const filteredTemplates = useMemo(() => {
    const q = tplSearch.trim().toLowerCase();
    return templates.filter((t) => {
      if (categoryFilter !== '全部' && t.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
      );
    });
  }, [templates, tplSearch, categoryFilter]);

  const activeTemplate = selected ?? filteredTemplates[0] ?? templates[0] ?? null;

  const stageTitleMap = useMemo(
    () => buildStageTitleMap(templates),
    [templates],
  );

  const { visibleSchema, visibleUiSchema } = useMemo(() => {
    if (!activeTemplate) {
      return { visibleSchema: {}, visibleUiSchema: {} };
    }
    const { hiddenKeys } = applyFormulasAndLinkage(
      activeTemplate.formSchema,
      formData,
    );
    const { visibleSchema: vs, visibleUiSchema: vuis } =
      buildVisibleSchemaAndUi(
        activeTemplate.formSchema,
        activeTemplate.uiSchema ?? {},
        hiddenKeys,
      );
    const props = (vs.properties ?? {}) as Record<
      string,
      { enum?: unknown[]; title?: string }
    >;
    const enrichedUi: Record<string, unknown> = { ...vuis };
    for (const [k, def] of Object.entries(props)) {
      if (Array.isArray(def?.enum)) {
        const curUi = (enrichedUi[k] ?? {}) as Record<string, unknown>;
        if (!curUi['ui:placeholder']) {
          enrichedUi[k] = {
            ...curUi,
            'ui:placeholder': `请选择${def.title ?? ''}`,
          };
        }
      }
    }
    return { visibleSchema: vs, visibleUiSchema: enrichedUi };
  }, [activeTemplate, formData]);

  const flowEntries = useMemo(
    () =>
      Object.entries(
        (activeTemplate?.flowRules ?? {}) as Record<string, FlowRulePreview>,
      ),
    [activeTemplate],
  );

  const applyTemplateSwitch = (tpl: PublishedTemplate) => {
    setSelected(tpl);
    setFormData({});
    setSelectedApprovers({});
    setIdempotencyKey(crypto.randomUUID());
    setSubmitError(null);
  };

  const handleSelectTemplate = (tpl: PublishedTemplate) => {
    if (tpl.id === activeTemplate?.id) return;
    if (hasFormContent(formData)) {
      setPendingSwitch(tpl);
      return;
    }
    applyTemplateSwitch(tpl);
  };

  const createMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) => {
      if (!activeTemplate) throw new Error('请选择审批模板');
      const hasSelfSelect = Object.keys(selectedApprovers).length > 0;
      return api.createInstance({
        templateId: activeTemplate.id,
        formData: payload,
        selectedApprovers: hasSelfSelect ? selectedApprovers : undefined,
        idempotencyKey,
      });
    },
    onSuccess: async () => {
      setIdempotencyKey(crypto.randomUUID());
      await queryClient.invalidateQueries({ queryKey: ['instances'] });
      toast.success('审批申请已提交');
      void navigate('/');
    },
    onError: (err) => setSubmitError(err.message),
  });

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold tracking-tight">发起审批</h1>

      <div className="grid gap-6 md:grid-cols-[280px_1fr]">
        <div className="space-y-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="搜索审批模板…"
              value={tplSearch}
              onChange={(e) => setTplSearch(e.target.value)}
              className="pl-8"
            />
          </div>

          <div className="flex flex-wrap gap-1">
            {TEMPLATE_CATEGORIES.map((cat) => (
              <Button
                key={cat}
                type="button"
                variant={categoryFilter === cat ? 'secondary' : 'ghost'}
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setCategoryFilter(cat)}
              >
                {cat}
              </Button>
            ))}
          </div>

          <div className="space-y-2">
            {filteredTemplates.length === 0 ? (
              <div className="rounded-lg border p-4 text-center text-xs text-muted-foreground">
                未找到匹配的审批模板
              </div>
            ) : (
              filteredTemplates.map((tpl) => {
                const isSelected = activeTemplate?.id === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    data-testid={`tpl-card-${tpl.code}`}
                    onClick={() => handleSelectTemplate(tpl)}
                    className={cn(
                      'w-full rounded-lg border p-3.5 text-left transition-colors cursor-pointer',
                      isSelected
                        ? 'border-foreground/25 bg-accent/70 shadow-2xs'
                        : 'bg-card hover:bg-muted/50',
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        <FileText className="h-4 w-4 text-muted-foreground" />
                        {tpl.name}
                      </span>
                      {tpl.category && (
                        <Badge variant="outline" className="text-[11px] font-normal">
                          {tpl.category}
                        </Badge>
                      )}
                    </div>
                    {tpl.description && (
                      <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">
                        {tpl.description}
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>{activeTemplate?.name ?? '选择审批模板'}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {submitError && (
                <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  提交审批失败：{submitError}（请检查填写内容后重试）
                </div>
              )}
              {activeTemplate ? (
                <Form
                  key={activeTemplate.versionId}
                  schema={visibleSchema as RJSFSchema}
                  uiSchema={visibleUiSchema}
                  formData={formData}
                  validator={validator}
                  widgets={OA_RJSF_WIDGETS}
                  fields={OA_RJSF_FIELDS}
                  templates={OA_RJSF_TEMPLATES}
                  onChange={(evt) => {
                    const raw = (evt.formData ?? {}) as Record<string, unknown>;
                    const { nextData } = applyFormulasAndLinkage(
                      activeTemplate.formSchema,
                      raw,
                    );
                    setFormData(nextData);
                    if (submitError) {
                      setIdempotencyKey(crypto.randomUUID());
                      setSubmitError(null);
                    }
                  }}
                  onSubmit={({ formData: submitted }) =>
                    createMutation.mutate(
                      (submitted ?? {}) as Record<string, unknown>,
                    )
                  }
                >
                  {flowEntries
                    .filter(([, r]) => r.assigneeType === 'self_select')
                    .map(([stageId]) => {
                      const picked = selectedApprovers[stageId] ?? [];
                      return (
                        <div
                          key={stageId}
                          className="mb-4 space-y-2 rounded-lg border bg-muted/20 p-3 text-xs"
                        >
                          <div className="font-medium text-foreground">
                            自选审批人（{formatStageTitle(stageId, stageTitleMap)}）
                          </div>
                          <MemberGroupPicker
                            mode="users-only"
                            users={usersQuery.data?.users ?? []}
                            selectedUserIds={picked}
                            onChangeUsers={(ids) =>
                              setSelectedApprovers((prev) => ({
                                ...prev,
                                [stageId]: ids,
                              }))
                            }
                            searchPlaceholder="搜索审批人…"
                          />
                        </div>
                      );
                    })}
                  <div className="pt-2">
                    <Button
                      type="submit"
                      data-testid="submit-approval-btn"
                      disabled={createMutation.isPending}
                    >
                      {createMutation.isPending ? '提交中…' : '提交审批'}
                    </Button>
                  </div>
                </Form>
              ) : (
                <p className="text-sm text-muted-foreground">暂无可用模板</p>
              )}
            </CardContent>
          </Card>

          {activeTemplate && flowEntries.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <UserCheck className="h-4 w-4 text-muted-foreground" />
                  审批流程预览
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="relative pl-5 space-y-3 before:absolute before:left-1.5 before:top-2 before:bottom-2 before:w-px before:bg-border">
                  {flowEntries.map(([stageId, rule], idx) => {
                    const approverLabel =
                      rule.assigneeType === 'manager'
                        ? '直属主管'
                        : rule.assigneeType === 'multi_manager'
                          ? '多级主管'
                          : rule.assigneeType === 'dept_head'
                            ? '部门负责人'
                            : rule.assigneeType === 'form_user'
                              ? '表单内联系人'
                              : rule.assigneeType === 'self_select'
                                ? '发起人自选'
                                : rule.assigneeType === 'role'
                                  ? `角色：${rule.assigneeRole ?? '未指定'}`
                                  : (rule.assigneeIds ?? [])
                                      .map((id) => userMap.get(id)?.displayName ?? id)
                                      .join('、') || '指定成员';
                    const modeLabel =
                      rule.mode === 'all'
                        ? '会签'
                        : rule.mode === 'sequential'
                          ? '依次审批'
                          : '或签';
                    return (
                      <div key={stageId} className="relative flex items-center justify-between gap-2 text-sm">
                        <span className="absolute -left-5 top-1.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-foreground/70" />
                        <div className="min-w-0">
                          <span className="font-medium">
                            第 {idx + 1} 级 · {formatStageTitle(stageId, stageTitleMap)}
                          </span>
                          <Separator orientation="vertical" className="mx-2 inline-block h-3" />
                          <span className="text-xs text-muted-foreground">
                            {approverLabel}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          {rule.nodeType === 'handling' && (
                            <Badge variant="secondary" className="shrink-0 text-[11px]">
                              办理
                            </Badge>
                          )}
                          <Badge variant="outline" className="shrink-0 text-[11px]">
                            {modeLabel}
                          </Badge>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingSwitch)}
        onOpenChange={(open) => !open && setPendingSwitch(null)}
        title="切换审批模板"
        description="当前表单已填写内容，切换模板将清空已填数据，确认继续吗？"
        confirmLabel="确认切换"
        onConfirm={() => {
          if (pendingSwitch) applyTemplateSwitch(pendingSwitch);
          setPendingSwitch(null);
        }}
      />
    </div>
  );
}
