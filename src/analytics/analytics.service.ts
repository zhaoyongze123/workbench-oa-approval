import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalInstances,
  approvalTasks,
  approvalTemplates,
  approvalTemplateVersions,
  auditLogs,
  users,
} from '../db/schema.js';
import { DB_CONTEXT } from '../approval/template.service.js';

export interface AnalyticsFilter {
  from?: string;
  to?: string;
  granularity?: 'day' | 'week' | 'month';
  templateId?: string;
  metricField?: string;
}

function escapeCsvCell(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const s = /^[\s]*[=+@-]|^[\t\r]/.test(raw) ? `'${raw}` : raw;
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

@Injectable()
export class AnalyticsService {
  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext) {}

  private buildInstanceFilters(filter: AnalyticsFilter) {
    const conds = [];
    if (filter.from) {
      conds.push(gte(approvalInstances.createdAt, filter.from));
    }
    if (filter.to) {
      conds.push(lte(approvalInstances.createdAt, filter.to));
    }
    if (filter.templateId) {
      conds.push(eq(approvalInstances.templateId, filter.templateId));
    }
    return conds.length > 0 ? and(...conds) : undefined;
  }

  getOverview(filter: AnalyticsFilter = {}) {
    const whereClause = this.buildInstanceFilters(filter);
    const nowIso = new Date().toISOString();

    const overviewRow = this.dbCtx.db
      .select({
        total: sql<number>`count(*)`,
        approved: sql<number>`sum(case when ${approvalInstances.status} = 'approved' then 1 else 0 end)`,
        rejected: sql<number>`sum(case when ${approvalInstances.status} = 'rejected' then 1 else 0 end)`,
        pending: sql<number>`sum(case when ${approvalInstances.status} = 'pending' then 1 else 0 end)`,
        withdrawn: sql<number>`sum(case when ${approvalInstances.status} = 'withdrawn' then 1 else 0 end)`,
      })
      .from(approvalInstances)
      .where(whereClause)
      .get();

    const total = Number(overviewRow?.total ?? 0);
    const approved = Number(overviewRow?.approved ?? 0);
    const rejected = Number(overviewRow?.rejected ?? 0);
    const pending = Number(overviewRow?.pending ?? 0);
    const withdrawn = Number(overviewRow?.withdrawn ?? 0);
    const completed = approved + rejected;

    // Exact SQL aggregation and nearest-rank percentiles; no 5000-row sample cap.
    const duration = sql<number>`max(0, (julianday(${approvalInstances.updatedAt}) - julianday(${approvalInstances.createdAt})) * 24.0)`;
    const durationWhere = and(
      whereClause,
      sql`${approvalInstances.status} IN ('approved', 'rejected')`,
      sql`julianday(${approvalInstances.createdAt}) is not null and julianday(${approvalInstances.updatedAt}) is not null`,
    );
    const durationRow = this.dbCtx.db.select({
      count: sql<number>`count(*)`,
      avg: sql<number>`coalesce(avg(${duration}), 0)`,
    }).from(approvalInstances).where(durationWhere).get();
    const durationSampleCount = Number(durationRow?.count ?? 0);
    const percentile = (p: number) => {
      if (!durationSampleCount) return 0;
      const row = this.dbCtx.db.select({ value: duration }).from(approvalInstances)
        .where(durationWhere).orderBy(asc(duration), asc(approvalInstances.id))
        .limit(1).offset(Math.ceil(durationSampleCount * p / 100) - 1).get();
      return Number(Number(row?.value ?? 0).toFixed(2));
    };

    // Overdue pending tasks & reminders
    const overdueRow = this.dbCtx.db
      .select({
        overduePendingCount: sql<number>`sum(case when ${approvalTasks.status} = 'pending' and ${approvalTasks.dueAt} is not null and ${approvalTasks.dueAt} <= ${nowIso} then 1 else 0 end)`,
        totalReminders: sql<number>`coalesce(sum(${approvalTasks.remindCount}), 0)`,
      })
      .from(approvalTasks)
      .innerJoin(approvalInstances, eq(approvalInstances.id, approvalTasks.instanceId))
      .where(whereClause)
      .get();

    // Channel ratio (web vs gateway)
    const channelRows = this.dbCtx.db
      .select({
        channel: auditLogs.channel,
        count: sql<number>`count(*)`,
      })
      .from(auditLogs)
      .innerJoin(approvalInstances, eq(approvalInstances.id, auditLogs.instanceId))
      .where(and(whereClause, eq(auditLogs.action, 'instance_created')))
      .groupBy(auditLogs.channel)
      .all();
    let webCount = 0;
    let gatewayCount = 0;
    for (const c of channelRows) {
      if (c.channel === 'gateway') gatewayCount = Number(c.count);
      else webCount += Number(c.count);
    }

    return {
      overview: {
        total, completed, approved, rejected, pending, withdrawn,
        completionRate: total > 0 ? Number(((completed / total) * 100).toFixed(1)) : 0,
        approvalRate: completed > 0 ? Number(((approved / completed) * 100).toFixed(1)) : 0,
        avgDurationHours: Number(Number(durationRow?.avg ?? 0).toFixed(2)),
        medianDurationHours: percentile(50),
        p95DurationHours: percentile(95),
        overduePendingCount: Number(overdueRow?.overduePendingCount ?? 0),
        totalReminders: Number(overdueRow?.totalReminders ?? 0),
        webCount, gatewayCount,
      },
      durationSampleCount,
      durationExcludedCount: completed - durationSampleCount,
      businessMetric: filter.templateId && filter.metricField
        ? this.computeBusinessMetric(filter.templateId, filter.metricField, filter)
        : null,
    };
  }

  private getTrends(filter: AnalyticsFilter, limit = -1) {
    const whereClause = this.buildInstanceFilters(filter);
    // Time trends
    const gran = filter.granularity ?? 'day';
    const bucketExpr =
      gran === 'month'
        ? sql<string>`substr(${approvalInstances.createdAt}, 1, 7)`
        : gran === 'week'
          ? sql<string>`strftime('%Y-W%W', ${approvalInstances.createdAt})`
          : sql<string>`substr(${approvalInstances.createdAt}, 1, 10)`;

    return this.dbCtx.db
      .select({
        bucket: bucketExpr,
        total: sql<number>`count(*)`,
        approved: sql<number>`sum(case when ${approvalInstances.status} = 'approved' then 1 else 0 end)`,
        rejected: sql<number>`sum(case when ${approvalInstances.status} = 'rejected' then 1 else 0 end)`,
        pending: sql<number>`sum(case when ${approvalInstances.status} = 'pending' then 1 else 0 end)`,
      })
      .from(approvalInstances)
      .where(whereClause)
      .groupBy(bucketExpr)
      .orderBy(bucketExpr)
      .limit(limit)
      .all()
      .map((r) => ({
        bucket: String(r.bucket ?? ''),
        total: Number(r.total ?? 0),
        approved: Number(r.approved ?? 0),
        rejected: Number(r.rejected ?? 0),
        pending: Number(r.pending ?? 0),
      }));

  }

  private getTemplateBreakdown(filter: AnalyticsFilter, limit = -1) {
    const whereClause = this.buildInstanceFilters(filter);
    return this.dbCtx.db
      .select({
        templateId: approvalTemplates.id,
        code: approvalTemplates.code,
        name: approvalTemplates.name,
        total: sql<number>`count(${approvalInstances.id})`,
        approved: sql<number>`sum(case when ${approvalInstances.status} = 'approved' then 1 else 0 end)`,
        rejected: sql<number>`sum(case when ${approvalInstances.status} = 'rejected' then 1 else 0 end)`,
      })
      .from(approvalTemplates)
      .leftJoin(
        approvalInstances,
        whereClause
          ? and(
              eq(approvalInstances.templateId, approvalTemplates.id),
              whereClause,
            )
          : eq(approvalInstances.templateId, approvalTemplates.id),
      )
      .where(filter.templateId ? eq(approvalTemplates.id, filter.templateId) : undefined)
      .groupBy(approvalTemplates.id)
      .orderBy(desc(sql`count(${approvalInstances.id})`), asc(approvalTemplates.id))
      .limit(limit)
      .all()
      .map((r) => {
        const t = Number(r.total ?? 0);
        const app = Number(r.approved ?? 0);
        const rej = Number(r.rejected ?? 0);
        const comp = app + rej;
        return {
          templateId: r.templateId,
          code: r.code,
          name: r.name,
          total: t,
          completed: comp,
          approved: app,
          rejected: rej,
          completionRate: t > 0 ? Number(((comp / t) * 100).toFixed(1)) : 0,
          rejectionRate:
            comp > 0 ? Number(((rej / comp) * 100).toFixed(1)) : 0,
        };
      });

  }

  capabilities(templateId?: string) {
    const fields: Array<{ key: string; title: string }> = [];
    if (templateId) {
      const latest = this.dbCtx.db.select({ schema: approvalTemplateVersions.formSchemaJson })
        .from(approvalTemplateVersions).innerJoin(approvalTemplates, and(eq(approvalTemplates.id, approvalTemplateVersions.templateId), eq(approvalTemplates.latestVersionNo, approvalTemplateVersions.versionNo)))
        .where(eq(approvalTemplates.id, templateId)).get();
      if (!latest) throw new BadRequestException('模板不存在或尚未发布');
      const properties = (JSON.parse(latest.schema) as { properties?: Record<string, { type?: string; title?: string }> }).properties ?? {};
      for (const [key, property] of Object.entries(properties).sort(([a], [b]) => a.localeCompare(b))) {
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key) || !['integer','number'].includes(property.type ?? '')) continue;
        if (!this.isMetricRestricted(templateId, key)) fields.push({ key, title: property.title ?? key });
      }
    }
    return {
      timezone: 'UTC', cohort: 'instance_created_at', maxDays: 366, maxGroups: 100,
      groupBy: ['overview', 'day', 'week', 'month', 'template', 'user', 'stage'],
      metrics: [
        { key: 'total', unit: 'count', definition: '期间发起审批数' },
        { key: 'completed', unit: 'count', definition: '当前同意或驳回实例数，不含撤回' },
        { key: 'completionRate', unit: 'percent', definition: 'completed / total × 100' },
        { key: 'approvalRate', unit: 'percent', definition: 'approved / completed × 100' },
        { key: 'avgDurationHours', unit: 'hour', definition: '已完成实例创建至最终更新时间均值' },
        { key: 'medianDurationHours', unit: 'hour', definition: 'nearest-rank P50' },
        { key: 'p95DurationHours', unit: 'hour', definition: 'nearest-rank P95' },
        { key: 'overduePendingCount', unit: 'count', definition: '当前截止时间已过的待办任务数' },
        { key: 'totalReminders', unit: 'count', definition: '期间发起审批对应任务累计催办次数' },
        { key: 'businessMetric', unit: 'field-defined', definition: '授权数值字段 count/sum/avg/max，不推断货币单位' },
        { key: 'handledCount', unit: 'count', definition: '同意、驳回任务数（user/stage）' },
        { key: 'avgHandleHours', unit: 'hour', definition: '有效已处理任务创建至处理时间（user/stage）' },
      ],
      templateId: templateId ?? null, numericFields: fields.slice(0, 100), fieldsTruncated: fields.length > 100,
      reportFormats: ['json', 'csv'], platformFileHandoff: 'not_available',
    };
  }

  private taskBreakdown(filter: AnalyticsFilter, groupBy: 'user' | 'stage', limit: number) {
    const handled = sql<number>`sum(case when ${approvalTasks.status} in ('approved','rejected') then 1 else 0 end)`;
    const pending = sql<number>`sum(case when ${approvalTasks.status} = 'pending' then 1 else 0 end)`;
    const validHandled = sql`${approvalTasks.status} in ('approved','rejected') AND julianday(${approvalTasks.handledAt}) >= julianday(${approvalTasks.createdAt})`;
    const duration = sql<number>`coalesce(avg(case when ${validHandled} then (julianday(${approvalTasks.handledAt}) - julianday(${approvalTasks.createdAt}))*24.0 end),0)`;
    const samples = sql<number>`sum(case when ${validHandled} then 1 else 0 end)`;
    const where = this.buildInstanceFilters(filter);
    if (groupBy === 'user') {
      return this.dbCtx.db.select({
        userId: approvalTasks.assigneeId, displayName: users.displayName, handledCount: handled,
        pendingCount: pending, durationSampleCount: samples, avgHandleHours: duration,
        initiatedCount: sql<number>`(SELECT count(*) FROM approval_instances i WHERE i.requester_id = ${approvalTasks.assigneeId}
          AND (${filter.from ?? null} IS NULL OR i.created_at >= ${filter.from ?? null})
          AND (${filter.to ?? null} IS NULL OR i.created_at <= ${filter.to ?? null})
          AND (${filter.templateId ?? null} IS NULL OR i.template_id = ${filter.templateId ?? null}))`,
      }).from(approvalTasks).innerJoin(approvalInstances, eq(approvalInstances.id, approvalTasks.instanceId))
        .leftJoin(users, eq(users.id, approvalTasks.assigneeId)).where(where)
        .groupBy(approvalTasks.assigneeId, users.displayName).orderBy(desc(handled), asc(approvalTasks.assigneeId)).limit(limit).all()
        .map(row => ({ ...row, displayName: row.displayName ?? row.userId, avgHandleHours: Number(row.avgHandleHours.toFixed(2)) }));
    }
    // stage IDs are template-version local; never combine same IDs across unrelated templates.
    return this.dbCtx.db.select({
      templateId: approvalInstances.templateId, templateVersionId: approvalInstances.templateVersionId,
      stageId: approvalTasks.stageId, handledCount: handled, pendingCount: pending,
      durationSampleCount: samples, avgHandleHours: duration,
    }).from(approvalTasks).innerJoin(approvalInstances, eq(approvalInstances.id, approvalTasks.instanceId)).where(where)
      .groupBy(approvalInstances.templateId, approvalInstances.templateVersionId, approvalTasks.stageId)
      .orderBy(desc(duration), asc(approvalInstances.templateId), asc(approvalInstances.templateVersionId), asc(approvalTasks.stageId)).limit(limit).all()
      .map(row => ({ ...row, avgHandleHours: Number(row.avgHandleHours.toFixed(2)) }));
  }

  query(filter: AnalyticsFilter & { from: string; to: string; groupBy: 'overview' | 'day' | 'week' | 'month' | 'template' | 'user' | 'stage'; limit: number }) {
    const summary = this.getOverview(filter);
    const groups = filter.groupBy === 'overview'
      ? []
      : filter.groupBy === 'template'
        ? this.getTemplateBreakdown(filter, filter.limit + 1)
        : filter.groupBy === 'user' || filter.groupBy === 'stage'
          ? this.taskBreakdown(filter, filter.groupBy, filter.limit + 1)
          : this.getTrends({ ...filter, granularity: filter.groupBy }, filter.limit + 1);
    return {
      ...summary,
      period: { from: filter.from, to: filter.to, timezone: 'UTC', cohort: 'instance_created_at' },
      groupBy: filter.groupBy,
      groups: groups.slice(0, filter.limit),
      truncated: groups.length > filter.limit,
      limit: filter.limit,
    };
  }

  getDashboard(filter: AnalyticsFilter = {}) {
    const whereClause = this.buildInstanceFilters(filter);
    const summary = this.getOverview(filter);
    const trends = this.getTrends(filter);
    const templateRows = this.getTemplateBreakdown(filter);
    // User workload (single grouped query per metric, merged in memory)
    const allUsers = this.dbCtx.db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .all();

    const initiatedCounts = new Map<string, number>();
    for (const r of this.dbCtx.db
      .select({
        userId: approvalInstances.requesterId,
        count: sql<number>`count(*)`,
      })
      .from(approvalInstances)
      .where(whereClause)
      .groupBy(approvalInstances.requesterId)
      .all()) {
      initiatedCounts.set(r.userId, Number(r.count));
    }

    const taskCounts = new Map<string, { handled: number; pending: number }>();
    for (const r of this.dbCtx.db
      .select({
        userId: approvalTasks.assigneeId,
        handled: sql<number>`sum(case when ${approvalTasks.status} in ('approved', 'rejected') then 1 else 0 end)`,
        pending: sql<number>`sum(case when ${approvalTasks.status} = 'pending' then 1 else 0 end)`,
      })
      .from(approvalTasks)
      .innerJoin(approvalInstances, eq(approvalInstances.id, approvalTasks.instanceId))
      .where(whereClause)
      .groupBy(approvalTasks.assigneeId)
      .all()) {
      taskCounts.set(r.userId, {
        handled: Number(r.handled ?? 0),
        pending: Number(r.pending ?? 0),
      });
    }

    const userStats = allUsers.map((u) => ({
      userId: u.id,
      displayName: u.displayName,
      initiatedCount: initiatedCounts.get(u.id) ?? 0,
      handledCount: taskCounts.get(u.id)?.handled ?? 0,
      pendingCount: taskCounts.get(u.id)?.pending ?? 0,
    }));

    // Stage bottlenecks
    const stageStats = this.dbCtx.db
      .select({
        stageId: approvalTasks.stageId,
        count: sql<number>`count(*)`,
        avgHours: sql<number>`coalesce(avg((julianday(${approvalTasks.handledAt}) - julianday(${approvalTasks.createdAt})) * 24.0), 0)`,
      })
      .from(approvalTasks)
      .innerJoin(approvalInstances, eq(approvalInstances.id, approvalTasks.instanceId))
      .where(and(whereClause, sql`${approvalTasks.handledAt} is not null`))
      .groupBy(approvalTasks.stageId)
      .all()
      .map((s) => ({
        stageId: s.stageId,
        count: Number(s.count ?? 0),
        avgHours: Number(Number(s.avgHours ?? 0).toFixed(2)),
      }));

    // Exact grouped leaderboard; no raw-task sampling or arbitrary truncation.
    const handledCount = sql<number>`count(*)`;
    const approverLeaderboard = this.dbCtx.db.select({
      userId: approvalTasks.assigneeId,
      displayName: users.displayName,
      handledCount,
      approvedCount: sql<number>`sum(case when ${approvalTasks.status} = 'approved' then 1 else 0 end)`,
      rejectedCount: sql<number>`sum(case when ${approvalTasks.status} = 'rejected' then 1 else 0 end)`,
      returnedCount: sql<number>`sum(case when ${approvalTasks.status} = 'returned' then 1 else 0 end)`,
      avgHandleHours: sql<number>`coalesce(avg(max(0, (julianday(${approvalTasks.handledAt}) - julianday(${approvalTasks.createdAt})) * 24.0)), 0)`,
    }).from(approvalTasks)
      .innerJoin(approvalInstances, eq(approvalInstances.id, approvalTasks.instanceId))
      .leftJoin(users, eq(users.id, approvalTasks.assigneeId))
      .where(and(whereClause, sql`${approvalTasks.status} IN ('approved', 'rejected', 'returned')`, sql`${approvalTasks.handledAt} is not null`))
      .groupBy(approvalTasks.assigneeId, users.displayName)
      .orderBy(desc(handledCount), asc(approvalTasks.assigneeId))
      .limit(10).all().map((row) => ({
        ...row,
        displayName: row.displayName ?? row.userId,
        avgHandleHours: Number(Number(row.avgHandleHours).toFixed(2)),
      }));

    return {
      ...summary,
      trends,
      templates: templateRows,
      users: userStats,
      stageBottlenecks: stageStats,
      approverLeaderboard,
    };
  }

  private isMetricRestricted(templateId: string, fieldKey: string) {
    // Fail closed if any historical version hides the field or has malformed V2 permissions.
    // Even an old version not in the selected period remains conservatively protected.
    const rules = approvalTemplateVersions.flowRulesJson;
    const safeRules = sql`CASE WHEN json_valid(${rules}) THEN ${rules} ELSE '{}' END`;
    const hidden = this.dbCtx.db.select({ id: approvalTemplateVersions.id })
      .from(approvalTemplateVersions)
      .where(and(
        eq(approvalTemplateVersions.templateId, templateId),
        eq(approvalTemplateVersions.flowSchemaVersion, 2),
        sql`(
          json_valid(${rules}) <> 1 OR json_type(${safeRules}, '$') <> 'object'
          OR EXISTS (
            SELECT 1 FROM json_each(${safeRules}) r
            JOIN json_each(CASE WHEN r.type = 'object' THEN r.value ELSE '{}' END, '$.fieldPermissions') p
            WHERE p.key = ${fieldKey} AND p.value = 'hidden'
          )
        )`,
      )).limit(1).get();
    return Boolean(hidden);
  }

  private computeBusinessMetric(templateId: string, fieldKey: string, filter: AnalyticsFilter) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(fieldKey) || this.isMetricRestricted(templateId, fieldKey)) {
      throw new ForbiddenException('敏感或权限不明确的字段不允许聚合统计');
    }
    const latest = this.dbCtx.db.select({ schema: approvalTemplateVersions.formSchemaJson }).from(approvalTemplateVersions)
      .innerJoin(approvalTemplates, and(eq(approvalTemplates.id, approvalTemplateVersions.templateId), eq(approvalTemplates.latestVersionNo, approvalTemplateVersions.versionNo)))
      .where(eq(approvalTemplates.id, templateId)).get();
    const property = latest ? (JSON.parse(latest.schema) as { properties?: Record<string, { type?: string }> }).properties?.[fieldKey] : undefined;
    if (!property || !['integer', 'number'].includes(property.type ?? '')) throw new BadRequestException('仅支持已声明的数值业务字段');

    const jsonPath = `$.${fieldKey}`;
    const safeData = sql`CASE WHEN json_valid(${approvalInstances.formDataJson}) THEN ${approvalInstances.formDataJson} ELSE '{}' END`;
    const value = sql`json_extract(${safeData}, ${jsonPath})`;
    const row = this.dbCtx.db
      .select({
        count: sql<number>`count(*)`,
        sum: sql<number>`coalesce(sum(${value}), 0)`,
        avg: sql<number>`coalesce(avg(${value}), 0)`,
        max: sql<number>`coalesce(max(${value}), 0)`,
      })
      .from(approvalInstances)
      .where(
        and(
          this.buildInstanceFilters(filter),
          eq(approvalInstances.templateId, templateId),
          sql`json_type(${safeData}, ${jsonPath}) in ('integer', 'real')`,
        ),
      )
      .get();

    return {
      templateId,
      fieldKey,
      count: Number(row?.count ?? 0),
      sum: Number(Number(row?.sum ?? 0).toFixed(2)),
      avg: Number(Number(row?.avg ?? 0).toFixed(2)),
      max: Number(Number(row?.max ?? 0).toFixed(2)),
    };
  }

  exportReport(filter: Parameters<AnalyticsService['query']>[0], format: 'json' | 'csv') {
    const report = this.query(filter);
    if (report.truncated) throw new BadRequestException('报告分组超过上限，请缩小时间或模板范围');
    const records: Array<{ section: string; key: string; value: unknown }> = [
      ...Object.entries(report.period).map(([key, value]) => ({ section: 'period', key, value })),
      ...Object.entries(report.overview).map(([key, value]) => ({ section: 'overview', key, value })),
      { section: 'coverage', key: 'durationSampleCount', value: report.durationSampleCount },
      { section: 'coverage', key: 'durationExcludedCount', value: report.durationExcludedCount },
      ...(report.businessMetric ? Object.entries(report.businessMetric).map(([key,value]) => ({ section: 'businessMetric', key, value })) : []),
      ...report.groups.flatMap((group, i) => Object.entries(group).map(([key,value]) => ({ section: 'group.' + i, key, value }))),
    ];
    const content = format === 'json' ? JSON.stringify(report) :
      '\uFEFF' + ['section,key,value', ...records.map(row => [row.section,row.key,row.value].map(escapeCsvCell).join(','))].join('\n');
    if (Buffer.byteLength(content) > 65536) throw new BadRequestException('报告超过64KiB，请缩小统计范围');
    return { filename: 'oa-analytics-report.' + format, mimeType: format === 'json' ? 'application/json' : 'text/csv', content, bytes: Buffer.byteLength(content), truncated: false as const, delivery: 'inline' as const };
  }

  exportInstances(filter: AnalyticsFilter & { format?: 'csv' | 'json' }) {
    const whereClause = this.buildInstanceFilters(filter);
    const rows = this.dbCtx.db
      .select({
        id: approvalInstances.id,
        templateName: approvalTemplates.name,
        requesterName: users.displayName,
        status: approvalInstances.status,
        createdAt: approvalInstances.createdAt,
        updatedAt: approvalInstances.updatedAt,
      })
      .from(approvalInstances)
      .innerJoin(
        approvalTemplates,
        eq(approvalTemplates.id, approvalInstances.templateId),
      )
      .innerJoin(users, eq(users.id, approvalInstances.requesterId))
      .where(whereClause)
      .orderBy(asc(approvalInstances.createdAt), asc(approvalInstances.id))
      .limit(2001)
      .all();
    if (rows.length > 2000) {
      throw new BadRequestException('导出超过2000条上限，请缩小时间或模板范围');
    }

    if (filter.format === 'json') {
      return {
        filename: `oa-analytics-${new Date().toISOString().slice(0, 10)}.json`,
        mimeType: 'application/json; charset=utf-8',
        content: JSON.stringify(rows, null, 2),
      };
    }

    const header = ['单号', '审批模板', '发起人', '状态', '发起时间', '更新时间'].join(',');
    const lines = rows.map((r) =>
      [
        r.id,
        r.templateName,
        r.requesterName,
        r.status,
        r.createdAt,
        r.updatedAt,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
    return {
      filename: `oa-analytics-${new Date().toISOString().slice(0, 10)}.csv`,
      mimeType: 'text/csv; charset=utf-8',
      content: '\uFEFF' + [header, ...lines].join('\n'),
    };
  }
}
