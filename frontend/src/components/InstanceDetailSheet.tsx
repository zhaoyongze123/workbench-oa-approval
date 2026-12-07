import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Check, MessageSquare, RotateCcw, X } from 'lucide-react';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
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
import { Textarea } from '@/components/ui/textarea';
import { api, type DirectoryUser } from '@/lib/api';

interface InstanceDetailSheetProps {
  instanceId: string | null;
  onClose: () => void;
}

export function InstanceDetailSheet({
  instanceId,
  onClose,
}: InstanceDetailSheetProps) {
  const queryClient = useQueryClient();
  const [decisionComment, setDecisionComment] = useState('');
  const [commentText, setCommentText] = useState('');
  const [transferTarget, setTransferTarget] = useState('');
  const [showTransfer, setShowTransfer] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
  const usersQuery = useQuery({ queryKey: ['users'], queryFn: api.listUsers });
  const detailQuery = useQuery({
    queryKey: ['instance', instanceId],
    queryFn: () => api.getInstance(instanceId!),
    enabled: Boolean(instanceId),
  });

  const userMap = new Map<string, DirectoryUser>(
    (usersQuery.data?.users ?? []).map((u) => [u.id, u]),
  );
  const userName = (id: string) => userMap.get(id)?.displayName ?? id;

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
      return api.decideTask(instanceId!, {
        taskId: pendingTask.id,
        decision,
        comment: decisionComment || undefined,
      });
    },
    onSuccess: async () => {
      setDecisionComment('');
      setActionError(null);
      await invalidateAll();
    },
    onError: (err) => setActionError(err.message),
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
        comment: decisionComment || undefined,
      });
    },
    onSuccess: async () => {
      setShowTransfer(false);
      setTransferTarget('');
      setDecisionComment('');
      setActionError(null);
      await invalidateAll();
    },
    onError: (err) => setActionError(err.message),
  });

  const withdrawMutation = useMutation({
    mutationFn: () => api.withdrawInstance(instanceId!),
    onSuccess: async () => {
      setActionError(null);
      await invalidateAll();
    },
    onError: (err) => setActionError(err.message),
  });

  const commentMutation = useMutation({
    mutationFn: () => api.addComment(instanceId!, commentText),
    onSuccess: async () => {
      setCommentText('');
      setActionError(null);
      await invalidateAll();
    },
    onError: (err) => setActionError(err.message),
  });

  const detail = detailQuery.data;
  const currentUserId = meQuery.data?.user.localUserId;
  const myPendingTask = detail?.tasks.find(
    (t) => t.status === 'pending' && t.assigneeId === currentUserId,
  );
  const canWithdraw =
    detail?.instance.status === 'pending' &&
    detail.instance.requesterId === currentUserId;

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
              单号：{detail.instance.id.slice(0, 8)} · 发起人：
              {userName(detail.instance.requesterId)} ·{' '}
              {new Date(detail.instance.createdAt).toLocaleString('zh-CN')}
            </p>
          )}
        </SheetHeader>

        {detailQuery.isLoading && (
          <div className="p-6 text-sm text-muted-foreground">加载详情中…</div>
        )}

        {detail && (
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
                {Object.entries(detail.instance.formData).map(([k, v]) => (
                  <div key={k} className="space-y-0.5">
                    <div className="text-xs text-muted-foreground">{k}</div>
                    <div className="font-medium break-words">
                      {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <Separator />

            <section className="space-y-3">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                审批任务轨迹
              </h4>
              <div className="relative pl-5 space-y-3 before:absolute before:left-1.5 before:top-2 before:bottom-2 before:w-px before:bg-border">
                {detail.tasks.map((t) => (
                  <div
                    key={t.id}
                    className="relative flex items-start justify-between rounded-lg border bg-card p-3.5 text-sm shadow-2xs"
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
                    <div className="space-y-0.5">
                      <div className="font-medium">
                        {userName(t.assigneeId)}
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          {t.stageId}
                        </span>
                      </div>
                      {t.transferredFrom && (
                        <div className="text-xs text-muted-foreground">
                          由 {userName(t.transferredFrom)} 转交
                        </div>
                      )}
                      {t.comment && (
                        <div className="text-xs text-foreground/80">
                          意见：{t.comment}
                        </div>
                      )}
                    </div>
                    <StatusBadge status={t.status} />
                  </div>
                ))}
              </div>
            </section>

            {myPendingTask && (
              <>
                <Separator />
                <section className="space-y-3 rounded-lg border bg-card p-4">
                  <h4 className="text-sm font-semibold">审批处理</h4>
                  <Textarea
                    placeholder="填写审批意见（可选）"
                    value={decisionComment}
                    onChange={(e) => setDecisionComment(e.target.value)}
                  />
                  {showTransfer && (
                    <div className="flex items-center gap-2">
                      <Select value={transferTarget} onValueChange={setTransferTarget}>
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
                  <div className="flex flex-wrap gap-2">
                    <Button
                      data-testid="approve-btn"
                      disabled={decideMutation.isPending}
                      onClick={() => decideMutation.mutate('approved')}
                    >
                      <Check className="h-4 w-4" />
                      同意
                    </Button>
                    <Button
                      data-testid="reject-btn"
                      variant="destructive"
                      disabled={decideMutation.isPending}
                      onClick={() => decideMutation.mutate('rejected')}
                    >
                      <X className="h-4 w-4" />
                      驳回
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setShowTransfer((v) => !v)}
                    >
                      <ArrowRightLeft className="h-4 w-4" />
                      转交
                    </Button>
                  </div>
                </section>
              </>
            )}

            {canWithdraw && (
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={withdrawMutation.isPending}
                  onClick={() => withdrawMutation.mutate()}
                >
                  <RotateCcw className="h-4 w-4" />
                  撤回申请
                </Button>
              </div>
            )}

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
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
