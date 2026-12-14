import { useSessionViewState } from '@/lib/view-state';
import { useState } from 'react';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { toast } from 'sonner';
import { InstanceDetailSheet } from '@/components/InstanceDetailSheet';
import {
  BellAnimatedIcon,
  CheckDrawIcon,
  StatefulButton,
} from '@/components/motion';
import { CountTick } from '@/components/motion/MotionPrimitives';
import { DataTablePagination } from '@/components/composite/DataTablePagination';
import { EmptyState } from '@/components/composite/EmptyState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import {
  MOTION_DURATION,
  MOTION_EASE,
  MOTION_SPRING,
  getStaggerDelay,
} from '@/lib/motion';

function getNotifCategoryLabel(type: string): string {
  if (type === 'cc') return '抄送';
  if (type === 'reminder' || type === 'task_overdue_reminder') return '催办';
  if (type === 'instance_approved' || type === 'instance_rejected') return '结果';
  return '待办';
}

export function NotificationsPage() {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useSessionViewState<'all' | 'unread'>('notifications:filter', 'all');
  const [category, setCategory] = useSessionViewState<'all' | 'task' | 'result' | 'cc' | 'reminder'>('notifications:category', 'all');
  const [page, setPage] = useSessionViewState('notifications:page', 1);
  const [pageSize, setPageSize] = useSessionViewState('notifications:pageSize', 10);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(
    null,
  );

  const [markAllSuccessCount, setMarkAllSuccessCount] = useState(0);

  const listQuery = useQuery({
    queryKey: ['notifications', filter, category, page, pageSize],
    queryFn: () =>
      api.listNotifications({
        unreadOnly: filter === 'unread',
        category,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      }),
  });

  const unreadCount = listQuery.data?.unreadCount ?? 0;
  const total = listQuery.data?.total ?? 0;

  const markReadMutation = useMutation({
    mutationKey: ['mark-notification-read'],
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
    onError: () => toast.error('标记已读失败，请重试。'),
  });

  const pendingReadIds = useMutationState({ filters: { mutationKey: ['mark-notification-read'], status: 'pending' }, select: mutation => mutation.state.variables as string });
  const markAllMutation = useMutation({
    mutationFn: api.markAllNotificationsRead,
    onSuccess: async () => {
      setMarkAllSuccessCount((c) => c + 1);
      toast.success('已将全部消息标为已读');
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: () => toast.error('批量标记已读失败，请重试。'),
  });

  const items = listQuery.data?.notifications ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">站内信</h1>
        {/* 批量已读与单条请求互斥，避免两种写入竞争同一批通知状态。 */}
        <StatefulButton
          size="sm"
          variant="outline"
          disabled={markAllMutation.isPending || pendingReadIds.length > 0 || unreadCount === 0}
          aria-busy={markAllMutation.isPending}
          loading={markAllMutation.isPending}
          successSignal={markAllSuccessCount}
          idleIcon={<CheckDrawIcon className="h-4 w-4" />}
          idleLabel="全部标为已读"
          loadingLabel="处理中…"
          successLabel="已全部标为已读"
          onClick={() => markAllMutation.mutate()}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={filter}
          onValueChange={(v) => {
            setFilter(v as 'all' | 'unread');
            setPage(1);
          }}
        >
          <TabsList>
            <TabsTrigger value="all">全部消息</TabsTrigger>
            <TabsTrigger value="unread" className="gap-1.5">
              <span>仅未读</span>
              {unreadCount > 0 && (
                <Badge
                  variant="secondary"
                  className="h-4 min-w-4 px-1 text-[10px]"
                >
                  <CountTick value={unreadCount} />
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <Select
          value={category}
          onValueChange={(v) => {
            setCategory(v as typeof category);
            setPage(1);
          }}
        >
          <SelectTrigger
            className="h-9 w-36 text-xs"
            data-testid="notification-category-filter"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部类型</SelectItem>
            <SelectItem value="task">待办与流转</SelectItem>
            <SelectItem value="result">审批结果</SelectItem>
            <SelectItem value="cc">抄送知悉</SelectItem>
            <SelectItem value="reminder">催办提醒</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        {listQuery.isLoading ? (
          Array.from({ length: 3 }).map((_, idx) => (
            <Card key={idx} className="p-4">
              <Skeleton className="h-10 w-full" />
            </Card>
          ))
        ) : listQuery.isError ? (
          <Card className="flex flex-col items-center justify-center gap-3 p-8 text-center">
            <p className="text-sm text-destructive">
              加载站内信失败：{listQuery.error.message}
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void listQuery.refetch()}
              disabled={listQuery.isFetching}
              aria-busy={listQuery.isFetching}
            >
              <RefreshCw data-oa-icon-motion="refresh" className={listQuery.isFetching ? 'h-3.5 w-3.5 motion-safe:animate-spin' : 'h-3.5 w-3.5'} />
              重新加载
            </Button>
          </Card>
        ) : items.length === 0 ? (
          <Card>
            <EmptyState
              icon={<BellAnimatedIcon className="h-5 w-5" />}
              title={filter === 'unread' ? '暂无未读消息' : '暂无站内信通知'}
              description="有新的待办提醒或审批进度变更时会第一时间通知你。"
            />
          </Card>
        ) : (
          <AnimatePresence mode="popLayout" initial={false}>
            {items.map((n, idx) => (
              <m.div
                key={n.id}
                layout="position"
                initial={{ opacity: 0, y: 10, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.97, y: -6 }}
                transition={{
                  layout: MOTION_SPRING.gentle,
                  duration: MOTION_DURATION.normal,
                  delay: getStaggerDelay(idx, 32, 192),
                  ease: MOTION_EASE.outExpo,
                }}
              >
                <Card
                  className="flex flex-col items-start justify-between gap-3 p-4 transition-[background-color,border-color,box-shadow,transform,scale] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] hover:-translate-y-0.5 hover:border-foreground/15 hover:bg-accent/30 hover:shadow-xs active:translate-y-0 active:scale-[0.99] motion-reduce:hover:translate-y-0 motion-reduce:active:scale-none cursor-pointer sm:flex-row sm:items-center sm:gap-4"
                  onClick={() => {
                    if (n.isRead === 0 && !pendingReadIds.includes(n.id) && !markAllMutation.isPending) markReadMutation.mutate(n.id);
                    setSelectedInstanceId(n.instanceId);
                  }}
                >
                  <div className="w-full min-w-0 space-y-1 sm:flex-1">
                    <div className="flex items-center gap-2">
                      {n.isRead === 0 && (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
                      )}
                      <Badge variant="outline" className="h-4 px-1.5 text-[10px] font-normal">
                        {getNotifCategoryLabel(n.type)}
                      </Badge>
                      <button
                        type="button"
                        className="min-w-0 cursor-pointer truncate rounded-sm text-left text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (n.isRead === 0 && !pendingReadIds.includes(n.id) && !markAllMutation.isPending) markReadMutation.mutate(n.id);
                          setSelectedInstanceId(n.instanceId);
                        }}
                      >{n.title}</button>
                      {n.isRead === 0 && <Badge variant="secondary">未读</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">{n.content}</p>
                  </div>
                  <div className="flex w-full shrink-0 flex-wrap items-center justify-end gap-3 sm:w-auto">
                    {n.isRead === 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        disabled={pendingReadIds.includes(n.id) || markAllMutation.isPending}
                        aria-busy={pendingReadIds.includes(n.id) || markAllMutation.isPending}
                        onClick={(e) => {
                          e.stopPropagation();
                          markReadMutation.mutate(n.id);
                        }}
                      >
                        <CheckDrawIcon className="h-3.5 w-3.5" />
                        {pendingReadIds.includes(n.id) ? '标记中…' : '标为已读'}
                      </Button>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {new Date(n.createdAt).toLocaleString('zh-CN')}
                    </span>
                  </div>
                </Card>
              </m.div>
            ))}
          </AnimatePresence>
        )}
      </div>

      <DataTablePagination
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(1);
        }}
      />

      <InstanceDetailSheet
        instanceId={selectedInstanceId}
        onClose={() => setSelectedInstanceId(null)}
      />
    </div>
  );
}
