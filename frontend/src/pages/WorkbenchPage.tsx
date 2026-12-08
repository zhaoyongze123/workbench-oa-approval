import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { Plus, RefreshCw, Search, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { InstanceDetailSheet } from '@/components/InstanceDetailSheet';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState } from '@/components/composite/EmptyState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { buildStageTitleMap, formatStageTitle } from '@/lib/stage-formatter';

const PAGE_SIZE = 10;

const EMPTY_SCOPE_MESSAGES: Record<string, string> = {
  todo: '暂无待你审批的任务',
  done: '暂无已处理的审批记录',
  initiated: '你还没有发起过审批',
  all: '暂无符合条件的审批记录',
};

export function WorkbenchPage() {
  const [scope, setScope] = useState<'todo' | 'done' | 'initiated' | 'all'>('todo');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const usersQuery = useQuery({ queryKey: ['users'], queryFn: api.listUsers });
  const templatesQuery = useQuery({
    queryKey: ['templates'],
    queryFn: api.listTemplates,
  });

  const todoCountQuery = useQuery({
    queryKey: ['instances', 'todo-count'],
    queryFn: () => api.listInstances({ scope: 'todo', limit: 1, offset: 0 }),
  });

  const listQuery = useQuery({
    queryKey: ['instances', scope, statusFilter, debouncedSearch, page],
    queryFn: () =>
      api.listInstances({
        scope,
        status: statusFilter || undefined,
        search: debouncedSearch || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      }),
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

  const filteredRows = listQuery.data?.items ?? [];
  const todoCount = todoCountQuery.data?.total ?? 0;

  const columns = useMemo<ColumnDef<InstanceSummary>[]>(
    () => [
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
          <div className="font-medium">{String(ctx.getValue())}</div>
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
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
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
    ],
    [tplMap, userMap, stageTitleMap],
  );

  const table = useReactTable({
    data: filteredRows,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">审批工作台</h1>
        <Button asChild size="sm">
          <Link to="/new">
            <Plus className="h-4 w-4" />
            发起审批
          </Link>
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={scope}
          onValueChange={(v) => {
            setScope(v as typeof scope);
            setPage(0);
          }}
        >
          <TabsList>
            <TabsTrigger value="todo" className="gap-1.5">
              <span>待我审批</span>
              {todoCount > 0 && (
                <Badge
                  variant="secondary"
                  className="h-4 min-w-4 px-1 text-[10px]"
                >
                  {todoCount}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="done">我已审批</TabsTrigger>
            <TabsTrigger value="initiated">我发起的</TabsTrigger>
            <TabsTrigger value="all">全部可见</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex items-center gap-2">
          <div className="relative w-60">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="搜索标题或单号…"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setPage(0);
              }}
              className="pl-8 pr-8"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => {
                  setSearchInput('');
                  setDebouncedSearch('');
                  setPage(0);
                }}
                className="absolute right-2 top-2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <Select
            value={statusFilter || 'all'}
            onValueChange={(v) => {
              setStatusFilter(v === 'all' ? '' : v);
              setPage(0);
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

      {listQuery.isError ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-8 text-center">
          <p className="text-sm text-destructive">
            加载审批列表失败：{listQuery.error.message}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void listQuery.refetch()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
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
          <TableBody>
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
                    title={EMPTY_SCOPE_MESSAGES[scope] ?? '暂无审批记录'}
                    description="你可以发起新的审批申请，或切换其他视图查看历史记录。"
                    action={
                      scope === 'todo' || scope === 'initiated' ? (
                        <Button asChild size="sm">
                          <Link to="/new">去发起审批</Link>
                        </Button>
                      ) : undefined
                    }
                  />
                </TableCell>
              </TableRow>
            ) : (
              table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-testid={`instance-row-${row.original.id}`}
                  className="cursor-pointer"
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

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>
          第 {page + 1} / {totalPages} 页 · 共 {total} 条记录
        </span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >
            上一页
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={(page + 1) * PAGE_SIZE >= total}
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </Button>
        </div>
      </div>

      <InstanceDetailSheet
        instanceId={selectedId}
        onClose={() => setSelectedId(null)}
      />
    </div>
  );
}
