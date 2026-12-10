import { useDirtyNavigation } from '@/lib/view-state';
import { useDraftWriter } from '@/lib/draft-writer';
import { useEffect, useMemo, useState } from 'react';
import Form from '@rjsf/shadcn';
import type { RJSFSchema } from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Heart, Loader2, RotateCcw, Search, Trash2, UserCheck } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PresenceSlide, SegmentedFilter } from '@/components/motion/MotionPrimitives';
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
import { api, type DirectoryUser, type PublishedTemplate, type PersonalPreferencesSnapshot } from '@/lib/api';
import { MOTION_DURATION, MOTION_EASE, MOTION_SPRING, getStaggerDelay } from '@/lib/motion';
import { buildStageTitleMap, formatStageTitle } from '@/lib/stage-formatter';
import { cn } from '@/lib/utils';
import {
  applyFormulasAndLinkage,
  buildRuntimeSchemaAndUi,
} from '@/studio/form/linkage-engine';

interface FlowRulePreview {
  mode: 'all' | 'any' | 'sequential';
  assigneeType?: string;
  assigneeIds?: string[];
  assigneeRole?: string;
  nodeType?: 'approval' | 'handling';
}

const TEMPLATE_CATEGORY_OPTIONS = [
  { value: '全部', label: '全部' },
  { value: '人事行政', label: '人事行政' },
  { value: '财务管理', label: '财务管理' },
  { value: '采购资产', label: '采购资产' },
  { value: '法务综合', label: '法务综合' },
  { value: '通用', label: '通用' },
];

function hasFormContent(data: Record<string, unknown>): boolean {
  return Object.values(data).some(
    (v) => v !== undefined && v !== null && v !== '',
  );
}

function computeInitialFormData(
  formSchema: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const props = (formSchema?.properties ?? {}) as Record<
    string,
    { format?: string; 'x-oa'?: { defaultToday?: boolean } }
  >;
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const today = `${yyyy}-${mm}-${dd}`;

  const out: Record<string, unknown> = {};
  for (const [k, prop] of Object.entries(props)) {
    if (prop?.format === 'date' && prop?.['x-oa']?.defaultToday === true) {
      out[k] = today;
    }
  }
  return out;
}

export function NewApprovalPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const relaunchFromId = searchParams.get('relaunchFrom');
  const queryClient = useQueryClient();
  const draftWriter = useDraftWriter();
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
  const [dismissedDraftKeys, setDismissedDraftKeys] = useState<Record<string, boolean>>({});
  const [hasUserEdited, setHasUserEdited] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [debouncedPreviewInput, setDebouncedPreviewInput] = useState<{
    templateId: string;
    formData: Record<string, unknown>;
    selectedApprovers: Record<string, string[]>;
  } | null>(null);

  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
  const currentUserId = meQuery.data?.user.localUserId ?? 'anonymous';
  const templatesQuery = useQuery({
    queryKey: ['templates'],
    queryFn: api.listTemplates,
  });
  const preferencesQuery = useQuery({
    queryKey: ['me-preferences', currentUserId],
    queryFn: api.getPersonalPreferences,
    enabled: currentUserId !== 'anonymous',
  });
  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
  });
  const relaunchQuery = useQuery({
    queryKey: ['relaunch-instance', relaunchFromId],
    queryFn: () => api.getInstance(relaunchFromId!),
    enabled: Boolean(relaunchFromId),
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
  const favoriteMutation = useMutation({
    mutationFn: (favoriteTemplateIds: string[]) => {
      const current = preferencesQuery.data?.preferences;
      if (!current) throw new Error('个人偏好尚未加载');
      return api.patchPersonalPreferences({ expectedDigest: preferencesQuery.data!.preferencesDigest, patch: { favoriteTemplateIds } });
    },
    onSuccess: async (saved) => {
      if (queryClient.getQueryData<{ user: { localUserId: string } }>(['me'])?.user.localUserId === currentUserId) {
        queryClient.setQueryData<PersonalPreferencesSnapshot>(['me-preferences', currentUserId], old => old ? { ...old, ...saved } : old);
      }
      await queryClient.invalidateQueries({ queryKey: ['me-preferences', currentUserId] });
      toast.success('模板收藏已更新');
    },
    onError: async (error) => {
      toast.error(`更新模板收藏失败：${error.message}，正在核对最新状态`);
      await queryClient.invalidateQueries({ queryKey: ['me-preferences', currentUserId] });
    },
  });

  // Pending variables are a reversible projection, not an authoritative cache write.
  const favoriteIds = favoriteMutation.isPending
    ? favoriteMutation.variables ?? preferencesQuery.data?.preferences.favoriteTemplateIds
    : preferencesQuery.data?.preferences.favoriteTemplateIds;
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
    }).sort((a, b) => {
      return Number(Boolean(favoriteIds?.includes(b.id))) - Number(Boolean(favoriteIds?.includes(a.id)));
    });
  }, [templates, tplSearch, categoryFilter, favoriteIds]);

  const relaunchTemplate = useMemo(() => {
    if (!relaunchFromId || !relaunchQuery.data) return null;
    return (
      templates.find((t) => t.id === relaunchQuery.data.instance.templateId) ??
      null
    );
  }, [relaunchFromId, relaunchQuery.data, templates]);

  const activeTemplate =
    selected ?? (relaunchFromId && !hasUserEdited ? relaunchTemplate : filteredTemplates[0] ?? templates[0] ?? null);
  const templateUnavailable = Boolean(activeTemplate && templatesQuery.isSuccess && !templates.some(t => t.id === activeTemplate.id && t.versionId === activeTemplate.versionId));

  const defaultTodayData = useMemo(
    () => computeInitialFormData(activeTemplate?.formSchema),
    [activeTemplate],
  );

  const effectiveFormData = useMemo(() => {
    if (!hasUserEdited && relaunchFromId && relaunchQuery.data?.instance.formData) {
      return { ...defaultTodayData, ...relaunchQuery.data.instance.formData };
    }
    return { ...defaultTodayData, ...formData };
  }, [hasUserEdited, relaunchFromId, relaunchQuery.data, formData, defaultTodayData]);

  const stageTitleMap = useMemo(
    () => buildStageTitleMap(templates),
    [templates],
  );

  const { visibleSchema, visibleUiSchema } = useMemo(() => {
    if (!activeTemplate) {
      return { visibleSchema: {}, visibleUiSchema: {} };
    }
    return buildRuntimeSchemaAndUi(
      activeTemplate.formSchema,
      activeTemplate.uiSchema ?? {},
      effectiveFormData,
    );
  }, [activeTemplate, effectiveFormData]);

  const flowEntries = useMemo(
    () =>
      Object.entries(
        (activeTemplate?.flowRules ?? {}) as Record<string, FlowRulePreview>,
      ),
    [activeTemplate],
  );

  const draftKey = activeTemplate && currentUserId !== 'anonymous'
    ? `oa_draft_${currentUserId}_${activeTemplate.id}`
    : null;

  const draftBanner = useMemo(() => {
    if (!draftKey || relaunchFromId || dismissedDraftKeys[draftKey]) {
      return null;
    }
    if (hasFormContent(formData)) return null;
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as {
        savedAt?: string;
        formData?: Record<string, unknown>;
      };
      if (parsed.formData && hasFormContent(parsed.formData)) {
        return {
          raw,
          savedAt: parsed.savedAt ?? new Date().toISOString(),
          formData: parsed.formData,
        };
      }
      return null;
    } catch {
      return null;
    }
  }, [draftKey, relaunchFromId, dismissedDraftKeys, formData]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!activeTemplate) {
        setDebouncedPreviewInput(null);
        return;
      }
      setDebouncedPreviewInput({
        templateId: activeTemplate.id,
        formData: effectiveFormData,
        selectedApprovers,
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [activeTemplate, effectiveFormData, selectedApprovers]);

  const previewFlowQuery = useQuery({
    queryKey: [
      'preview-flow',
      debouncedPreviewInput?.templateId,
      JSON.stringify(debouncedPreviewInput?.formData ?? {}),
      JSON.stringify(debouncedPreviewInput?.selectedApprovers ?? {}),
    ],
    queryFn: () =>
      api.previewTemplateFlow(debouncedPreviewInput!.templateId, {
        formData: debouncedPreviewInput!.formData,
        selectedApprovers:
          Object.keys(debouncedPreviewInput!.selectedApprovers).length > 0
            ? debouncedPreviewInput!.selectedApprovers
            : undefined,
      }),
    enabled: Boolean(debouncedPreviewInput),
    placeholderData: (prev, previousQuery) => previousQuery?.queryKey[1] === debouncedPreviewInput?.templateId ? prev : undefined,
  });
  // 表单未填完时后端无法模拟条件路径，回退到模板静态流程，避免预览区闪烁或空白。
  const previewStages =
    debouncedPreviewInput?.templateId !== activeTemplate?.id || previewFlowQuery.data?.status === 'not_simulated'
      ? undefined
      : previewFlowQuery.data?.stages;

  const applyTemplateSwitch = (tpl: PublishedTemplate) => {
    draftWriter.flush();
    setDismissedDraftKeys((prev) => ({ ...prev, [`oa_draft_${currentUserId}_${tpl.id}`]: false }));
    setSelected(tpl);
    setFormData({});
    setHasUserEdited(true);
    setSelectedApprovers({});
    setIdempotencyKey(crypto.randomUUID());
    setSubmitError(null);
  };

  const handleSelectTemplate = (tpl: PublishedTemplate) => {
    if (tpl.id === activeTemplate?.id || createMutation.isPending) return;
    if (hasFormContent(effectiveFormData) || Object.values(selectedApprovers).some(ids => ids.length > 0)) {
      setPendingSwitch(tpl);
      return;
    }
    applyTemplateSwitch(tpl);
  };

  const createMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) => {
      if (!activeTemplate || templateUnavailable) throw new Error('模板已变化，请保留草稿并重新进入发起页');
      const hasSelfSelect = Object.keys(selectedApprovers).length > 0;
      return api.createInstance({
        templateId: activeTemplate.id,
        formData: payload,
        selectedApprovers: hasSelfSelect ? selectedApprovers : undefined,
        idempotencyKey,
      });
    },
    onSuccess: async () => {
      if (draftKey) draftWriter.discard(draftKey);
      setIdempotencyKey(crypto.randomUUID());
      await queryClient.invalidateQueries({ queryKey: ['instances'] });
      toast.success('审批申请已提交');
      setSubmitted(true);
    },
    onError: (err) => setSubmitError(err.message),
  });

  useDirtyNavigation(!submitted && (hasFormContent(formData) || Object.values(selectedApprovers).some(ids => ids.length > 0)), !submitted && createMutation.isPending);
  useEffect(() => {
    if (submitted && !createMutation.isPending) void navigate('/');
  }, [submitted, createMutation.isPending, navigate]);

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

          <SegmentedFilter
            layoutId="new-approval-category-pill"
            value={categoryFilter}
            options={TEMPLATE_CATEGORY_OPTIONS}
            onChange={setCategoryFilter}
            ariaLabel="审批模板分类筛选"
            className="w-full"
          />

          <div className="space-y-2">
            {filteredTemplates.length === 0 ? (
              <div className="rounded-lg border p-4 text-center text-xs text-muted-foreground">
                未找到匹配的审批模板
              </div>
            ) : (
              filteredTemplates.map((tpl) => {
                const isSelected = activeTemplate?.id === tpl.id;
                const isFavorite = favoriteIds?.includes(tpl.id) ?? false;
                return (
                  <m.div
                    key={tpl.id}
                    layout="position"
                    transition={MOTION_SPRING.gentle}
                    className={cn(
                      'relative rounded-lg border transition-[background-color,border-color,box-shadow] duration-150 ease-[var(--ease-out-expo)]',
                      isSelected
                        ? 'border-foreground/25 bg-accent/70 shadow-2xs'
                        : 'bg-card hover:border-foreground/15 hover:bg-muted/50',
                    )}
                  >
                    <button
                      type="button"
                      data-testid={`tpl-card-${tpl.code}`}
                      onClick={() => handleSelectTemplate(tpl)}
                      aria-pressed={isSelected}
                      disabled={createMutation.isPending || Boolean(draftBanner) || templateUnavailable}
                      className="w-full cursor-pointer p-3.5 pr-11 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed transition-[transform,scale] duration-150 ease-[var(--ease-out-expo)] active:scale-[0.99]"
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
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={isFavorite ? `取消收藏 ${tpl.name}` : `收藏 ${tpl.name}`}
                      aria-pressed={isFavorite}
                      data-testid={`favorite-template-${tpl.code}`}
                      className="absolute right-2 top-2 h-8 w-8"
                      disabled={favoriteMutation.isPending || !preferencesQuery.data}
                      aria-busy={favoriteMutation.isPending}
                      onClick={() => {
                        if (activeTemplate) setSelected(activeTemplate);
                        const current = preferencesQuery.data?.preferences.favoriteTemplateIds ?? [];
                        favoriteMutation.mutate(isFavorite ? current.filter((id) => id !== tpl.id) : [...current, tpl.id]);
                      }}
                    >
                      <AnimatePresence initial={false}>
                        <m.span
                          data-oa-icon-motion="favorite"
                          key={isFavorite ? 'fav' : 'unfav'}
                          initial={{ scale: 0.85 }}
                          animate={{ scale: 1 }}
                          transition={MOTION_SPRING.snappy}
                          className="inline-flex"
                        >
                          <Heart
                            className={cn(
                              'h-4 w-4 transition-[color,fill] duration-[var(--motion-fast)]',
                              isFavorite && 'fill-current text-primary',
                            )}
                          />
                        </m.span>
                      </AnimatePresence>
                    </Button>
                  </m.div>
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
              <PresenceSlide show={Boolean(relaunchFromId && relaunchQuery.data)}>
                <div
                  data-testid="relaunch-banner"
                  className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
                >
                  <span className="flex items-center gap-1.5">
                    <RotateCcw className="h-3.5 w-3.5" />
                    已载入原审批单内容，可修改后重新发起
                  </span>
                </div>
              </PresenceSlide>
              <PresenceSlide show={Boolean(draftBanner)}>
                {draftBanner ? (
                  <div
                    data-testid="draft-restore-banner"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs"
                  >
                    <span className="text-foreground/85">
                      检测到上次未提交的草稿（保存于{' '}
                      {new Date(draftBanner.savedAt).toLocaleTimeString('zh-CN')}）
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="h-6 px-2 text-xs"
                        data-testid="restore-draft-btn"
                        onClick={() => {
                          if (draftKey) draftWriter.adopt(draftKey, draftBanner.raw);
                          if (activeTemplate) setSelected(activeTemplate);
                          setFormData(draftBanner.formData);
                          setHasUserEdited(true);
                          if (draftKey) {
                            setDismissedDraftKeys((prev) => ({
                              ...prev,
                              [draftKey]: true,
                            }));
                          }
                          toast.success('已恢复草稿内容');
                        }}
                      >
                        恢复草稿
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs text-muted-foreground"
                        onClick={() => {
                          if (draftKey) {
                            if (!draftWriter.discard(draftKey, draftBanner.raw)) return;
                            setDismissedDraftKeys((prev) => ({
                              ...prev,
                              [draftKey]: true,
                            }));
                          }
                        }}
                      >
                        <Trash2 className="h-3 w-3" />
                        丢弃
                      </Button>
                    </div>
                  </div>
                ) : null}
              </PresenceSlide>
              {templateUnavailable && <p role="alert" className="text-sm text-destructive">模板版本或发起权限已变化。当前编辑仍保留，请核对后重新进入发起页。</p>}
              <PresenceSlide show={Boolean(submitError)}>
                <div
                  key={submitError ?? 'no-error'}
                  role="alert"
                  className="oa-motion-error-shake rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                  提交审批失败：{submitError}（请检查填写内容后重试）
                </div>
              </PresenceSlide>
              <AnimatePresence mode="wait" initial={false}>
                {activeTemplate ? (
                  <m.div
                    key={activeTemplate.versionId}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{
                      opacity: 1,
                      y: 0,
                      transition: { duration: 0.14, ease: MOTION_EASE.outExpo },
                    }}
                    exit={{
                      opacity: 0,
                      y: -2,
                      transition: { duration: 0.08, ease: MOTION_EASE.inOutCubic },
                    }}
                  >
                    <Form
                      schema={visibleSchema as RJSFSchema}
                      uiSchema={visibleUiSchema}
                      formData={effectiveFormData}
                      validator={validator}
                      disabled={createMutation.isPending || Boolean(draftBanner) || templateUnavailable}
                      widgets={OA_RJSF_WIDGETS}
                      fields={OA_RJSF_FIELDS}
                      templates={OA_RJSF_TEMPLATES}
                      onChange={(evt) => {
                        if (draftBanner || templateUnavailable || createMutation.isPending) return;
                        const raw = (evt.formData ?? {}) as Record<string, unknown>;
                        const { nextData } = applyFormulasAndLinkage(
                          activeTemplate.formSchema,
                          raw,
                        );
                        setSelected(activeTemplate);
                        setHasUserEdited(true);
                        setFormData(nextData);
                        if (draftKey) {
                          if (hasFormContent(nextData)) draftWriter.schedule(draftKey, nextData);
                          else draftWriter.discard(draftKey);
                        }
                        if (submitError) {
                          setIdempotencyKey(crypto.randomUUID());
                          setSubmitError(null);
                        }
                      }}
                      onSubmit={({ formData: submitted }) => {
                        if (!createMutation.isPending && !draftBanner && !templateUnavailable) createMutation.mutate((submitted ?? {}) as Record<string, unknown>);
                      }}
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
                                disabled={createMutation.isPending || Boolean(draftBanner) || templateUnavailable}
                                onChangeUsers={(ids) => {
                                  setSelected(activeTemplate);
                                  setSelectedApprovers((prev) => ({ ...prev, [stageId]: ids }));
                                }}
                                searchPlaceholder="搜索审批人…"
                              />
                            </div>
                          );
                        })}
                      <div className="pt-2">
                        <Button
                          type="submit"
                          data-testid="submit-approval-btn"
                          disabled={createMutation.isPending || Boolean(draftBanner) || templateUnavailable}
                          aria-busy={createMutation.isPending}
                        >
                          {createMutation.isPending ? '提交中…' : '提交审批'}
                        </Button>
                      </div>
                    </Form>
                  </m.div>
                ) : (
                  <m.p
                    key="no-template"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.14 }}
                    className="text-sm text-muted-foreground"
                  >
                    暂无可用模板
                  </m.p>
                )}
              </AnimatePresence>
            </CardContent>
          </Card>

          {activeTemplate && (previewStages?.length || flowEntries.length > 0) && (
            <Card>
              <CardHeader className="pb-3 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <UserCheck className="h-4 w-4 text-muted-foreground" />
                  审批流程预览
                </CardTitle>
                {previewFlowQuery.isFetching && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    路径计算中…
                  </span>
                )}
              </CardHeader>
              <CardContent>
                <div
                  data-testid="dynamic-flow-preview"
                  className="relative pl-5 space-y-3 before:absolute before:left-1.5 before:top-2 before:bottom-2 before:w-px before:bg-border"
                >
                  <AnimatePresence mode="popLayout" initial={false}>
                    {(previewStages ??
                      flowEntries.map(([stageId, rule]) => ({
                        id: stageId,
                        name: formatStageTitle(stageId, stageTitleMap),
                        kind: (rule.nodeType ?? 'approval') as 'approval' | 'handling' | 'cc',
                        mode: rule.mode,
                        assigneeIds: rule.assigneeIds ?? [],
                        autoPassedReason: undefined,
                        unresolved: rule.assigneeType === 'self_select',
                      }))).map((stage, idx) => {
                      const approverLabel =
                        stage.assigneeIds.length > 0
                          ? stage.assigneeIds
                              .map((id) => userMap.get(id)?.displayName ?? id)
                              .join('、')
                          : stage.unresolved
                            ? '待选择或根据表单计算'
                            : '未匹配到人员';
                      const modeLabel =
                        stage.kind === 'cc'
                          ? '抄送'
                          : stage.mode === 'all'
                            ? '会签'
                            : stage.mode === 'sequential'
                              ? '依次审批'
                              : '或签';
                      return (
                        <m.div
                          key={stage.id}
                          layout="position"
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{
                            layout: MOTION_SPRING.gentle,
                            duration: MOTION_DURATION.fast,
                            delay: getStaggerDelay(idx, 24, 140),
                            ease: MOTION_EASE.outExpo,
                          }}
                          data-testid={`preview-stage-${stage.id}`}
                          className="relative flex items-center justify-between gap-2 text-sm"
                        >
                          <span
                            className={cn(
                              'absolute -left-5 top-1.5 h-2.5 w-2.5 rounded-full border-2 border-background transition-colors duration-150',
                              stage.kind === 'cc'
                                ? 'bg-sky-500'
                                : stage.autoPassedReason
                                  ? 'bg-muted-foreground/40'
                                  : 'bg-foreground/70',
                            )}
                          />
                          <div className="min-w-0">
                            <span className="font-medium">
                              {stage.kind === 'cc'
                                ? `抄送 · ${stage.name}`
                                : `第 ${idx + 1} 级 · ${stage.name}`}
                            </span>
                            <Separator orientation="vertical" className="mx-2 inline-block h-3" />
                            <span className="text-xs text-muted-foreground">
                              {approverLabel}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {stage.autoPassedReason && (
                              <Badge variant="secondary" className="text-[11px]">
                                自动跳过
                              </Badge>
                            )}
                            {stage.kind === 'handling' && (
                              <Badge variant="secondary" className="text-[11px]">
                                办理
                              </Badge>
                            )}
                            <Badge variant="outline" className="text-[11px]">
                              {modeLabel}
                            </Badge>
                          </div>
                        </m.div>
                      );
                    })}
                  </AnimatePresence>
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
        description="当前表单已填写内容，切换模板后将显示另一份表单。已保存的草稿可在返回此模板时恢复。"
        confirmLabel="确认切换"
        onConfirm={() => {
          if (pendingSwitch) applyTemplateSwitch(pendingSwitch);
          setPendingSwitch(null);
        }}
      />
    </div>
  );
}
