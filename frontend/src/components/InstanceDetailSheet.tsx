import { useDirtyNavigation } from '@/lib/view-state';
import { useEffect, useMemo, useState } from 'react';
import Form from '@rjsf/shadcn';
import type { RJSFSchema } from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, CornerUpLeft } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  BellAnimatedIcon,
  CheckDrawIcon,
  CopyAnimatedIcon,
  StatefulButton,
  UndoAnimatedIcon,
} from '@/components/motion';
import { MemberGroupPicker } from '@/components/composite/MemberGroupPicker';
import { BusinessDetailDrawer } from '@/components/composite/BusinessDetailDrawer';
import { FormDialog } from '@/components/composite/FormDialog';
import { ApprovalFormReadout } from '@/components/approval-detail/ApprovalFormReadout';
import { ApprovalProgress } from '@/components/approval-detail/ApprovalProgress';
import { ApprovalConversation } from '@/components/approval-detail/ApprovalConversation';
import { ApprovalDecisionBar } from '@/components/approval-detail/ApprovalDecisionBar';
import {
  OA_RJSF_FIELDS,
  OA_RJSF_TEMPLATES,
  OA_RJSF_WIDGETS,
} from '@/components/rjsf-widgets';
import { StatusBadge } from '@/components/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { Skeleton } from '@/components/ui/skeleton';
import { api, type DirectoryUser } from '@/lib/api';
import { MOTION_DURATION, MOTION_EASE } from '@/lib/motion';

interface InstanceDetailSheetProps {
  instanceId: string | null;
  onClose: () => void;
}

export function InstanceDetailSheet(props: InstanceDetailSheetProps) {
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  // 抽屉实例与当前身份共同决定草稿生命周期，切换申请或身份时不能沿用上一单的意见和字段修改。
  return props.instanceId ? (
    <InstanceDetailSession
      key={`${props.instanceId}:${me.data?.user.localUserId ?? ''}`}
      {...props}
    />
  ) : null;
}

function InstanceDetailSession({ instanceId, onClose }: InstanceDetailSheetProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [decisionComment, setDecisionComment] = useState('');
  const [editedFields, setEditedFields] = useState<Record<string, unknown>>({});
  const [commentText, setCommentText] = useState('');
  const [transferTarget, setTransferTarget] = useState('');
  const [showTransfer, setShowTransfer] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    'reject' | 'return' | 'withdraw' | null
  >(null);
  const [returnTargetStageId, setReturnTargetStageId] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [remindSuccessCount, setRemindSuccessCount] = useState(0);

  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
  const preferencesQuery = useQuery({
    queryKey: ['me-preferences', meQuery.data?.user.localUserId],
    queryFn: api.getPersonalPreferences,
    enabled: Boolean(meQuery.data?.user.localUserId),
  });
  const usersQuery = useQuery({ queryKey: ['users'], queryFn: api.listUsers });
  const templatesQuery = useQuery({
    queryKey: ['templates'],
    queryFn: api.listTemplates,
  });
  const detailQuery = useQuery({
    queryKey: ['instance', instanceId, meQuery.data?.user.localUserId],
    queryFn: () => api.getInstance(instanceId!),
    enabled: Boolean(instanceId),
  });

  const userMap = useMemo(
    () =>
      new Map<string, DirectoryUser>(
        (usersQuery.data?.users ?? []).map((u) => [u.id, u]),
      ),
    [usersQuery.data],
  );
  const userName = (id: string) => userMap.get(id)?.displayName ?? '未命名成员';

  const detail = detailQuery.data;

  const stageTitleMap = useMemo(
    () => new Map(Object.entries(detail?.definition.stageNames ?? {})),
    [detail?.definition.stageNames],
  );
  const activeTemplate = detail?.definition;
  const templateName = templatesQuery.data?.templates.find(
    (template) => template.id === detail?.instance.templateId,
  )?.name;

  const fieldLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    const props = (activeTemplate?.formSchema?.properties ?? {}) as Record<
      string,
      { title?: unknown }
    >;
    for (const [k, def] of Object.entries(props)) {
      if (typeof def?.title === 'string' && def.title.trim()) {
        map.set(k, def.title);
      }
    }
    return map;
  }, [activeTemplate]);

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['instances'] }),
      queryClient.invalidateQueries({ queryKey: ['instance', instanceId] }),
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
    ]);
  };

  const decideMutation = useMutation({
    mutationFn: (decision: 'approved' | 'rejected') => {
      const pendingTask = detailQuery.data!.tasks.find(
        (t) => t.status === 'pending' && t.assigneeId === meQuery.data?.user.localUserId,
      );
      if (!pendingTask) throw new Error('未找到当前用户的待办任务');
      const hasPatch = Object.keys(editedFields).length > 0;
      return api.decideTask(instanceId!, {
        taskId: pendingTask.id,
        decision,
        comment: decisionComment.trim() || undefined,
        formDataPatch: hasPatch ? editedFields : undefined,
      });
    },
    onSuccess: async (_, decision) => {
      setDecisionComment('');
      setEditedFields({});
      setConfirmAction(null);
      setActionError(null);
      toast.success(decision === 'approved' ? '审批已处理' : '已驳回申请');
      await invalidateAll();
    },
    onError: (err) => {
      setConfirmAction(null);
      setActionError(`审批处理失败：${err.message}`);
      toast.error(`审批处理失败：${err.message}`);
    },
  });

  const transferMutation = useMutation({
    mutationFn: () => {
      const pendingTask = detailQuery.data!.tasks.find(
        (t) => t.status === 'pending' && t.assigneeId === meQuery.data?.user.localUserId,
      );
      if (!pendingTask || !transferTarget) {
        throw new Error('请选择转交目标成员');
      }
      return api.transferTask(instanceId!, {
        taskId: pendingTask.id,
        targetUserId: transferTarget,
        comment: decisionComment.trim() || undefined,
      });
    },
    onSuccess: async () => {
      setShowTransfer(false);
      setTransferTarget('');
      setDecisionComment('');
      setActionError(null);
      toast.success('已转交审批任务');
      await invalidateAll();
    },
    onError: (err) => {
      setActionError(`转交失败：${err.message}`);
      toast.error(`转交失败：${err.message}`);
    },
  });

  const withdrawMutation = useMutation({
    mutationFn: () => api.withdrawInstance(instanceId!),
    onSuccess: async () => {
      setConfirmAction(null);
      setActionError(null);
      toast.success('已撤回审批申请');
      await invalidateAll();
    },
    onError: (err) => {
      setConfirmAction(null);
      setActionError(`撤回失败：${err.message}`);
      toast.error(`撤回失败：${err.message}`);
    },
  });

  const returnMutation = useMutation({
    mutationFn: () => {
      const pendingTask = detailQuery.data!.tasks.find(
        (t) => t.status === 'pending' && t.assigneeId === meQuery.data?.user.localUserId,
      );
      if (!pendingTask) throw new Error('未找到当前用户的待办任务');
      if (!returnTargetStageId) throw new Error('请先选择退回目标节点');
      const selectedCandidate = detailQuery.data!.returnCandidates?.find(
        (candidate) => candidate.targetStageId === returnTargetStageId,
      );
      if (!selectedCandidate) throw new Error('退回影响范围已变化，请刷新审批详情');
      return api.returnTask(instanceId!, {
        taskId: pendingTask.id,
        targetStageId: returnTargetStageId,
        expectedLockVersion: detailQuery.data!.instance.lockVersion,
        expectedReopenedStageIds: selectedCandidate.reopenedStages.map(
          (stage) => stage.stageId,
        ),
        comment: decisionComment.trim(),
      });
    },
    onSuccess: async () => {
      setDecisionComment('');
      setConfirmAction(null);
      setActionError(null);
      toast.success('已退回至指定审批节点');
      await invalidateAll();
    },
    onError: (err) => {
      setConfirmAction(null);
      setActionError(`退回失败：${err.message}`);
      toast.error(`退回失败：${err.message}`);
    },
  });

  const commentMutation = useMutation({
    mutationFn: () => api.addComment(instanceId!, commentText),
    onSuccess: async () => {
      setCommentText('');
      setActionError(null);
      toast.success('评论已发送');
      await invalidateAll();
    },
    onError: (err) => {
      setActionError(`发送评论失败：${err.message}`);
      toast.error(`发送评论失败：${err.message}`);
    },
  });

  const remindMutation = useMutation({
    mutationFn: () => api.remindInstance(instanceId!),
    onSuccess: async (res) => {
      setRemindSuccessCount((c) => c + 1);
      toast.success(`已向 ${res.remindedUserIds.length} 位待审批人发送催办提醒`);
      await invalidateAll();
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

  useDirtyNavigation(Boolean(decisionComment.trim() || commentText.trim() || Object.keys(editedFields).length || transferTarget));
  const currentUserId = meQuery.data?.user.localUserId;
  const myPendingTask = detail?.tasks.find(
    (t) => t.status === 'pending' && t.assigneeId === currentUserId,
  );
  const canWithdraw =
    detail?.instance.status === 'pending' &&
    detail.instance.requesterId === currentUserId;
  const canRelaunch = detail?.instance.requesterId === currentUserId;

  const detailFieldPermissions = detail?.fieldPermissions;
  const editableKeys = useMemo(() => {
    if (!myPendingTask || !detailFieldPermissions) return [] as string[];
    return Object.entries(detailFieldPermissions)
      .filter(([, perm]) => perm === 'editable')
      .map(([k]) => k);
  }, [myPendingTask, detailFieldPermissions]);

  const editableRjsf = useMemo(() => {
    const schemaProps = (activeTemplate?.formSchema?.properties ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    const uiSchema = (activeTemplate?.uiSchema ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    const rjsfKeys = editableKeys.filter((k) => Boolean(schemaProps[k]));
    const fallbackKeys = editableKeys.filter((k) => !schemaProps[k]);
    const properties: Record<string, unknown> = {};
    const scopedUi: Record<string, unknown> = {
      'ui:submitButtonOptions': { norender: true },
    };
    const initialData: Record<string, unknown> = {};
    for (const k of rjsfKeys) {
      properties[k] = schemaProps[k];
      if (uiSchema[k]) scopedUi[k] = uiSchema[k];
      const val = k in editedFields ? editedFields[k] : detail?.instance.formData[k];
      if (val !== undefined) initialData[k] = val;
    }
    return {
      rjsfKeys,
      fallbackKeys,
      schema: { type: 'object', properties } as RJSFSchema,
      uiSchema: scopedUi,
      formData: initialData,
    };
  }, [activeTemplate, editableKeys, editedFields, detail?.instance.formData]);

  useEffect(() => {
    const keys = editableRjsf.rjsfKeys;
    if (keys.length === 0) return;
    // 详情内容经退场/入场过渡后才挂载，单次延迟可能早于 RJSF 节点出现；
    // 用有上限的短轮询保证挂载后完成测试打点，避免动画时序导致偶发缺失。
    const stamp = () => {
      for (const k of keys) {
        const el = document.querySelector(
          `[data-testid="editable-rjsf-section"] #root_${k}`,
        );
        if (el && !el.getAttribute('data-testid')) {
          el.setAttribute('data-testid', `editable-field-${k}`);
        }
      }
    };
    stamp();
    let attempts = 0;
    const timer = window.setInterval(() => {
      stamp();
      attempts += 1;
      if (attempts >= 40) window.clearInterval(timer);
    }, 50);
    return () => window.clearInterval(timer);
  }, [editableRjsf.rjsfKeys, instanceId]);

  const handleRejectClick = () => {
    if (!decisionComment.trim()) {
      setActionError('请先填写驳回原因，再点击「驳回」。');
      return;
    }
    setActionError(null);
    setConfirmAction('reject');
  };

  const handleReturnClick = () => {
    if (!decisionComment.trim()) {
      setActionError('请先填写退回原因，再点击「退回」。');
      return;
    }
    const candidates = detail?.returnCandidates ?? [];
    if (candidates.length === 0) {
      setActionError('该审批单没有可安全恢复的退回节点，请驳回后由发起人重新提交。');
      return;
    }
    const preferredTarget = detail?.returnTargetStageId;
    const nextTarget = candidates.some(
      (candidate) => candidate.targetStageId === preferredTarget,
    )
      ? preferredTarget!
      : candidates.length === 1
        ? candidates[0]!.targetStageId
        : '';
    setReturnTargetStageId(nextTarget);
    setActionError(null);
    setConfirmAction('return');
  };

  const returnCandidates = detail?.returnCandidates ?? [];
  const selectedReturnCandidate = returnCandidates.find(
    (candidate) => candidate.targetStageId === returnTargetStageId,
  );

  const busy =
    decideMutation.isPending ||
    returnMutation.isPending ||
    transferMutation.isPending ||
    withdrawMutation.isPending;
  const title = String(
    detail?.instance.formData.title ??
      detail?.instance.formData.subject ??
      templateName ??
      '审批单详情',
  );
  const identity = detail && (
    <div className="flex min-w-0 items-center gap-3">
      <span
        aria-hidden="true"
        className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium"
      >
        {userName(detail.instance.requesterId).slice(0, 1)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-medium">
          {userName(detail.instance.requesterId)}
        </p>
        <p className="text-xs leading-5 text-muted-foreground">
          <time dateTime={detail.instance.createdAt}>
            {new Date(detail.instance.createdAt).toLocaleString('zh-CN', {
              month: 'long',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            })}
          </time>{' '}
          发起
        </p>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="shrink-0 text-xs text-muted-foreground"
        onClick={() => {
          const progress = document.getElementById('approval-progress');
          progress?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
          progress?.focus({ preventScroll: true });
        }}
      >
        查看完整记录
      </Button>
    </div>
  );

  return (
    <>
      <BusinessDetailDrawer
        testId="approval-detail"
        open={Boolean(instanceId)}
        onClose={onClose}
        title={title}
        identity={identity}
        status={
          detail &&
          (myPendingTask ? (
            <Badge variant="secondary">
              {myPendingTask.taskType === 'handling' ? '待我办理' : '待我审批'}
            </Badge>
          ) : (
            <StatusBadge status={detail.instance.status} />
          ))
        }
        footer={
          detail &&
          (myPendingTask || canWithdraw || canRelaunch) && (
            <ApprovalDecisionBar
              opinion={decisionComment}
              onOpinionChange={
                myPendingTask
                  ? (value) => {
                      setDecisionComment(value);
                      setActionError(null);
                    }
                  : undefined
              }
              quickOpinions={preferencesQuery.data?.preferences.commonComments}
              busy={busy}
              error={actionError}
              secondaryActions={
                <>
                  {myPendingTask && detail.actionPermissions?.transfer !== false && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => setShowTransfer(true)}
                    >
                      <ArrowRightLeft data-oa-icon-motion="swap" className="size-4" />
                      转交
                    </Button>
                  )}
                  {canWithdraw && (
                    <StatefulButton
                      variant="ghost"
                      size="sm"
                      data-testid="remind-btn"
                      disabled={busy}
                      loading={remindMutation.isPending}
                      successSignal={remindSuccessCount}
                      idleIcon={<BellAnimatedIcon className="size-4" />}
                      idleLabel="催办"
                      loadingLabel="催办中…"
                      successLabel="已催办"
                      onClick={() => remindMutation.mutate()}
                    />
                  )}
                  {canRelaunch && (
                    <Button
                      variant="ghost"
                      size="sm"
                      data-testid="relaunch-btn"
                      disabled={busy}
                      onClick={() => {
                        const targetId = detail.instance.id;
                        void navigate(`/new?relaunchFrom=${targetId}`);
                      }}
                    >
                      <CopyAnimatedIcon className="size-4" />
                      重新发起
                    </Button>
                  )}
                </>
              }
              primaryActions={
                <>
                  {canWithdraw && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      disabled={busy}
                      onClick={() => setConfirmAction('withdraw')}
                    >
                      <UndoAnimatedIcon className="size-4" />
                      撤回申请
                    </Button>
                  )}
                  {myPendingTask && (
                    <>
                      {detail.returnPolicy && detail.returnPolicy !== 'reject_end' && (
                        <Button
                          data-testid="return-btn"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={handleReturnClick}
                        >
                          <CornerUpLeft data-oa-icon-motion="back" className="size-4" />
                          退回
                        </Button>
                      )}
                      {detail.returnPolicy &&
                        detail.returnPolicy !== 'reject_end' &&
                        returnCandidates.length === 0 && (
                          <p className="max-w-64 text-xs text-muted-foreground">
                            当前审批单缺少可安全恢复的退回节点。
                          </p>
                        )}
                      {detail.actionPermissions?.reject !== false && (
                        <Button
                          data-testid="reject-btn"
                          variant="outline"
                          size="sm"
                          className="text-destructive hover:text-destructive"
                          disabled={busy}
                          onClick={handleRejectClick}
                        >
                          驳回
                        </Button>
                      )}
                      {detail.actionPermissions?.approve !== false && (
                        <Button
                          data-testid="approve-btn"
                          size="sm"
                          disabled={busy}
                          onClick={() => decideMutation.mutate('approved')}
                        >
                          <CheckDrawIcon className="size-4" />
                          {busy
                            ? '处理中…'
                            : myPendingTask.taskType === 'handling'
                              ? '完成办理'
                              : '同意'}
                        </Button>
                      )}
                    </>
                  )}
                </>
              }
            />
          )
        }
      >
        <AnimatePresence mode="wait" initial={false}>
          {detailQuery.isLoading ? (
            <m.div
              key="detail-loading"
              role="status"
              initial={{ opacity: 0 }}
              animate={{
                opacity: 1,
                transition: { duration: MOTION_DURATION.fast, ease: MOTION_EASE.outExpo },
              }}
              exit={{
                opacity: 0,
                transition: { duration: 0.08, ease: MOTION_EASE.inOutCubic },
              }}
              className="space-y-5 py-4"
            >
              <p className="text-sm text-muted-foreground">加载详情中…</p>
              <div className="space-y-2.5">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
              </div>
              <Skeleton className="h-24 w-full" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-12 w-full" />
              </div>
            </m.div>
          ) : detailQuery.isError ? (
            <m.div
              key="detail-error"
              role="alert"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.08 } }}
              transition={{ duration: MOTION_DURATION.fast, ease: MOTION_EASE.outExpo }}
              className="space-y-3 py-6 text-sm"
            >
              <p>审批详情加载失败，请重试。</p>
              <Button variant="outline" onClick={() => void detailQuery.refetch()}>
                重新加载
              </Button>
            </m.div>
          ) : detail ? (
            <m.div
              key={`detail-content-${detail.instance.id}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{
                opacity: 1,
                y: 0,
                transition: { duration: MOTION_DURATION.normal, ease: MOTION_EASE.outExpo },
              }}
              exit={{ opacity: 0, transition: { duration: 0.08 } }}
              className="space-y-6"
            >
              <ApprovalFormReadout
                formData={detail.instance.formData}
                formSchema={activeTemplate?.formSchema ?? {}}
                uiSchema={activeTemplate?.uiSchema}
                fieldPermissions={detail.fieldPermissions}
                editableKeys={editableKeys}
                resolveUserName={userName}
              />
              {editableKeys.length > 0 && (
                <section aria-label="本环节填写">
                  <div data-testid="editable-rjsf-section" className="space-y-3">
                    <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                      <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                        当前环节可编辑字段
                      </Badge>
                    </div>
                    {editableRjsf.rjsfKeys.length > 0 && (
                      <Form
                        tagName="div"
                        schema={editableRjsf.schema}
                        uiSchema={editableRjsf.uiSchema}
                        formData={editableRjsf.formData}
                        validator={validator}
                        widgets={OA_RJSF_WIDGETS}
                        fields={OA_RJSF_FIELDS}
                        templates={OA_RJSF_TEMPLATES}
                        onChange={(evt) => {
                          const data = (evt.formData ?? {}) as Record<string, unknown>;
                          setEditedFields((prev) => ({ ...prev, ...data }));
                        }}
                      />
                    )}
                    {editableRjsf.fallbackKeys.map((k) => {
                      const v = detail.instance.formData[k];
                      const currentVal = k in editedFields ? editedFields[k] : v;
                      return (
                        <div key={k} className="space-y-1">
                          <div className="text-xs text-muted-foreground">
                            {fieldLabelMap.get(k) ?? k}
                          </div>
                          <Input
                            data-testid={`editable-field-${k}`}
                            className="h-8 text-xs"
                            value={
                              currentVal === null || currentVal === undefined
                                ? ''
                                : String(currentVal)
                            }
                            onChange={(e) =>
                              setEditedFields((prev) => ({
                                ...prev,
                                [k]: e.target.value,
                              }))
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
              <ApprovalProgress
                detail={detail}
                resolveUserName={userName}
                stageTitleMap={stageTitleMap}
              />
              <ApprovalConversation
                comments={detail.comments}
                resolveUserName={userName}
                canComment={detail.actionPermissions?.comment !== false}
                value={commentText}
                onChange={setCommentText}
                onSend={() => commentMutation.mutate()}
                sending={commentMutation.isPending}
              />
              {actionError && !myPendingTask && !canWithdraw && !canRelaunch && (
                <p
                  key={actionError}
                  role="alert"
                  className="oa-motion-error-shake text-sm text-destructive"
                >
                  {actionError}
                </p>
              )}
            </m.div>
          ) : null}
        </AnimatePresence>
      </BusinessDetailDrawer>
      <FormDialog
        open={showTransfer}
        onOpenChange={setShowTransfer}
        title="转交审批"
        description="选择接替当前任务的成员。审批意见将作为转交说明。"
        submitLabel="确认转交"
        submitting={transferMutation.isPending}
        submitDisabled={!transferTarget || busy}
        onSubmit={() => transferMutation.mutate()}
      >
        {actionError && (
          <p
            key={actionError}
            role="alert"
            className="oa-motion-error-shake mb-3 text-sm text-destructive"
          >
            {actionError}
          </p>
        )}
        <MemberGroupPicker
          mode="users-only"
          users={(usersQuery.data?.users ?? []).filter(
            (user) => user.id !== currentUserId,
          )}
          selectedUserIds={transferTarget ? [transferTarget] : []}
          onChangeUsers={(ids) => setTransferTarget(ids.at(-1) ?? '')}
          searchPlaceholder="搜索转交人…"
        />
      </FormDialog>

      <ConfirmDialog
        open={confirmAction === 'reject'}
        onOpenChange={(open) => !open && setConfirmAction(null)}
        title="确认驳回审批"
        description={`驳回后流程将终止。驳回原因：「${decisionComment.trim()}」`}
        confirmLabel="确认驳回"
        variant="destructive"
        loading={decideMutation.isPending}
        onConfirm={() => decideMutation.mutate('rejected')}
      />

      <Dialog
        open={confirmAction === 'return'}
        onOpenChange={(open) => !open && setConfirmAction(null)}
      >
        <DialogContent>
          <DialogHeader className="pr-8">
            <DialogTitle>确认退回审批</DialogTitle>
            <DialogDescription>
              退回后会从已保存的流程等待状态恢复；同一并行等待批次中的其他节点也会重新打开。
            </DialogDescription>
          </DialogHeader>
          {detail?.returnPolicy === 'return_to_previous' &&
            returnCandidates.length > 1 && (
              <div className="mt-4 space-y-2">
                <label className="text-sm font-medium">退回到</label>
                <Select
                  value={returnTargetStageId}
                  onValueChange={setReturnTargetStageId}
                >
                  <SelectTrigger aria-label="选择退回目标节点">
                    <SelectValue placeholder="选择一个已处理节点" />
                  </SelectTrigger>
                  <SelectContent>
                    {returnCandidates.map((candidate) => (
                      <SelectItem
                        key={candidate.targetStageId}
                        value={candidate.targetStageId}
                      >
                        {candidate.targetStageName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          <div className="mt-4 space-y-2 rounded-md border p-3 text-sm">
            <p>
              目标：{selectedReturnCandidate?.targetStageName ?? '请选择退回目标'}
            </p>
            {selectedReturnCandidate && (
              <>
                <p className="font-medium">将重新打开</p>
                <ul className="list-inside list-disc text-muted-foreground">
                  {selectedReturnCandidate.reopenedStages.map((stage) => (
                    <li key={stage.stageId}>
                      {stage.name}（
                      {stage.autoPassed
                        ? '按流程规则自动通过'
                        : stage.unresolved
                          ? '审批人待确认'
                          : `${stage.assigneeCount} 位待办人`}
                      ）
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="text-muted-foreground">
              退回原因：「{decisionComment.trim()}」
            </p>
          </div>
          <DialogFooter className="mt-5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={returnMutation.isPending}
              onClick={() => setConfirmAction(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!selectedReturnCandidate || returnMutation.isPending}
              onClick={() => returnMutation.mutate()}
            >
              {returnMutation.isPending ? '处理中…' : '确认退回'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmAction === 'withdraw'}
        onOpenChange={(open) => !open && setConfirmAction(null)}
        title="确认撤回申请"
        description="撤回后当前审批流程将立即终止，待办任务将被取消。"
        confirmLabel="确认撤回"
        variant="destructive"
        loading={withdrawMutation.isPending}
        onConfirm={() => withdrawMutation.mutate()}
      />
    </>
  );
}
