import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Download, TrendingUp } from 'lucide-react';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
  const [granularity, setGranularity] = useState<'day' | 'week' | 'month'>('day');
  const [templateId, setTemplateId] = useState('all');

  const templatesQuery = useQuery({
    queryKey: ['admin-templates'],
    queryFn: api.listAdminTemplates,
  });

  const analyticsQuery = useQuery({
    queryKey: ['admin-analytics', granularity, templateId],
    queryFn: () =>
      api.getAnalytics({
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

  const exportUrl = `/api/admin/analytics/export?format=csv${
    templateId !== 'all' ? `&templateId=${encodeURIComponent(templateId)}` : ''
  }`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">统计分析</h1>
        <div className="flex flex-wrap items-center gap-2">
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

          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <a
              href={exportUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() => toast.success('正在导出统计报表 CSV')}
            >
              <Download className="h-3.5 w-3.5" />
              导出 CSV
            </a>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">总审批量</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {data?.overview.total ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              待办 {data?.overview.pending ?? 0} · 完成率{' '}
              {data?.overview.completionRate ?? 0}%
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">审批通过率</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {data?.overview.approvalRate ?? 0}%
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              通过 {data?.overview.approved ?? 0} / 驳回{' '}
              {data?.overview.rejected ?? 0}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">处理效率（耗时）</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {data?.overview.avgDurationHours ?? 0} h
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              中位 {data?.overview.medianDurationHours ?? 0} h · P95{' '}
              {data?.overview.p95DurationHours ?? 0} h
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">超时与渠道占比</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {data?.overview.overduePendingCount ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              催办 {data?.overview.totalReminders ?? 0} 次 · Web{' '}
              {data?.overview.webCount ?? 0} / Agent{' '}
              {data?.overview.gatewayCount ?? 0}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">审批趋势</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            {hasTrendData ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data?.trends ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="total"
                    name="发起量"
                    stroke="var(--primary)"
                    fill="var(--primary)"
                    fillOpacity={0.15}
                  />
                  <Area
                    type="monotone"
                    dataKey="approved"
                    name="已通过"
                    stroke="var(--chart-2)"
                    fill="var(--chart-2)"
                    fillOpacity={0.15}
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
                <BarChart data={data?.templates ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip />
                  <Bar
                    dataKey="total"
                    name="发起数"
                    fill="var(--primary)"
                    radius={[4, 4, 0, 0]}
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
                        variant={u.pendingCount > 0 ? 'secondary' : 'outline'}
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
    </div>
  );
}

export default AnalyticsPage;
