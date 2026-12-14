import { useSessionViewState } from '@/lib/view-state';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { RefreshCw, Search, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { InstanceDetailSheet } from '@/components/InstanceDetailSheet';
import { CheckDrawIcon, PlusAnimatedIcon } from '@/components/motion';
import { CountTick, PresenceSlide } from '@/components/motion/MotionPrimitives';
import { StatusBadge } from '@/components/StatusBadge';
import { DataTablePagination } from '@/components/composite/DataTablePagination';
import { EmptyState } from '@/components/composite/EmptyState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, type DirectoryUser, type InstanceSummary } from '@/lib/api';
import { shouldIgnoreShortcutTarget } from '@/lib/motion';
import { buildStageTitleMap, formatStageTitle } from '@/lib/stage-formatter';
import { cn } from '@/lib/utils';

const EMPTY_SCOPE_MESSAGES: Record<string, string> = {
  todo: '暂无待你审批的任务',
  done: '暂无已处理的审批记录',
  initiated: '你还没有发起过审批',
  cc: '暂无抄送给你的审批单',
  all: '暂无符合条件的审批记录',
};

export function WorkbenchPage() {
  const queryClient = useQueryClient();
  const [scope, setScope] = useSessionViewState<'todo' | 'done' | 'initiated' | 'cc' | 'all'>('workbench:scope', 'todo');
  const [scopeOwnerUserId, setScopeOwnerUserId] = useSessionViewState<string | null>('workbench:scopeOwnerUserId', null);
  const [templateFilter, setTemplateFilter] = useSessionViewState<string>('workbench:templateFilter', '');
  const [statusFilter, setStatusFilter] = useSessionViewState<string>('workbench:statusFilter', '');
  const [searchInput, setSearchInput] = useSessionViewState('workbench:searchInput', '');
  const [debouncedSearch, setDebouncedSearch] = useState(() => searchInput.trim());
  const [page, setPage] = useSessionViewState('workbench:page', 1);
  const [pageSize, setPageSize] = useSessionViewState('workbench:pageSize', 10);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedItems, setSelectedItems] = useState<Record<string, string>>({});
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [nowMs] = useState(() => Date.now());
  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
  const currentUserId = meQuery.data?.user.localUserId;
  const preferencesQuery = useQuery({
    queryKey: ['me-preferences', currentUserId],
    queryFn: api.getPersonalPreferences,
    enabled: Boolean(currentUserId),
  });
  const activeScope = scopeOwnerUserId === currentUserId
    ? scope
    : preferencesQuery.data?.preferences.defaultWorkbench ?? 'todo';

  useEffect(() => {
    const preferredScope = preferencesQuery.data?.preferences.defaultWorkbench;
    if (currentUserId && preferredScope && scopeOwnerUserId !== currentUserId) {
      setScope(preferredScope);
      setScopeOwnerUserId(currentUserId);
    }
  }, [currentUserId, preferencesQuery.data, scopeOwnerUserId, setScope, setScopeOwnerUserId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || document.querySelector('[role="dialog"][data-state="open"]')) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (shouldIgnoreShortcutTarget(target?.tagName, Boolean(target?.isContentEditable))) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const usersQuery = useQuery({ queryKey: ['users'], queryFn: api.listUsers });
  const templatesQuery = useQuery({
    queryKey: ['templates'],
    queryFn: api.listTemplates,
  });

  const summaryQuery = useQuery({
    queryKey: ['instances', 'workbench-summary'],
    queryFn: api.getWorkbenchSummary,
  });

  const listQuery = useQuery({
    queryKey: [
      'instances',
      activeScope,
      templateFilter,
      statusFilter,
      debouncedSearch,
      page,
      pageSize,
    ],
    queryFn: () =>
      api.listInstances({
        scope: activeScope,
        templateId: templateFilter || undefined,
        status: statusFilter || undefined,
        search: debouncedSearch || undefined,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      }),
  });

  useEffect(() => {
    setSelectedItems({});
  }, [activeScope, templateFilter, statusFilter, debouncedSearch, page, pageSize]);

  const batchApproveMutation = useMutation({
    mutationFn: () => {
      const items = Object.entries(selectedItems).map(([instanceId, taskId]) => ({
        instanceId,
        taskId,
      }));
      return api.batchApprove({ items, comment: '批量同意' });
    },
    onSuccess: async (res) => {
      setBatchConfirmOpen(false);
      setSelectedItems({});
      if (res.failedCount === 0) {
        toast.success(`已批量同意 ${res.succeededCount} 条审批`);
      } else {
        toast.warning(
          `批量处理完成：成功 ${res.succeededCount} 条，失败 ${res.failedCount} 条`,
        );
      }
      await queryClient.invalidateQueries({ queryKey: ['instances'] });
    },
    onError: (err) => {
      setBatchConfirmOpen(false);
      toast.error(`批量审批失败：${err.message}`);
    },
  });

  const userMap = useMemo(
    () =>
      new Map<string, DirectoryUser>(
        (usersQuery.data?.users ?? []).map((u) => [u.id, u]),
      ),
    [usersQuery.data],
  );
  const tplMap = useMemo(
    () =>
      new Map((templatesQuery.data?.templates ?? []).map((t) => [t.id, t.name])),
    [templatesQuery.data],
  );
  const stageTitleMap = useMemo(
    () => buildStageTitleMap(templatesQuery.data?.templates ?? []),
    [templatesQuery.data],
  );

  const filteredRows = useMemo(() => listQuery.data?.items ?? [], [listQuery.data]);

  const selectableTodoRows = useMemo(
    () =>
      activeScope === 'todo'
        ? filteredRows.filter((r) => Boolean(r.myPendingTaskId))
        : [],
    [activeScope, filteredRows],
  );
  const allTodoSelected =
    selectableTodoRows.length > 0 &&
    selectableTodoRows.every((r) => Boolean(selectedItems[r.id]));
  const selectedCount = Object.keys(selectedItems).length;

  const columns = useMemo<ColumnDef<InstanceSummary>[]>(() => {
    const baseCols: ColumnDef<InstanceSummary>[] = [
      {
        header: '申请标题',
        accessorFn: (row) =>
          String(
            row.formData.title ??
              row.formData.subject ??
              row.formData.reason ??
              row.id.slice(0, 8),
          ),
        cell: (ctx) => (
          <button
            type="button"
            className="cursor-pointer rounded-sm text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={(event) => {
              event.stopPropagation();
              setSelectedId(ctx.row.original.id);
            }}
          >
            {String(ctx.getValue())}
          </button>
        ),
      },
      {
        header: '审批类型',
        accessorFn: (row) => tplMap.get(row.templateId) ?? '审批单',
      },
      {
        header: '发起人',
        accessorFn: (row) =>
          userMap.get(row.requesterId)?.displayName ?? row.requesterId,
      },
      {
        header: '当前环节',
        accessorFn: (row) => formatStageTitle(row.currentStageId, stageTitleMap),
      },
      {
        header: '状态',
        cell: ({ row }) => {
          const dueAt = row.original.myPendingDueAt;
          const dueMs = dueAt ? new Date(dueAt).getTime() : null;
          const isOverdue = dueMs !== null && dueMs < nowMs;
          const isDueSoon =
            dueMs !== null && !isOverdue && dueMs - nowMs <= 4 * 60 * 60 * 1000;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge status={row.original.status} />
              {activeScope === 'todo' && isOverdue && (
                <Badge variant="destructive" className="text-[10px]">
                  已超时
                </Badge>
              )}
              {activeScope === 'todo' && isDueSoon && (
                <Badge variant="outline" className="text-[10px]">
                  即将超时
                </Badge>
              )}
            </div>
          );
        },
      },
      {
        header: '发起时间',
        accessorFn: (row) => new Date(row.createdAt).toLocaleString('zh-CN'),
        cell: (ctx) => (
          <span className="text-xs text-muted-foreground">
            {String(ctx.getValue())}
          </span>
        ),
      },
    ];

    if (activeScope !== 'todo' || selectableTodoRows.length === 0) {
      return baseCols;
    }

    const selectCol: ColumnDef<InstanceSummary> = {
      id: 'select',
      header: () => (
        <div onClick={(e) => e.stopPropagation()}>
          <Checkbox
            aria-label="全选当前页待办"
            checked={allTodoSelected}
            onCheckedChange={(checked) => {
              if (checked) {
                const next: Record<string, string> = {};
                for (const r of selectableTodoRows) {
                  if (r.myPendingTaskId) next[r.id] = r.myPendingTaskId;
                }
                setSelectedItems(next);
              } else {
                setSelectedItems({});
              }
            }}
          />
        </div>
      ),
      cell: ({ row }) => {
        const taskId = row.original.myPendingTaskId;
        if (!taskId) return null;
        return (
          <div onClick={(e) => e.stopPropagation()}>
            <Checkbox
              aria-label={`选择审批单 ${row.original.id}`}
              data-testid={`todo-checkbox-${row.original.id}`}
              checked={Boolean(selectedItems[row.original.id])}
              onCheckedChange={(checked) => {
                setSelectedItems((prev) => {
                  const next = { ...prev };
                  if (checked) {
                    next[row.original.id] = taskId;
                  } else {
                    delete next[row.original.id];
                  }
                  return next;
                });
              }}
            />
          </div>
        );
      },
    };

    return [selectCol, ...baseCols];
  }, [
    activeScope,
    allTodoSelected,
    selectableTodoRows,
    selectedItems,
    tplMap,
    userMap,
    stageTitleMap,
    nowMs,
  ]);

  const table = useReactTable({
    data: filteredRows,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const total = listQuery.data?.total ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">审批工作台</h1>
        <Button asChild size="sm">
          <Link to="/new">
            <PlusAnimatedIcon className="h-4 w-4" />
            发起审批
          </Link>
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={activeScope}
          onValueChange={(v) => {
            setScope(v as typeof scope);
            setScopeOwnerUserId(currentUserId ?? null);
            setPage(1);
          }}
        >
          <TabsList>
            <TabsTrigger value="todo" className="gap-1.5">
              <span>待我审批</span>
              {(summaryQuery.data?.todo ?? 0) > 0 && (
                <Badge
                  variant="secondary"
                  className="h-4 min-w-4 px-1 text-[10px]"
                >
                  <CountTick value={summaryQuery.data?.todo ?? 0} />
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="done">我已审批</TabsTrigger>
            <TabsTrigger value="initiated" className="gap-1.5">
              <span>我发起的</span>
              {(summaryQuery.data?.initiated ?? 0) > 0 && (
                <Badge
                  variant="secondary"
                  className="h-4 min-w-4 px-1 text-[10px]"
                >
                  <CountTick value={summaryQuery.data?.initiated ?? 0} />
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="cc" data-testid="tab-cc" className="gap-1.5">
              <span>抄送我的</span>
              {(summaryQuery.data?.cc ?? 0) > 0 && (
                <Badge
                  variant="secondary"
                  className="h-4 min-w-4 px-1 text-[10px]"
                >
                  <CountTick value={summaryQuery.data?.cc ?? 0} />
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="all">全部可见</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-2">
          <div className="group/search relative w-56">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground transition-[color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] group-focus-within/search:scale-105 group-focus-within/search:text-foreground" />
            <Input
              ref={searchInputRef}
              placeholder="搜索标题或单号…"
              value={searchInput}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (searchInput) {
                    setSearchInput('');
                    setDebouncedSearch('');
                    setPage(1);
                  }
                  e.currentTarget.blur();
                }
              }}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setPage(1);
              }}
              className="pl-8 pr-8"
            />
            {searchInput ? (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => {
                  setSearchInput('');
                  setDebouncedSearch('');
                  setPage(1);
                }}
                className="absolute right-2 top-2 rounded-sm p-0.5 text-muted-foreground transition-[color,transform,scale] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] hover:text-foreground active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                <X data-oa-icon-motion="close" className="h-3.5 w-3.5" />
              </button>
            ) : !searchFocused ? (
              <kbd
                aria-hidden="true"
                className="pointer-events-none absolute right-2 top-2 hidden h-5 min-w-5 items-center justify-center rounded border border-border bg-muted/70 px-1 font-mono text-[10px] font-medium text-muted-foreground sm:inline-flex"
              >
                /
              </kbd>
            ) : null}
          </div>
          <Select
            value={templateFilter || 'all'}
            onValueChange={(v) => {
              setTemplateFilter(v === 'all' ? '' : v);
              setPage(1);
            }}
          >
            <SelectTrigger
              className="h-9 w-36 text-sm"
              data-testid="template-filter-trigger"
            >
              <SelectValue placeholder="全部类型" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部类型</SelectItem>
              {(templatesQuery.data?.templates ?? []).map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={statusFilter || 'all'}
            onValueChange={(v) => {
              setStatusFilter(v === 'all' ? '' : v);
              setPage(1);
            }}
          >
            <SelectTrigger className="h-9 w-32 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部状态</SelectItem>
              <SelectItem value="pending">审批中</SelectItem>
              <SelectItem value="approved">已通过</SelectItem>
              <SelectItem value="rejected">已驳回</SelectItem>
              <SelectItem value="withdrawn">已撤回</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <PresenceSlide show={activeScope === 'todo' && selectedCount > 0}>
        <div
          data-testid="batch-action-bar"
          className="flex items-center justify-between rounded-lg border bg-muted/40 px-4 py-2.5 text-sm"
        >
          <span className="text-muted-foreground">
            已选择 <CountTick value={selectedCount} className="font-medium text-foreground" /> 条待办
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelectedItems({})}
            >
              取消选择
            </Button>
            <Button
              size="sm"
              data-testid="batch-approve-btn"
              disabled={batchApproveMutation.isPending}
              onClick={() => setBatchConfirmOpen(true)}
            >
              <CheckDrawIcon className="h-4 w-4" />
              批量同意
            </Button>
          </div>
        </div>
      </PresenceSlide>

      {listQuery.isError ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-8 text-center">
          <p className="text-sm text-destructive">
            加载审批列表失败：{listQuery.error.message}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void listQuery.refetch()}
            disabled={listQuery.isFetching}
            aria-busy={listQuery.isFetching}
          >
            <RefreshCw data-oa-icon-motion="refresh" className={cn('h-3.5 w-3.5', listQuery.isFetching && 'motion-safe:animate-spin')} />
            重新加载
          </Button>
        </div>
      ) : (
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <TableHead key={header.id}>
                    {flexRender(
                      header.column.columnDef.header,
                      header.getContext(),
                    )}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody
            aria-busy={listQuery.isFetching}
            className={cn(
              'transition-opacity duration-150 ease-[var(--ease-out-expo)]',
              listQuery.isFetching && !listQuery.isLoading ? 'opacity-65' : 'opacity-100',
            )}
          >
            {listQuery.isLoading ? (
              Array.from({ length: 3 }).map((_, idx) => (
                <TableRow key={idx}>
                  <TableCell colSpan={columns.length}>
                    <Skeleton className="h-5 w-full" />
                  </TableCell>
                </TableRow>
              ))
            ) : table.getRowModel().rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columns.length} className="p-0">
                  <EmptyState
                    title={templateFilter || statusFilter || debouncedSearch ? '没有符合筛选条件的审批记录' : EMPTY_SCOPE_MESSAGES[activeScope] ?? '暂无审批记录'}
                    description={templateFilter || statusFilter || debouncedSearch ? '尝试调整筛选条件或清空搜索。' : '你可以发起新的审批申请，或切换其他视图查看历史记录。'}
                    action={
                      templateFilter || statusFilter || debouncedSearch ? (
                        <Button size="sm" variant="outline" onClick={() => {
                          setTemplateFilter('');
                          setStatusFilter('');
                          setSearchInput('');
                          setDebouncedSearch('');
                          setPage(1);
                        }}>清空筛选</Button>
                      ) : activeScope === 'todo' || activeScope === 'initiated' ? (
                        <Button asChild size="sm">
                          <Link to="/new">去发起审批</Link>
                        </Button>
                      ) : undefined
                    }
                  />
                </TableCell>
              </TableRow>
            ) : (
              table.getRowModel().rows.map((row, idx) => (
                <TableRow
                  key={`${activeScope}-${page}-${row.original.id}`}
                  data-testid={`instance-row-${row.original.id}`}
                  className="oa-motion-row-in cursor-pointer"
                  style={
                    {
                      '--oa-row-delay': `${Math.min(idx * 28, 180)}ms`,
                    } as React.CSSProperties
                  }
                  onClick={() => setSelectedId(row.original.id)}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext(),
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}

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
        instanceId={selectedId}
        onClose={() => setSelectedId(null)}
      />

      <ConfirmDialog
        open={batchConfirmOpen}
        onOpenChange={setBatchConfirmOpen}
        title="确认批量同意"
        description={`确认批量同意已选中的 ${selectedCount} 条待办审批任务吗？`}
        confirmLabel="确认批量同意"
        loading={batchApproveMutation.isPending}
        onConfirm={() => batchApproveMutation.mutate()}
      />
    </div>
  );
}
