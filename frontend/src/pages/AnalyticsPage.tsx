import { useReducedMotion } from 'motion/react';
import { Skeleton } from '@/components/ui/skeleton';
import { useSessionViewState } from '@/lib/view-state';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  TrendingUp,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState } from '@/components/composite/EmptyState';
import {
  AnimatedNumber,
  PresenceSlide,
  StaggerItem,
} from '@/components/motion/MotionPrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api } from '@/lib/api';
import { buildStageTitleMap, formatStageTitle } from '@/lib/stage-formatter';

export function AnalyticsPage() {
  const prefersReducedMotion = useReducedMotion();
  const [granularity, setGranularity] = useSessionViewState<'day' | 'week' | 'month'>('analytics:granularity', 'day');
  const [templateId, setTemplateId] = useSessionViewState('analytics:templateId', 'all');
  const [rangePreset, setRangePreset] = useSessionViewState<'all' | '7d' | '30d' | 'custom'>('analytics:rangePreset', 'all');
  const [customFrom, setCustomFrom] = useSessionViewState('analytics:customFrom', '');
  const [customTo, setCustomTo] = useSessionViewState('analytics:customTo', '');
  const [exporting, setExporting] = useState(false);

  const { fromIso, toIso } = useMemo(() => {
    if (rangePreset === 'all') return { fromIso: undefined, toIso: undefined };
    if (rangePreset === 'custom') {
      return {
        fromIso: customFrom ? `${customFrom}T00:00:00.000Z` : undefined,
        toIso: customTo ? `${customTo}T23:59:59.999Z` : undefined,
      };
    }
    const days = rangePreset === '7d' ? 7 : 30;
    const d = new Date();
    d.setDate(d.getDate() - days);
    return { fromIso: d.toISOString(), toIso: undefined };
  }, [rangePreset, customFrom, customTo]);

  const templatesQuery = useQuery({
    queryKey: ['admin-templates'],
    queryFn: api.listAdminTemplates,
  });

  const invalidRange = rangePreset === 'custom' && Boolean(customFrom && customTo && customFrom > customTo);
  const analyticsQuery = useQuery({
    enabled: !invalidRange,
    queryKey: ['admin-analytics', granularity, templateId, fromIso, toIso],
    queryFn: () =>
      api.getAnalytics({
        from: fromIso,
        to: toIso,
        granularity,
        templateId,
      }),
  });

  const data = analyticsQuery.data;
  const templates = useMemo(
    () => templatesQuery.data?.templates ?? [],
    [templatesQuery.data],
  );
  const stageTitleMap = useMemo(
    () => buildStageTitleMap(templates),
    [templates],
  );
  const hasTrendData = (data?.trends ?? []).some((item) => item.total > 0);
  const hasTemplateChartData = (data?.templates ?? []).some(
    (item) => item.total > 0,
  );

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const blob = await api.exportAnalyticsCsv({
        from: fromIso,
        to: toIso,
        templateId,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `oa-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('统计报表已导出');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">统计分析</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={rangePreset}
            onValueChange={(v) => setRangePreset(v as typeof rangePreset)}
          >
            <SelectTrigger
              className="h-9 w-32 text-xs"
              data-testid="analytics-range-select"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部时间</SelectItem>
              <SelectItem value="7d">近 7 天</SelectItem>
              <SelectItem value="30d">近 30 天</SelectItem>
              <SelectItem value="custom">自定义区间</SelectItem>
            </SelectContent>
          </Select>

          <PresenceSlide show={rangePreset === 'custom'}>
            <div className="flex items-center gap-1.5">
              <div className="w-36">
                <DatePicker
                  value={customFrom}
                  onChange={(v) => setCustomFrom(v ?? '')}
                  placeholder="开始日期"
                />
              </div>
              <span className="text-xs text-muted-foreground">至</span>
              <div className="w-36">
                <DatePicker
                  value={customTo}
                  onChange={(v) => setCustomTo(v ?? '')}
                  placeholder="结束日期"
                />
              </div>
            </div>
          </PresenceSlide>

          <Select
            value={granularity}
            onValueChange={(v) => setGranularity(v as 'day' | 'week' | 'month')}
          >
            <SelectTrigger className="h-9 w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="day">按日</SelectItem>
              <SelectItem value="week">按周</SelectItem>
              <SelectItem value="month">按月</SelectItem>
            </SelectContent>
          </Select>

          <Select value={templateId} onValueChange={setTemplateId}>
            <SelectTrigger className="h-9 w-44 text-xs">
              <SelectValue placeholder="全部模板" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部模板</SelectItem>
              {templates.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            data-testid="export-csv-btn"
            disabled={exporting || invalidRange || !data}
            aria-busy={exporting}
            onClick={() => void handleExportCsv()}
          >
            <Download data-oa-icon-motion="down" className="h-3.5 w-3.5" />
            {exporting ? '导出中…' : '导出 CSV'}
          </Button>
        </div>
      </div>

      {invalidRange ? (
        <p role="alert" className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">开始日期不能晚于结束日期。</p>
      ) : analyticsQuery.isError && !data ? (
        <EmptyState title="统计数据加载失败" description="请检查连接后重试。" action={<Button variant="outline" onClick={() => void analyticsQuery.refetch()}>重新加载</Button>} />
      ) : !data ? (
        <div role="status" aria-label="正在加载统计数据" className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 w-full" />)}</div>
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
      <div className="space-y-6" aria-busy={analyticsQuery.isFetching}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StaggerItem index={0}>
          <Card className="h-full hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-sm motion-reduce:hover:translate-y-0">
            <CardContent className="p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  总审批量
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-muted/70 text-muted-foreground">
                  <ClipboardList className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
                <AnimatedNumber value={data?.overview.total ?? 0} />
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                待办 {data?.overview.pending ?? 0} · 完成率{' '}
                {data?.overview.completionRate ?? 0}%
              </div>
            </CardContent>
          </Card>
        </StaggerItem>
        <StaggerItem index={1}>
          <Card className="h-full hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-sm motion-reduce:hover:translate-y-0">
            <CardContent className="p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  审批通过率
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
                <AnimatedNumber
                  value={data?.overview.approvalRate ?? 0}
                  decimals={1}
                  suffix="%"
                />
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                通过 {data?.overview.approved ?? 0} / 驳回{' '}
                {data?.overview.rejected ?? 0}
              </div>
            </CardContent>
          </Card>
        </StaggerItem>
        <StaggerItem index={2}>
          <Card className="h-full hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-sm motion-reduce:hover:translate-y-0">
            <CardContent className="p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  处理效率（耗时）
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-sky-500/10 text-sky-600 dark:text-sky-400">
                  <Clock className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
                <AnimatedNumber
                  value={data?.overview.avgDurationHours ?? 0}
                  decimals={1}
                  suffix=" h"
                />
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                中位 {data?.overview.medianDurationHours ?? 0} h · P95{' '}
                {data?.overview.p95DurationHours ?? 0} h
              </div>
            </CardContent>
          </Card>
        </StaggerItem>
        <StaggerItem index={3}>
          <Card className="h-full hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-sm motion-reduce:hover:translate-y-0">
            <CardContent className="p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  超时与渠道占比
                </span>
                <span
                  className={
                    (data?.overview.overduePendingCount ?? 0) > 0
                      ? 'flex h-7 w-7 items-center justify-center rounded-md bg-amber-500/12 text-amber-600 dark:text-amber-400'
                      : 'flex h-7 w-7 items-center justify-center rounded-md bg-muted/70 text-muted-foreground'
                  }
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
                <AnimatedNumber value={data?.overview.overduePendingCount ?? 0} />
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                催办 {data?.overview.totalReminders ?? 0} 次 · Web{' '}
                {data?.overview.webCount ?? 0} / Agent{' '}
                {data?.overview.gatewayCount ?? 0}
              </div>
            </CardContent>
          </Card>
        </StaggerItem>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-semibold">审批趋势</CardTitle>
            {hasTrendData && (
              <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-chart-1" />
                  发起量
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-chart-2" />
                  已通过
                </span>
              </div>
            )}
          </CardHeader>
          <CardContent className="h-64">
            {hasTrendData ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={data?.trends ?? []}
                  margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="oaTrendTotal" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--chart-1)" stopOpacity={0.26} />
                      <stop offset="95%" stopColor="var(--chart-1)" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="oaTrendApproved" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--chart-2)" stopOpacity={0.26} />
                      <stop offset="95%" stopColor="var(--chart-2)" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    vertical={false}
                    strokeDasharray="3 3"
                    stroke="var(--border)"
                  />
                  <XAxis
                    dataKey="bucket"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                    allowDecimals={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--popover)',
                      borderColor: 'var(--border)',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                      color: 'var(--popover-foreground)',
                    }}
                  />
                  <Area
                    isAnimationActive={!prefersReducedMotion}
                    animationDuration={220}
                    type="monotone"
                    dataKey="total"
                    name="发起量"
                    stroke="var(--chart-1)"
                    strokeWidth={2}
                    fill="url(#oaTrendTotal)"
                    dot={{ r: 3.5, strokeWidth: 1.5, fill: 'var(--card)' }}
                    activeDot={{ r: 5 }}
                  />
                  <Area
                    isAnimationActive={!prefersReducedMotion}
                    animationDuration={220}
                    type="monotone"
                    dataKey="approved"
                    name="已通过"
                    stroke="var(--chart-2)"
                    strokeWidth={2}
                    fill="url(#oaTrendApproved)"
                    dot={{ r: 3.5, strokeWidth: 1.5, fill: 'var(--card)' }}
                    activeDot={{ r: 5 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState
                className="h-full py-0"
                icon={<TrendingUp className="h-5 w-5" />}
                title="暂无趋势数据"
                description="发起并处理审批单后，此处将展示各周期的审批趋势。"
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">模板使用分布</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            {hasTemplateChartData ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data?.templates ?? []}
                  margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                >
                  <CartesianGrid
                    vertical={false}
                    strokeDasharray="3 3"
                    stroke="var(--border)"
                  />
                  <XAxis
                    dataKey="name"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                    allowDecimals={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'var(--muted)', opacity: 0.45 }}
                    contentStyle={{
                      backgroundColor: 'var(--popover)',
                      borderColor: 'var(--border)',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                      color: 'var(--popover-foreground)',
                    }}
                  />
                  <Bar
                    isAnimationActive={!prefersReducedMotion}
                    animationDuration={220}
                    dataKey="total"
                    name="发起数"
                    fill="var(--chart-1)"
                    maxBarSize={44}
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState
                className="h-full py-0"
                icon={<BarChart3 className="h-5 w-5" />}
                title="暂无模板使用数据"
                description="有审批记录产生后，将统计各模板的发起分布情况。"
              />
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">成员处理统计</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>成员</TableHead>
                  <TableHead className="text-right">发起</TableHead>
                  <TableHead className="text-right">已处理</TableHead>
                  <TableHead className="text-right">待办积压</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(data?.users ?? []).map((u) => (
                  <TableRow key={u.userId}>
                    <TableCell className="font-medium">
                      {u.displayName}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {u.initiatedCount}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {u.handledCount}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Badge
                        variant={u.pendingCount > 0 ? 'warning' : 'secondary'}
                      >
                        {u.pendingCount}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">
              节点耗时与瓶颈分析
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>流程节点</TableHead>
                  <TableHead className="text-right">处理次数</TableHead>
                  <TableHead className="text-right">平均耗时 (h)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(data?.stageBottlenecks ?? []).map((s) => (
                  <TableRow key={s.stageId}>
                    <TableCell className="font-medium">
                      {formatStageTitle(s.stageId, stageTitleMap)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {s.count}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {s.avgHours}
                    </TableCell>
                  </TableRow>
                ))}
                {(data?.stageBottlenecks ?? []).length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={3}
                      className="py-6 text-center text-xs text-muted-foreground"
                    >
                      暂无已完成节点数据
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <Card data-testid="approver-leaderboard-card">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold">
            审批人处理效率排行
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">排名</TableHead>
                <TableHead>审批人</TableHead>
                <TableHead className="text-right">已处理数</TableHead>
                <TableHead className="text-right">同意 / 驳回</TableHead>
                <TableHead className="text-right">平均耗时 (h)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.approverLeaderboard ?? []).map((item, idx) => (
                <TableRow key={item.userId}>
                  <TableCell className="tabular-nums font-medium">
                    #{idx + 1}
                  </TableCell>
                  <TableCell className="font-medium">
                    {item.displayName}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {item.handledCount}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-xs text-muted-foreground">
                    {item.approvedCount} / {item.rejectedCount}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {item.avgHandleHours}
                  </TableCell>
                </TableRow>
              ))}
              {(data?.approverLeaderboard ?? []).length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="py-6 text-center text-xs text-muted-foreground"
                  >
                    暂无已处理审批任务数据
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      </div>
      )}
    </div>
  );
}

export default AnalyticsPage;
