import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCheck, RefreshCw } from 'lucide-react';
import { InstanceDetailSheet } from '@/components/InstanceDetailSheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';

export function NotificationsPage() {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(
    null,
  );

  const listQuery = useQuery({
    queryKey: ['notifications', filter],
    queryFn: () => api.listNotifications(filter === 'unread'),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const markAllMutation = useMutation({
    mutationFn: api.markAllNotificationsRead,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const items = listQuery.data?.notifications ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">站内信</h1>
        <Button
          size="sm"
          variant="outline"
          disabled={markAllMutation.isPending || items.length === 0}
          onClick={() => markAllMutation.mutate()}
        >
          <CheckCheck className="h-4 w-4" />
          全部标为已读
        </Button>
      </div>

      <Tabs
        value={filter}
        onValueChange={(v) => setFilter(v as 'all' | 'unread')}
      >
        <TabsList>
          <TabsTrigger value="all">全部消息</TabsTrigger>
          <TabsTrigger value="unread">仅未读</TabsTrigger>
        </TabsList>
      </Tabs>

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
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重新加载
            </Button>
          </Card>
        ) : items.length === 0 ? (
          <Card className="p-8 text-center text-sm text-muted-foreground">
            {filter === 'unread' ? '暂无未读消息' : '暂无站内信通知'}
          </Card>
        ) : (
          items.map((n) => (
            <Card
              key={n.id}
              className="flex items-center justify-between gap-4 p-4 hover:bg-accent/30 transition-colors cursor-pointer"
              onClick={() => {
                if (n.isRead === 0) markReadMutation.mutate(n.id);
                setSelectedInstanceId(n.instanceId);
              }}
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  {n.isRead === 0 && (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
                  )}
                  <span className="text-sm font-medium truncate">{n.title}</span>
                  {n.isRead === 0 && <Badge variant="secondary">未读</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">{n.content}</p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {n.isRead === 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={(e) => {
                      e.stopPropagation();
                      markReadMutation.mutate(n.id);
                    }}
                  >
                    <Check className="h-3.5 w-3.5" />
                    标为已读
                  </Button>
                )}
                <span className="text-xs text-muted-foreground">
                  {new Date(n.createdAt).toLocaleString('zh-CN')}
                </span>
              </div>
            </Card>
          ))
        )}
      </div>

      <InstanceDetailSheet
        instanceId={selectedInstanceId}
        onClose={() => setSelectedInstanceId(null)}
      />
    </div>
  );
}
