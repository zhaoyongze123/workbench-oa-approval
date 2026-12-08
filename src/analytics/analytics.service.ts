import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, lte, sql } from 'drizzle-orm';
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
import type { CompiledStageRuleV2 } from '../workflow/flow-model.js';

export interface AnalyticsFilter {
  from?: string;
  to?: string;
  granularity?: 'day' | 'week' | 'month';
  templateId?: string;
  metricField?: string;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Number(sorted[idx].toFixed(2));
}

function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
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

  getDashboard(filter: AnalyticsFilter = {}) {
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

    // Efficiency durations (hours) from completed instances
    const completedTimestamps = this.dbCtx.db
      .select({
        createdAt: approvalInstances.createdAt,
        updatedAt: approvalInstances.updatedAt,
      })
      .from(approvalInstances)
      .where(
        whereClause
          ? and(
              whereClause,
              sql`${approvalInstances.status} IN ('approved', 'rejected')`,
            )
          : sql`${approvalInstances.status} IN ('approved', 'rejected')`,
      )
      .limit(5000)
      .all();

    const durationsHours = completedTimestamps
      .map((r) => {
        const ms =
          new Date(r.updatedAt).getTime() - new Date(r.createdAt).getTime();
        return Math.max(0, ms / (1000 * 60 * 60));
      })
      .sort((a, b) => a - b);

    const avgDurationHours =
      durationsHours.length > 0
        ? Number(
            (
              durationsHours.reduce((sum, v) => sum + v, 0) /
              durationsHours.length
            ).toFixed(2),
          )
        : 0;

    // Overdue pending tasks & reminders
    const overdueRow = this.dbCtx.db
      .select({
        overduePendingCount: sql<number>`sum(case when ${approvalTasks.status} = 'pending' and ${approvalTasks.dueAt} is not null and ${approvalTasks.dueAt} <= ${nowIso} then 1 else 0 end)`,
        totalReminders: sql<number>`coalesce(sum(${approvalTasks.remindCount}), 0)`,
      })
      .from(approvalTasks)
      .get();

    // Channel ratio (web vs gateway)
    const channelRows = this.dbCtx.db
      .select({
        channel: auditLogs.channel,
        count: sql<number>`count(*)`,
      })
      .from(auditLogs)
      .where(eq(auditLogs.action, 'instance_created'))
      .groupBy(auditLogs.channel)
      .all();
    let webCount = 0;
    let gatewayCount = 0;
    for (const c of channelRows) {
      if (c.channel === 'gateway') gatewayCount = Number(c.count);
      else webCount += Number(c.count);
    }

    // Time trends
    const gran = filter.granularity ?? 'day';
    const bucketExpr =
      gran === 'month'
        ? sql<string>`substr(${approvalInstances.createdAt}, 1, 7)`
        : gran === 'week'
          ? sql<string>`strftime('%Y-W%W', ${approvalInstances.createdAt})`
          : sql<string>`substr(${approvalInstances.createdAt}, 1, 10)`;

    const trends = this.dbCtx.db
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
      .all()
      .map((r) => ({
        bucket: String(r.bucket ?? ''),
        total: Number(r.total ?? 0),
        approved: Number(r.approved ?? 0),
        rejected: Number(r.rejected ?? 0),
        pending: Number(r.pending ?? 0),
      }));

    // Template breakdown
    const templateRows = this.dbCtx.db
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
      .groupBy(approvalTemplates.id)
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
      .where(sql`${approvalTasks.handledAt} is not null`)
      .groupBy(approvalTasks.stageId)
      .all()
      .map((s) => ({
        stageId: s.stageId,
        count: Number(s.count ?? 0),
        avgHours: Number(Number(s.avgHours ?? 0).toFixed(2)),
      }));

    // Approver efficiency leaderboard (top 10 by handled tasks)
    const handledTaskRows = this.dbCtx.db
      .select({
        assigneeId: approvalTasks.assigneeId,
        displayName: users.displayName,
        status: approvalTasks.status,
        createdAt: approvalTasks.createdAt,
        handledAt: approvalTasks.handledAt,
      })
      .from(approvalTasks)
      .innerJoin(
        approvalInstances,
        eq(approvalInstances.id, approvalTasks.instanceId),
      )
      .leftJoin(users, eq(users.id, approvalTasks.assigneeId))
      .where(
        whereClause
          ? and(
              whereClause,
              sql`${approvalTasks.status} IN ('approved', 'rejected', 'returned')`,
              sql`${approvalTasks.handledAt} is not null`,
            )
          : and(
              sql`${approvalTasks.status} IN ('approved', 'rejected', 'returned')`,
              sql`${approvalTasks.handledAt} is not null`,
            ),
      )
      .limit(5000)
      .all();

    const approverAgg = new Map<
      string,
      {
        userId: string;
        displayName: string;
        handledCount: number;
        approvedCount: number;
        rejectedCount: number;
        totalHours: number;
      }
    >();
    for (const r of handledTaskRows) {
      const existing = approverAgg.get(r.assigneeId) ?? {
        userId: r.assigneeId,
        displayName: r.displayName ?? r.assigneeId,
        handledCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
        totalHours: 0,
      };
      existing.handledCount += 1;
      if (r.status === 'approved') existing.approvedCount += 1;
      else existing.rejectedCount += 1;
      if (r.handledAt) {
        const ms =
          new Date(r.handledAt).getTime() - new Date(r.createdAt).getTime();
        existing.totalHours += Math.max(0, ms / (1000 * 60 * 60));
      }
      approverAgg.set(r.assigneeId, existing);
    }

    const approverLeaderboard = Array.from(approverAgg.values())
      .sort((a, b) => b.handledCount - a.handledCount)
      .slice(0, 10)
      .map((a) => ({
        userId: a.userId,
        displayName: a.displayName,
        handledCount: a.handledCount,
        approvedCount: a.approvedCount,
        rejectedCount: a.rejectedCount,
        avgHandleHours:
          a.handledCount > 0
            ? Number((a.totalHours / a.handledCount).toFixed(2))
            : 0,
      }));

    // Optional dynamic form business metric aggregation (blocks hidden fields)
    const businessMetric =
      filter.templateId && filter.metricField
        ? this.computeBusinessMetric(filter.templateId, filter.metricField)
        : null;

    return {
      overview: {
        total,
        completed,
        approved,
        rejected,
        pending,
        withdrawn,
        completionRate:
          total > 0 ? Number(((completed / total) * 100).toFixed(1)) : 0,
        approvalRate:
          completed > 0 ? Number(((approved / completed) * 100).toFixed(1)) : 0,
        avgDurationHours,
        medianDurationHours: percentile(durationsHours, 50),
        p95DurationHours: percentile(durationsHours, 95),
        overduePendingCount: Number(overdueRow?.overduePendingCount ?? 0),
        totalReminders: Number(overdueRow?.totalReminders ?? 0),
        webCount,
        gatewayCount,
      },
      trends,
      templates: templateRows,
      users: userStats,
      stageBottlenecks: stageStats,
      approverLeaderboard,
      businessMetric,
    };
  }

  private computeBusinessMetric(templateId: string, fieldKey: string) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(fieldKey)) {
      throw new ForbiddenException('非法统计字段名');
    }
    const latestVersion = this.dbCtx.db
      .select()
      .from(approvalTemplateVersions)
      .where(eq(approvalTemplateVersions.templateId, templateId))
      .orderBy(sql`${approvalTemplateVersions.versionNo} desc`)
      .limit(1)
      .get();

    if (latestVersion && (latestVersion.flowSchemaVersion ?? 1) === 2) {
      const rules = JSON.parse(latestVersion.flowRulesJson) as Record<
        string,
        CompiledStageRuleV2
      >;
      for (const r of Object.values(rules)) {
        if (r?.fieldPermissions?.[fieldKey] === 'hidden') {
          throw new ForbiddenException('敏感隐藏字段不允许直接聚合统计');
        }
      }
    }

    const jsonPath = `$.${fieldKey}`;
    const row = this.dbCtx.db
      .select({
        count: sql<number>`count(*)`,
        sum: sql<number>`coalesce(sum(cast(json_extract(${approvalInstances.formDataJson}, ${jsonPath}) as real)), 0)`,
        avg: sql<number>`coalesce(avg(cast(json_extract(${approvalInstances.formDataJson}, ${jsonPath}) as real)), 0)`,
        max: sql<number>`coalesce(max(cast(json_extract(${approvalInstances.formDataJson}, ${jsonPath}) as real)), 0)`,
      })
      .from(approvalInstances)
      .where(
        and(
          eq(approvalInstances.templateId, templateId),
          sql`json_extract(${approvalInstances.formDataJson}, ${jsonPath}) is not null`,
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
      .limit(2000)
      .all();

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
