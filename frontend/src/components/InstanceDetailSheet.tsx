import { useEffect, useMemo, useState } from 'react';
import Form from '@rjsf/shadcn';
import type { RJSFSchema } from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  BellRing,
  Check,
  CopyPlus,
  CornerUpLeft,
  MessageSquare,
  RotateCcw,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { MemberGroupPicker } from '@/components/composite/MemberGroupPicker';
import { FileAttachmentList } from '@/components/files/FileAttachmentList';
import {
  OA_RJSF_FIELDS,
  OA_RJSF_TEMPLATES,
  OA_RJSF_WIDGETS,
} from '@/components/rjsf-widgets';
import { StatusBadge } from '@/components/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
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
import { Textarea } from '@/components/ui/textarea';
import { api, type DirectoryUser } from '@/lib/api';
import { buildStageTitleMap, formatStageTitle } from '@/lib/stage-formatter';

interface InstanceDetailSheetProps {
  instanceId: string | null;
  onClose: () => void;
}

function isAttachmentList(
  val: unknown,
): val is Array<{ id: string; name: string; size?: number }> {
  return (
    Array.isArray(val) &&
    val.length > 0 &&
    val.every(
      (item) =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as { id?: unknown }).id === 'string' &&
        typeof (item as { name?: unknown }).name === 'string',
    )
  );
}

function isSubtableRows(
  val: unknown,
): val is Array<Record<string, unknown>> {
  return (
    Array.isArray(val) &&
    val.length > 0 &&
    val.every(
      (item) =>
        Boolean(item) &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        !(typeof (item as { id?: unknown }).id === 'string' &&
          typeof (item as { name?: unknown }).name === 'string'),
    )
  );
}

function formatFieldValue(
  val: unknown,
  isUserField?: boolean,
  resolveUserName?: (id: string) => string,
): string {
  if (typeof val === 'boolean') return val ? '是' : '否';
  if (val === null || val === undefined || val === '') return '—';
  if (isUserField && resolveUserName) {
    if (typeof val === 'string') return resolveUserName(val);
    if (Array.isArray(val)) {
      return val.map((id) => resolveUserName(String(id))).join('、') || '—';
    }
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return '—';
    if (val.every((item) => typeof item !== 'object' || item === null)) {
      return val.join('、');
    }
    return `共 ${val.length} 条明细`;
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([, v]) => String(v));
    return entries.length > 0 ? entries.join(' · ') : '—';
  }
  return String(val);
}

export function InstanceDetailSheet({
  instanceId,
  onClose,
}: InstanceDetailSheetProps) {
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
  const [actionError, setActionError] = useState<string | null>(null);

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
    queryKey: ['instance', instanceId],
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
  const userName = (id: string) => userMap.get(id)?.displayName ?? id;

  const detail = detailQuery.data;

  const stageTitleMap = useMemo(
    () => buildStageTitleMap(templatesQuery.data?.templates ?? []),
    [templatesQuery.data],
  );

  const activeTemplate = useMemo(
    () =>
      (templatesQuery.data?.templates ?? []).find(
        (t) => t.id === detail?.instance.templateId,
      ),
    [templatesQuery.data, detail?.instance.templateId],
  );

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
        (t) =>
          t.status === 'pending' &&
          t.assigneeId === meQuery.data?.user.localUserId,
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
        (t) =>
          t.status === 'pending' &&
          t.assigneeId === meQuery.data?.user.localUserId,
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
        (t) =>
          t.status === 'pending' &&
          t.assigneeId === meQuery.data?.user.localUserId,
      );
      if (!pendingTask) throw new Error('未找到当前用户的待办任务');
      return api.returnTask(instanceId!, {
        taskId: pendingTask.id,
        targetStageId: detail?.returnTargetStageId,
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
    onSuccess: (res) => {
      toast.success(`已向 ${res.remindedUserIds.length} 位待审批人发送催办提醒`);
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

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
    if (editableRjsf.rjsfKeys.length === 0) return;
    const timer = setTimeout(() => {
      for (const k of editableRjsf.rjsfKeys) {
        const el = document.querySelector(
          `[data-testid="editable-rjsf-section"] #root_${k}`,
        );
        if (el && !el.getAttribute('data-testid')) {
          el.setAttribute('data-testid', `editable-field-${k}`);
        }
      }
    }, 50);
    return () => clearTimeout(timer);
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
    setActionError(null);
    setConfirmAction('return');
  };

  return (
    <Sheet open={Boolean(instanceId)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent>
        <SheetHeader>
          <div className="flex items-center gap-3 pr-6">
            <SheetTitle>
              {String(
                detail?.instance.formData.title ??
                  detail?.instance.formData.subject ??
                  '审批单详情',
              )}
            </SheetTitle>
            {detail && <StatusBadge status={detail.instance.status} />}
          </div>
          {detail && (
            <p className="text-xs text-muted-foreground">
              发起人：{userName(detail.instance.requesterId)} ·{' '}
              {new Date(detail.instance.createdAt).toLocaleString('zh-CN')}
            </p>
          )}
        </SheetHeader>

        {detailQuery.isLoading && (
          <div className="p-6 text-sm text-muted-foreground">加载详情中…</div>
        )}

        {detail && (
          <>
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {actionError && (
                <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {actionError}
                </div>
              )}

              <section className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  申请表单内容
                </h4>
                <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-4 text-sm">
                  {Array.from(
                    new Set(Object.keys(detail.instance.formData)),
                  )
                    .filter(
                      (k) =>
                        detail.fieldPermissions?.[k] !== 'hidden' &&
                        !editableKeys.includes(k),
                    )
                    .map((k) => {
                      const v = detail.instance.formData[k];
                      const schemaProps = (activeTemplate?.formSchema
                        ?.properties ?? {}) as Record<string, unknown>;
                      const propDef = (schemaProps[k] ?? {}) as Record<
                        string,
                        unknown
                      >;
                      const xOa = (propDef['x-oa'] ?? {}) as {
                        controlType?: string;
                      };
                      const isUserField = xOa.controlType === 'user';
                      const subtable = isSubtableRows(v);
                      const subtableCols = subtable
                        ? Object.entries(
                            ((
                              (propDef.items as Record<string, unknown>)
                                ?.properties ?? {}
                            ) as Record<string, { title?: string }>),
                          )
                        : [];
                      return (
                        <div
                          key={k}
                          className={
                            subtable ? 'col-span-2 space-y-1.5' : 'space-y-1'
                          }
                        >
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <span>{fieldLabelMap.get(k) ?? k}</span>
                          </div>
                          {isAttachmentList(v) ? (
                            <div className="col-span-2">
                              <FileAttachmentList files={v} />
                            </div>
                          ) : subtable ? (
                            <div className="overflow-x-auto rounded-md border bg-background">
                              <Table>
                                <TableHeader>
                                  <TableRow>
                                    <TableHead className="w-10 text-center text-xs">
                                      #
                                    </TableHead>
                                    {(subtableCols.length > 0
                                      ? subtableCols
                                      : Object.keys(v[0] ?? {}).map((ck) => [
                                          ck,
                                          { title: ck },
                                        ] as const)
                                    ).map(([ck, cdef]) => (
                                      <TableHead key={ck} className="text-xs">
                                        {cdef.title || ck}
                                      </TableHead>
                                    ))}
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {v.map((row, rIdx) => (
                                    <TableRow key={rIdx}>
                                      <TableCell className="text-center text-xs text-muted-foreground">
                                        {rIdx + 1}
                                      </TableCell>
                                      {(subtableCols.length > 0
                                        ? subtableCols
                                        : Object.keys(v[0] ?? {}).map((ck) => [
                                            ck,
                                            { title: ck },
                                          ] as const)
                                      ).map(([ck]) => (
                                        <TableCell
                                          key={ck}
                                          className="text-xs tabular-nums"
                                        >
                                          {row[ck] === undefined ||
                                          row[ck] === null ||
                                          row[ck] === ''
                                            ? '—'
                                            : String(row[ck])}
                                        </TableCell>
                                      ))}
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            </div>
                          ) : (
                            <div className="font-medium break-words">
                              {formatFieldValue(v, isUserField, userName)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>

                {editableKeys.length > 0 && (
                  <div
                    data-testid="editable-rjsf-section"
                    className="rounded-lg border border-primary/20 bg-card p-4 space-y-3"
                  >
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
                          const data = (evt.formData ?? {}) as Record<
                            string,
                            unknown
                          >;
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
                )}
              </section>

              <Separator />

              <section className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  审批任务轨迹
                </h4>
                <div className="relative pl-5 space-y-3 before:absolute before:left-1.5 before:top-2 before:bottom-2 before:w-px before:bg-border">
                  {detail.tasks.map((t) => {
                    const name = userName(t.assigneeId);
                    return (
                      <div
                        key={t.id}
                        className="relative flex items-start justify-between gap-3 rounded-lg border bg-card p-3.5 text-sm shadow-2xs"
                      >
                        <span
                          className={
                            t.status === 'approved'
                              ? 'absolute -left-5 top-4 h-3 w-3 rounded-full border-2 border-background bg-emerald-500'
                              : t.status === 'rejected'
                                ? 'absolute -left-5 top-4 h-3 w-3 rounded-full border-2 border-background bg-destructive'
                                : t.status === 'pending'
                                  ? 'absolute -left-5 top-4 h-3 w-3 rounded-full border-2 border-background bg-amber-500'
                                  : 'absolute -left-5 top-4 h-3 w-3 rounded-full border-2 border-background bg-muted-foreground/40'
                          }
                        />
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                            {name.slice(0, 1)}
                          </div>
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex items-center gap-1.5 font-medium">
                              <span>{name}</span>
                              {t.taskType === 'handling' && (
                                <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                                  办理
                                </Badge>
                              )}
                              <span className="text-xs font-normal text-muted-foreground">
                                {formatStageTitle(t.stageId, stageTitleMap)}
                              </span>
                            </div>
                            {t.transferredFrom && (
                              <div className="text-xs text-muted-foreground">
                                由 {userName(t.transferredFrom)} 转交
                              </div>
                            )}
                            {t.comment && (
                              <div className="rounded bg-muted/50 px-2 py-1 text-xs text-foreground/85">
                                意见：{t.comment}
                              </div>
                            )}
                            {t.handledAt && (
                              <div className="text-[11px] text-muted-foreground">
                                {new Date(t.handledAt).toLocaleString('zh-CN')}
                              </div>
                            )}
                          </div>
                        </div>
                        <StatusBadge status={t.status} />
                      </div>
                    );
                  })}
                  {(detail.upcomingStages ?? []).map((stage, idx) => {
                    const assigneeText =
                      stage.assigneeIds.length > 0
                        ? stage.assigneeIds.map((id) => userName(id)).join('、')
                        : stage.unresolved
                          ? '待定'
                          : '未匹配';
                    return (
                      <div
                        key={`upcoming-${stage.id}-${idx}`}
                        data-testid={`upcoming-stage-${stage.id}`}
                        className="relative flex items-center justify-between gap-3 rounded-lg border border-dashed bg-muted/20 p-3 text-sm"
                      >
                        <span className="absolute -left-5 top-4 h-3 w-3 rounded-full border-2 border-dashed border-muted-foreground/50 bg-background" />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5 font-medium text-muted-foreground">
                            <span>{stage.name}</span>
                            <span className="text-xs font-normal">
                              ({assigneeText})
                            </span>
                          </div>
                        </div>
                        <Badge variant="outline" className="text-[11px] text-muted-foreground">
                          {stage.kind === 'cc' ? '预计抄送' : '待流转'}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              </section>

              <Separator />

              <section className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  评论与沟通 ({detail.comments.length})
                </h4>
                <div className="space-y-2">
                  {detail.comments.map((c) => (
                    <div key={c.id} className="rounded-md bg-muted/40 p-3 text-sm">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">
                          {userName(c.authorId)}
                        </span>
                        <span>
                          {new Date(c.createdAt).toLocaleString('zh-CN')}
                        </span>
                      </div>
                      <p className="mt-1">{c.content}</p>
                    </div>
                  ))}
                </div>
                {detail.actionPermissions?.comment !== false && (
                  <div className="flex gap-2">
                    <Textarea
                      placeholder="发表评论…"
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                    />
                    <Button
                      variant="secondary"
                      className="shrink-0 self-end"
                      disabled={!commentText.trim() || commentMutation.isPending}
                      onClick={() => commentMutation.mutate()}
                    >
                      <MessageSquare className="h-4 w-4" />
                      发送
                    </Button>
                  </div>
                )}
              </section>
            </div>

            {(myPendingTask || canWithdraw || canRelaunch) && (
              <div className="border-t bg-card/95 p-4 space-y-3">
                {myPendingTask && (
                  <>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(preferencesQuery.data?.preferences.commonComments ?? []).map(
                        (preset) => (
                          <Button
                            key={preset}
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => {
                              setDecisionComment(preset);
                              if (actionError) setActionError(null);
                            }}
                          >
                            {preset}
                          </Button>
                        ),
                      )}
                    </div>
                    <Textarea
                      rows={2}
                      placeholder="填写审批意见（驳回时必填）"
                      value={decisionComment}
                      onChange={(e) => {
                        setDecisionComment(e.target.value);
                        if (actionError) setActionError(null);
                      }}
                    />
                    {showTransfer && (
                      <div className="flex items-center gap-2">
                        <div className="flex-1 min-w-0">
                          <MemberGroupPicker
                            mode="users-only"
                            users={(usersQuery.data?.users ?? []).filter(
                              (u) => u.id !== currentUserId,
                            )}
                            selectedUserIds={transferTarget ? [transferTarget] : []}
                            onChangeUsers={(ids) =>
                              setTransferTarget(ids[ids.length - 1] ?? '')
                            }
                            searchPlaceholder="搜索转交人…"
                          />
                        </div>
                        <Button
                          size="sm"
                          disabled={!transferTarget || transferMutation.isPending}
                          onClick={() => transferMutation.mutate()}
                        >
                          确认转交
                        </Button>
                      </div>
                    )}
                  </>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-2">
                    {myPendingTask && (
                      <>
                        {detail.actionPermissions?.approve !== false && (
                          <Button
                            data-testid="approve-btn"
                            disabled={decideMutation.isPending}
                            onClick={() => decideMutation.mutate('approved')}
                          >
                            <Check className="h-4 w-4" />
                            {myPendingTask.taskType === 'handling'
                              ? '完成办理'
                              : '同意'}
                          </Button>
                        )}
                        {detail.actionPermissions?.reject !== false && (
                          <Button
                            data-testid="reject-btn"
                            variant="destructive"
                            disabled={decideMutation.isPending}
                            onClick={handleRejectClick}
                          >
                            <X className="h-4 w-4" />
                            驳回
                          </Button>
                        )}
                        {detail.returnPolicy &&
                          detail.returnPolicy !== 'reject_end' && (
                            <Button
                              data-testid="return-btn"
                              variant="outline"
                              disabled={returnMutation.isPending}
                              onClick={handleReturnClick}
                            >
                              <CornerUpLeft className="h-4 w-4" />
                              退回
                            </Button>
                          )}
                        {detail.actionPermissions?.transfer !== false && (
                          <Button
                            variant="outline"
                            onClick={() => setShowTransfer((v) => !v)}
                          >
                            <ArrowRightLeft className="h-4 w-4" />
                            转交
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canWithdraw && (
                      <Button
                        variant="outline"
                        size="sm"
                        data-testid="remind-btn"
                        disabled={remindMutation.isPending}
                        onClick={() => remindMutation.mutate()}
                      >
                        <BellRing className="h-4 w-4" />
                        催办
                      </Button>
                    )}
                    {canRelaunch && (
                      <Button
                        variant="outline"
                        size="sm"
                        data-testid="relaunch-btn"
                        onClick={() => {
                          const targetId = detail.instance.id;
                          onClose();
                          void navigate(`/new?relaunchFrom=${targetId}`);
                        }}
                      >
                        <CopyPlus className="h-4 w-4" />
                        重新发起
                      </Button>
                    )}
                    {canWithdraw && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={withdrawMutation.isPending}
                        onClick={() => setConfirmAction('withdraw')}
                      >
                        <RotateCcw className="h-4 w-4" />
                        撤回申请
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </SheetContent>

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

      <ConfirmDialog
        open={confirmAction === 'return'}
        onOpenChange={(open) => !open && setConfirmAction(null)}
        title="确认退回审批"
        description={`将退回至前置审批节点重新处理。退回原因：「${decisionComment.trim()}」`}
        confirmLabel="确认退回"
        loading={returnMutation.isPending}
        onConfirm={() => returnMutation.mutate()}
      />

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
    </Sheet>
  );
}
