import { diffPreferences, rebasePreferencesPatch } from '@/lib/preferences-patch';
import { useDirtyNavigation, useExternalNavigation } from '@/lib/view-state';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ProfileSummary } from '@/components/composite/ProfileSummary';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { api, ApiError, type PersonalPreferences, type PersonalPreferencesSnapshot } from '@/lib/api';
import { MOTION_DURATION, MOTION_EASE } from '@/lib/motion';

const NOTIFICATION_LABELS = [
  ['task', '待办与流转'],
  ['result', '审批结果'],
  ['cc', '抄送知悉'],
  ['reminder', '超时催办'],
] as const;

export function PersonalCenterPage() {
  const queryClient = useQueryClient();
  const requestExternal = useExternalNavigation();
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [draftState, setDraftState] = useState<PersonalPreferences | null>(null);
  const [baseline, setBaseline] = useState<PersonalPreferencesSnapshot | null>(null);
  const [conflict, setConflict] = useState(false);
  const [commentsDraft, setCommentsDraft] = useState<string | null>(null);
  const sessionQuery = useQuery({ queryKey: ['me-session'], queryFn: api.meSession });
  const preferencesQuery = useQuery({
    queryKey: ['me-preferences', sessionQuery.data?.user.id],
    queryFn: api.getPersonalPreferences,
    enabled: Boolean(sessionQuery.data?.user.id),
  });

  const saveMutation = useMutation({
    mutationFn: api.patchPersonalPreferences,
    onSuccess: async (saved) => {
      toast.success('个人偏好已保存');
      const userId = sessionQuery.data?.user.id;
      if (queryClient.getQueryData<{ user: { localUserId: string } }>(['me'])?.user.localUserId === userId) {
        queryClient.setQueryData<PersonalPreferencesSnapshot>(['me-preferences', userId], old => old ? { ...old, ...saved } : old);
      }
      setDraftState(null);
      setCommentsDraft(null);
      setBaseline(null);
      setConflict(false);
      await queryClient.invalidateQueries({
        queryKey: ['me-preferences', sessionQuery.data?.user.id],
      });
    },
    onError: async (error) => {
      setConflict(true);
      await preferencesQuery.refetch();
      toast.error(error instanceof ApiError && error.status === 409 ? '偏好已被其他会话更新，请核对后继续编辑。' : `保存个人偏好失败：${error.message}。请核对最新状态后重试。`);
    },
  });

  const preferences = preferencesQuery.data?.preferences;
  const draft = draftState ?? baseline?.preferences ?? preferences;
  const globalNotificationsEnabled =
    preferencesQuery.data?.globalNotificationsEnabled ?? true;
  const beginEdit = () => {
    if (!baseline && preferencesQuery.data) setBaseline(preferencesQuery.data);
  };
  const update = (patch: Partial<PersonalPreferences>) => {
    if (!draft || saveMutation.isPending) return;
    beginEdit();
    setDraftState({ ...draft, ...patch });
  };
  const commentsValue = commentsDraft ?? draft?.commonComments.join('\n') ?? '';
  const normalizedComments = commentsValue
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean);
  const commentsInvalid = normalizedComments.length > 8 || normalizedComments.some(item => item.length > 120);
  const original = baseline?.preferences ?? preferences;
  const editPatch = original && draft ? diffPreferences(original, { ...draft, commonComments: normalizedComments }) : {};
  const hasUnsavedChanges = Object.keys(editPatch).length > 0;
  useDirtyNavigation(hasUnsavedChanges, saveMutation.isPending);
  const remoteChanged = Boolean(baseline && preferencesQuery.data && baseline.preferencesDigest !== preferencesQuery.data.preferencesDigest);
  const rebase = () => {
    const latest = preferencesQuery.data;
    if (!latest || !original) return;
    setDraftState(rebasePreferencesPatch(original, latest.preferences, editPatch));
    setBaseline(latest);
    setConflict(false);
    if (!editPatch.commonComments) setCommentsDraft(null);
  };
  const discard = () => {
    setDraftState(null);
    setCommentsDraft(null);
    setBaseline(null);
    setConflict(false);
  };

  const submitLogout = () => {
    const session = sessionQuery.data;
    if (!session || session.devMode) return;
    const target = new URL(session.logoutUrl, window.location.origin);
    if (target.origin !== window.location.origin) {
      toast.error('无法安全退出，请返回 Workbench 重新进入后重试');
      return;
    }
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = target.href;
    form.hidden = true;
    document.body.append(form);
    form.submit();
  };

  const session = sessionQuery.data;
  const user = session?.user;

  return (
    <div className="max-w-4xl space-y-5" data-testid="personal-center">
      <h1 className="text-xl font-semibold tracking-tight">个人中心</h1>

      {sessionQuery.isLoading || preferencesQuery.isLoading ? (
        <div className="space-y-3" aria-label="正在加载个人资料">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : sessionQuery.isError || (preferencesQuery.isError && !preferences) ? (
        <div className="flex items-center justify-between rounded-md border bg-card p-4 text-sm">
          <span className="text-destructive">个人中心加载失败，请检查连接后重试。</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void sessionQuery.refetch();
              void preferencesQuery.refetch();
            }}
          >
            重新加载
          </Button>
        </div>
      ) : user && preferences && draft ? (
        <>
          <ProfileSummary
            displayName={user.displayName}
            email={user.email}
            active={user.platformActive}
          />

          <Tabs defaultValue="preferences" className="min-w-0">
            <TabsList>
              <TabsTrigger value="profile">个人资料</TabsTrigger>
              <TabsTrigger value="preferences">业务偏好</TabsTrigger>
              <TabsTrigger value="account">平台账号</TabsTrigger>
            </TabsList>

            <TabsContent value="profile">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">组织与 OA 权限</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
                  <ReadOnlyField label="所属部门" value={user.department || '未分配'} />
                  <ReadOnlyField
                    label="直属主管"
                    value={user.managerDisplayName || '未分配'}
                  />
                  <ReadOnlyField
                    label="用户组"
                    value={
                      user.userGroupNames.length
                        ? user.userGroupNames.join('、')
                        : '未加入用户组'
                    }
                  />
                  <ReadOnlyField
                    label="系统身份"
                    value={user.role === 'admin' ? '管理员' : '普通成员'}
                  />
                  <ReadOnlyField
                    label="管理权限"
                    value={
                      user.role === 'admin'
                        ? '可管理 OA 配置与组织信息'
                        : '仅访问获授权的审批业务'
                    }
                  />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="account">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Workbench 平台账号</CardTitle>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
                    <ReadOnlyField label="Workbench 账号" value={user.workbenchUserId} />
                    <ReadOnlyField
                      label="资料维护"
                      value="本应用尚未接入平台资料维护入口"
                    />
                  </div>
                  <Separator />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-sm">平台会话</div>
                    {session.devMode ? (
                      <Button
                        variant="outline"
                        disabled
                        title="开发身份没有 Workbench 平台会话"
                      >
                        <LogOut data-oa-icon-motion="forward" className="h-4 w-4" />
                        退出 Workbench
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        onClick={() => setLogoutConfirmOpen(true)}
                      >
                        <LogOut data-oa-icon-motion="forward" className="h-4 w-4" />
                        退出 Workbench
                      </Button>
                    )}
                  </div>
                  {session.devMode && (
                    <p className="text-xs text-muted-foreground">
                      当前为开发身份，没有 Workbench 平台会话可退出。
                    </p>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="preferences">
              {(conflict || remoteChanged) && (
                <div role="alert" className="mb-3 space-y-2 rounded-md border border-destructive/30 p-3 text-sm">
                  <p>偏好可能已在其他会话更新。当前编辑已保留，请核对最新偏好；继续编辑仅重新应用你修改过的字段，不会自动提交。</p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={preferencesQuery.isFetching || preferencesQuery.isError} onClick={rebase}>基于最新版本保留我的修改</Button>
                    <Button size="sm" variant="ghost" onClick={discard}>放弃本次修改</Button>
                  </div>
                </div>
              )}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">个人业务偏好</CardTitle>
                </CardHeader>
                <CardContent className="space-y-6">
                  <section
                    className="space-y-3"
                    aria-labelledby="notify-preferences-title"
                  >
                    <div>
                      <h2 id="notify-preferences-title" className="text-sm font-medium">
                        站内提醒
                      </h2>
                      {!globalNotificationsEnabled && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          系统已关闭新站内消息投递，个人设置不会突破该限制；抄送记录仍用于审批和附件访问授权。
                        </p>
                      )}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {NOTIFICATION_LABELS.map(([key, label]) => (
                        <label key={key} className="flex items-center gap-2 text-sm">
                          <Checkbox
                            checked={draft.notifications[key]}
                            onCheckedChange={(checked) =>
                              update({
                                notifications: { ...draft.notifications, [key]: checked },
                              })
                            }
                            disabled={saveMutation.isPending}
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </section>

                  <Separator />

                  <section className="grid gap-5 md:grid-cols-2">
                    <div className="space-y-2">
                      <label htmlFor="default-workbench" className="text-sm font-medium">
                        默认工作台视图
                      </label>
                      <Select
                        value={draft.defaultWorkbench}
                        disabled={saveMutation.isPending}
                        onValueChange={(value) =>
                          update({
                            defaultWorkbench:
                              value as PersonalPreferences['defaultWorkbench'],
                          })
                        }
                      >
                        <SelectTrigger id="default-workbench">
                          <SelectValue placeholder="选择默认视图" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="todo">待我审批</SelectItem>
                          <SelectItem value="all">全部可见</SelectItem>
                          <SelectItem value="initiated">我发起的</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="common-comments" className="text-sm font-medium">
                        常用审批意见
                      </label>
                      <Textarea
                        id="common-comments"
                        value={commentsValue}
                        disabled={saveMutation.isPending}
                        onChange={(event) => { beginEdit(); setCommentsDraft(event.target.value); }}
                        placeholder="每行一条，最多 8 条"
                        aria-invalid={commentsInvalid}
                        aria-describedby="comments-limit"
                      />
                      <p id="comments-limit" className={commentsInvalid ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>最多 8 条，每条最多 120 字；超出时不会截断，需修改后保存。</p>
                    </div>
                  </section>

                  <Separator />

                  <section className="space-y-3">
                    <div>
                      <h2 className="text-sm font-medium">收藏审批模板</h2>
                    </div>
                    {preferencesQuery.data && (
                      <FavoriteTemplates
                        preferences={draft}
                        globalSavePending={saveMutation.isPending}
                        onSave={(favoriteTemplateIds) => update({ favoriteTemplateIds })}
                      />
                    )}
                  </section>
                </CardContent>
              </Card>
              <AnimatePresence>
                {hasUnsavedChanges && (
                  <m.div
                    initial={{ opacity: 0, y: 16 }}
                    animate={{
                      opacity: 1,
                      y: 0,
                      transition: {
                        duration: MOTION_DURATION.fast,
                        ease: MOTION_EASE.outExpo,
                      },
                    }}
                    exit={{
                      opacity: 0,
                      y: 12,
                      transition: {
                        duration: MOTION_DURATION.instant,
                        ease: MOTION_EASE.inOutCubic,
                      },
                    }}
                    data-testid="preferences-dirty-bar"
                    className="sticky bottom-4 z-20 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card/95 px-4 py-3 shadow-md backdrop-blur supports-[backdrop-filter]:bg-card/85"
                  >
                    <div className="flex items-center gap-2 text-sm text-foreground">
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rounded-full bg-amber-500"
                      />
                      <span>有未保存的偏好更改</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={saveMutation.isPending || !hasUnsavedChanges}
                        onClick={discard}
                      >
                        放弃修改
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={!hasUnsavedChanges || commentsInvalid || saveMutation.isPending || conflict || remoteChanged}
                        aria-busy={saveMutation.isPending}
                        onClick={() => {
                          // 动效只包裹脏状态栏；保存仍使用基线摘要和最小 PATCH，避免覆盖其他会话的更新。
                          const expectedDigest = baseline?.preferencesDigest ?? preferencesQuery.data?.preferencesDigest;
                          if (expectedDigest && hasUnsavedChanges && !commentsInvalid && !conflict && !remoteChanged) {
                            saveMutation.mutate({ expectedDigest, patch: editPatch });
                          }
                        }}
                      >
                        {saveMutation.isPending ? '保存中…' : '保存偏好'}
                      </Button>
                    </div>
                  </m.div>
                )}
              </AnimatePresence>
            </TabsContent>
          </Tabs>
          <ConfirmDialog
            open={logoutConfirmOpen}
            onOpenChange={setLogoutConfirmOpen}
            title="退出 Workbench？"
            description="退出后将离开当前平台会话。"
            confirmLabel="确认退出"
            variant="destructive"
            onConfirm={() => { setLogoutConfirmOpen(false); requestExternal(submitLogout); }}
          />
        </>
      ) : null}
    </div>
  );
}

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="break-words text-sm">{value}</div>
    </div>
  );
}

function FavoriteTemplates({
  preferences,
  globalSavePending,
  onSave,
}: {
  preferences: PersonalPreferences;
  globalSavePending: boolean;
  onSave: (ids: string[]) => void;
}) {
  const templatesQuery = useQuery({
    queryKey: ['templates'],
    queryFn: api.listTemplates,
  });
  if (templatesQuery.isLoading)
    return <Skeleton className="h-10 w-full" />;
  if (templatesQuery.isError)
    return (
      <div className="flex items-center justify-between text-sm">
        <span className="text-destructive">模板列表加载失败。</span>
        <Button size="sm" variant="outline" disabled={templatesQuery.isFetching} aria-busy={templatesQuery.isFetching} onClick={() => void templatesQuery.refetch()}>
          重试
        </Button>
      </div>
    );
  const templates = templatesQuery.data?.templates ?? [];
  if (!templates.length)
    return <div className="text-sm text-muted-foreground">暂无可收藏的已发布模板。</div>;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {templates.map((template) => {
        const checked = preferences.favoriteTemplateIds.includes(template.id);
        return (
          <label
            key={template.id}
            className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm transition-[background-color,border-color,box-shadow,transform] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] hover:-translate-y-0.5 hover:border-foreground/20 hover:bg-muted/45 hover:shadow-xs active:translate-y-0 active:scale-[0.985] motion-reduce:hover:translate-y-0 motion-reduce:active:scale-none"
          >
            <Checkbox
              aria-label={`收藏 ${template.name}`}
              checked={checked}
              disabled={globalSavePending}
              onCheckedChange={(next) =>
                onSave(
                  next
                    ? [...preferences.favoriteTemplateIds, template.id]
                    : preferences.favoriteTemplateIds.filter((id) => id !== template.id),
                )
              }
            />
            <span className="min-w-0 flex-1 truncate">{template.name}</span>
            {template.category && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {template.category}
              </span>
            )}
          </label>
        );
      })}
    </div>
  );
}
