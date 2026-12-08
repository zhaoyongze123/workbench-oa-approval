import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  Check,
  MessageSquare,
  RotateCcw,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
  const queryClient = useQueryClient();
  const [decisionComment, setDecisionComment] = useState('');
  const [editedFields, setEditedFields] = useState<Record<string, unknown>>({});
  const [commentText, setCommentText] = useState('');
  const [transferTarget, setTransferTarget] = useState('');
  const [showTransfer, setShowTransfer] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    'reject' | 'withdraw' | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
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

  const currentUserId = meQuery.data?.user.localUserId;
  const myPendingTask = detail?.tasks.find(
    (t) => t.status === 'pending' && t.assigneeId === currentUserId,
  );
  const canWithdraw =
    detail?.instance.status === 'pending' &&
    detail.instance.requesterId === currentUserId;

  const handleRejectClick = () => {
    if (!decisionComment.trim()) {
      setActionError('请先填写驳回原因，再点击「驳回」。');
      return;
    }
    setActionError(null);
    setConfirmAction('reject');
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
                    new Set([
                      ...Object.keys(detail.instance.formData),
                      ...Object.entries(detail.fieldPermissions ?? {})
                        .filter(([, perm]) => perm === 'editable')
                        .map(([key]) => key),
                    ]),
                  )
                    .filter((k) => detail.fieldPermissions?.[k] !== 'hidden')
                    .map((k) => {
                      const v = detail.instance.formData[k];
                      const isEditable =
                        Boolean(myPendingTask) &&
                        detail.fieldPermissions?.[k] === 'editable';
                      const currentVal =
                        k in editedFields ? editedFields[k] : v;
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
                            {isEditable && (
                              <Badge variant="outline" className="h-4 px-1 text-[10px]">
                                可编辑
                              </Badge>
                            )}
                          </div>
                          {isEditable ? (
                            <Input
                              data-testid={`editable-field-${k}`}
                              className="h-8 text-xs"
                              value={
                                currentVal === null || currentVal === undefined
                                  ? ''
                                  : String(currentVal)
                              }
                              onChange={(e) => {
                                const raw = e.target.value;
                                const nextVal =
                                  typeof v === 'number' && raw !== ''
                                    ? Number(raw)
                                    : raw;
                                setEditedFields((prev) => ({
                                  ...prev,
                                  [k]: Number.isNaN(nextVal) ? raw : nextVal,
                                }));
                              }}
                            />
                          ) : isAttachmentList(v) ? (
                            <div className="flex flex-wrap gap-1.5">
                              {v.map((file) => (
                                <a
                                  key={file.id}
                                  href={`/api/attachments/${file.id}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded border bg-background px-2 py-0.5 text-xs font-medium text-primary hover:underline"
                                >
                                  {file.name}
                                </a>
                              ))}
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

            {(myPendingTask || canWithdraw) && (
              <div className="border-t bg-card/95 p-4 space-y-3">
                {myPendingTask && (
                  <>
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
                        <Select
                          value={transferTarget}
                          onValueChange={setTransferTarget}
                        >
                          <SelectTrigger className="h-9 flex-1 text-sm">
                            <SelectValue placeholder="选择转交人…" />
                          </SelectTrigger>
                          <SelectContent>
                            {(usersQuery.data?.users ?? [])
                              .filter((u) => u.id !== currentUserId)
                              .map((u) => (
                                <SelectItem key={u.id} value={u.id}>
                                  {u.displayName}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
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
