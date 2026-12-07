import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, like, or, sql } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalInstances,
  approvalTemplates,
  attachments,
  permissionAuditLogs,
  systemSettings,
  users,
} from '../db/schema.js';
import { DB_CONTEXT } from '../approval/template.service.js';
import { APPLICATION_ID, isDevAuthEnabled } from '../workbench/browser-identity.guard.js';

export type SettingsCategory =
  | 'general'
  | 'approval'
  | 'notification'
  | 'file'
  | 'data'
  | 'security';

export interface SystemSettingsBundle {
  general: {
    appName: string;
    locale: string;
    timezone: string;
  };
  approval: {
    defaultEmptyPolicy: 'admin' | 'auto_pass';
    allowWithdraw: boolean;
    requireRejectComment: boolean;
  };
  notification: {
    reminderEnabled: boolean;
    reminderCooldownHours: number;
    inAppEnabled: boolean;
  };
  file: {
    maxSizeMb: number;
    orphanRetentionHours: number;
  };
  data: {
    backupRetentionDays: number;
    lastBackupAt: string | null;
  };
  security: {
    auditRetentionDays: number;
    strictLaunchPolicy: boolean;
  };
}

const DEFAULT_SETTINGS: SystemSettingsBundle = {
  general: {
    appName: 'OA 审批平台',
    locale: 'zh-CN',
    timezone: 'Asia/Shanghai',
  },
  approval: {
    defaultEmptyPolicy: 'admin',
    allowWithdraw: true,
    requireRejectComment: true,
  },
  notification: {
    reminderEnabled: true,
    reminderCooldownHours: 4,
    inAppEnabled: true,
  },
  file: {
    maxSizeMb: 10,
    orphanRetentionHours: 24,
  },
  data: {
    backupRetentionDays: 30,
    lastBackupAt: null,
  },
  security: {
    auditRetentionDays: 180,
    strictLaunchPolicy: true,
  },
};

function resolveBackupDir(): string {
  const dbPath = process.env.OA_DB_PATH?.trim();
  if (dbPath && dbPath !== ':memory:') {
    return path.resolve(path.dirname(dbPath), 'oa-backups');
  }
  return path.join(os.tmpdir(), 'oa-approval-backups');
}

@Injectable()
export class SettingsService {
  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    @Inject(APPLICATION_ID) private readonly applicationId: string,
  ) {}

  getAllSettings(): SystemSettingsBundle {
    const rows = this.dbCtx.db.select().from(systemSettings).all();
    const result: SystemSettingsBundle = {
      general: { ...DEFAULT_SETTINGS.general },
      approval: { ...DEFAULT_SETTINGS.approval },
      notification: { ...DEFAULT_SETTINGS.notification },
      file: { ...DEFAULT_SETTINGS.file },
      data: { ...DEFAULT_SETTINGS.data },
      security: { ...DEFAULT_SETTINGS.security },
    };

    for (const row of rows) {
      const cat = row.category as SettingsCategory;
      if (cat in result) {
        try {
          const parsed = JSON.parse(row.valueJson) as Record<string, unknown>;
          Object.assign(result[cat], parsed);
        } catch {
          // Ignore malformed persisted row and retain defaults
        }
      }
    }
    return result;
  }

  updateCategory(
    actorId: string,
    category: SettingsCategory,
    patch: Record<string, unknown>,
  ) {
    const current = this.getAllSettings();
    const before = { ...current[category] };
    const merged = { ...before, ...patch };
    const now = new Date().toISOString();

    const tx = this.dbCtx.sqlite.transaction(() => {
      const existing = this.dbCtx.db
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, category))
        .get();

      if (existing) {
        this.dbCtx.db
          .update(systemSettings)
          .set({
            valueJson: JSON.stringify(merged),
            updatedBy: actorId,
            updatedAt: now,
          })
          .where(eq(systemSettings.key, category))
          .run();
      } else {
        this.dbCtx.db
          .insert(systemSettings)
          .values({
            key: category,
            category,
            valueJson: JSON.stringify(merged),
            updatedBy: actorId,
            updatedAt: now,
          })
          .run();
      }

      this.dbCtx.db
        .insert(permissionAuditLogs)
        .values({
          id: randomUUID(),
          actorId,
          targetType: 'settings',
          targetId: category,
          action: `update_settings_${category}`,
          beforeJson: JSON.stringify(before),
          afterJson: JSON.stringify(merged),
          createdAt: now,
        })
        .run();
    });

    tx();
    return this.getAllSettings();
  }

  async createDatabaseBackup(actorId: string) {
    const dir = resolveBackupDir();
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `oa-backup-${stamp}.sqlite`;
    const destPath = path.join(dir, filename);

    await this.dbCtx.sqlite.backup(destPath);
    const stat = fs.statSync(destPath);
    const now = new Date().toISOString();

    this.updateCategory(actorId, 'data', { lastBackupAt: now });
    this.dbCtx.db
      .insert(permissionAuditLogs)
      .values({
        id: randomUUID(),
        actorId,
        targetType: 'database',
        targetId: filename,
        action: 'sqlite_backup',
        beforeJson: '{}',
        afterJson: JSON.stringify({ filename, sizeBytes: stat.size }),
        createdAt: now,
      })
      .run();

    return {
      filename,
      sizeBytes: stat.size,
      createdAt: now,
    };
  }

  listAuditLogs(query: {
    search?: string;
    targetType?: string;
    limit?: number;
    offset?: number;
  }) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);

    const conds = [];
    if (query.targetType && query.targetType !== 'all') {
      conds.push(eq(permissionAuditLogs.targetType, query.targetType));
    }
    if (query.search?.trim()) {
      const pattern = `%${query.search.trim()}%`;
      conds.push(
        or(
          like(permissionAuditLogs.action, pattern),
          like(permissionAuditLogs.targetId, pattern),
          like(permissionAuditLogs.afterJson, pattern),
        ),
      );
    }

    const whereClause = conds.length > 0 ? and(...conds) : undefined;
    const rows = this.dbCtx.db
      .select({
        id: permissionAuditLogs.id,
        actorId: permissionAuditLogs.actorId,
        actorName: users.displayName,
        targetType: permissionAuditLogs.targetType,
        targetId: permissionAuditLogs.targetId,
        action: permissionAuditLogs.action,
        beforeJson: permissionAuditLogs.beforeJson,
        afterJson: permissionAuditLogs.afterJson,
        createdAt: permissionAuditLogs.createdAt,
      })
      .from(permissionAuditLogs)
      .leftJoin(users, eq(users.id, permissionAuditLogs.actorId))
      .where(whereClause)
      .orderBy(desc(permissionAuditLogs.createdAt))
      .limit(limit)
      .offset(offset)
      .all();

    const totalRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(permissionAuditLogs)
      .where(whereClause)
      .get();

    return {
      items: rows,
      total: Number(totalRow?.count ?? 0),
      limit,
      offset,
    };
  }

  getSystemStatus() {
    const userCount = Number(
      this.dbCtx.db.select({ count: sql<number>`count(*)` }).from(users).get()
        ?.count ?? 0,
    );
    const templateCount = Number(
      this.dbCtx.db
        .select({ count: sql<number>`count(*)` })
        .from(approvalTemplates)
        .get()?.count ?? 0,
    );
    const instanceCount = Number(
      this.dbCtx.db
        .select({ count: sql<number>`count(*)` })
        .from(approvalInstances)
        .get()?.count ?? 0,
    );
    const attachmentCount = Number(
      this.dbCtx.db
        .select({ count: sql<number>`count(*)` })
        .from(attachments)
        .get()?.count ?? 0,
    );

    const lastSyncedRow = this.dbCtx.db
      .select({ lastSyncedAt: users.lastSyncedAt })
      .from(users)
      .orderBy(desc(users.lastSyncedAt))
      .limit(1)
      .get();

    return {
      status: 'healthy',
      version: '1.0.0',
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      workbench: {
        applicationId: this.applicationId,
        devAuthEnabled: isDevAuthEnabled(),
        lastSyncedAt: lastSyncedRow?.lastSyncedAt ?? null,
        registeredScopes: ['oa:read', 'oa:write'],
      },
      counts: {
        users: userCount,
        templates: templateCount,
        instances: instanceCount,
        attachments: attachmentCount,
      },
    };
  }
}
