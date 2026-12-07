import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { Plus, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { InstanceDetailSheet } from '@/components/InstanceDetailSheet';
import { StatusBadge } from '@/components/StatusBadge';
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

const PAGE_SIZE = 10;

export function WorkbenchPage() {
  const [scope, setScope] = useState<'todo' | 'done' | 'initiated' | 'all'>('todo');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const usersQuery = useQuery({ queryKey: ['users'], queryFn: api.listUsers });
  const templatesQuery = useQuery({
    queryKey: ['templates'],
    queryFn: api.listTemplates,
  });

  const listQuery = useQuery({
    queryKey: ['instances', scope, statusFilter, search, page],
    queryFn: () =>
      api.listInstances({
        scope,
        status: statusFilter || undefined,
        search: search || undefined,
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

  const filteredRows = listQuery.data?.items ?? [];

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
        accessorFn: (row) => row.currentStageId ?? '—',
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
    [tplMap, userMap],
  );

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
            <TabsTrigger value="todo">待我审批</TabsTrigger>
            <TabsTrigger value="done">我已审批</TabsTrigger>
            <TabsTrigger value="initiated">我发起的</TabsTrigger>
            <TabsTrigger value="all">全部可见</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex items-center gap-2">
          <div className="relative w-56">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="搜索标题或单号…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              className="pl-8"
            />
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
              <TableCell colSpan={columns.length} className="text-center text-muted-foreground">
                暂无审批记录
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
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>共 {total} 条记录</span>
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
