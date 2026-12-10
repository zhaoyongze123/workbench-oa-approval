import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, desc, eq, gte, like, lt, lte, or, sql } from 'drizzle-orm';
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
import { getBuildInfo } from '../config/build-info.js';
import { resolveBackupDir } from '../config/runtime-config.js';
import { APPLICATION_ID, isDevAuthEnabled } from '../workbench/browser-identity.guard.js';
import { OA_SCOPE_NAMES } from '../workbench/scope-names.js';
import { settingsSchemas, validateSettingsPatch, writableSettingsCategorySchema, type SettingsCategory } from './settings-schema.js';
export type { SettingsCategory } from './settings-schema.js';

export interface SystemSettingsBundle {
  general: {
    appName: string;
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
  };
}

const DEFAULT_SETTINGS: SystemSettingsBundle = {
  general: {
    appName: 'OA 审批平台',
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
  },
};

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);

  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    @Inject(APPLICATION_ID) private readonly applicationId: string,
  ) {}

  getPublicSettings() {
    const all = this.getAllSettings();
    return {
      appName: all.general.appName,
    };
  }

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
      if (Object.hasOwn(result, cat)) {
        try {
          const parsed: unknown = JSON.parse(row.valueJson);
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue;
          // 保留合法历史字段，忽略无关字段和损坏值，避免任意属性进入公开配置。
          const known = settingsSchemas[cat].shape;
          for (const [key, value] of Object.entries(parsed)) {
            if (!Object.hasOwn(known, key)) continue;
            const field = known[key as keyof typeof known] as import('zod').ZodTypeAny;
            const checked = field.safeParse(value);
            if (checked.success) Object.assign(result[cat], { [key]: checked.data });
          }
        } catch {
          // Ignore malformed persisted row and retain defaults
        }
      }
    }
    return result;
  }

  private configurationDigest(category: SettingsCategory, value: SystemSettingsBundle[SettingsCategory], revision: string | null = null) {
    return createHash('sha256').update(JSON.stringify([
      category, revision, Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
    ])).digest('hex');
  }

  private configurationRevision(category: SettingsCategory) {
    return this.dbCtx.db.select({ updatedAt: systemSettings.updatedAt }).from(systemSettings).where(eq(systemSettings.key, category)).get()?.updatedAt ?? null;
  }

  private nextConfigurationRevision(category: SettingsCategory) {
    const previous = Date.parse(this.configurationRevision(category) ?? '');
    return new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0)).toISOString();
  }

  getConfiguration() {
    return this.dbCtx.sqlite.transaction(() => {
      const settings = this.getAllSettings();
      const digests = Object.fromEntries(
        (Object.keys(settings) as SettingsCategory[]).map((category) =>
          [category, this.configurationDigest(category, settings[category], this.configurationRevision(category))]),
      );
      return { settings, digests, writableCategories: writableSettingsCategorySchema.options };
    })();
  }

  planCategoryChange(actorId: string, category: SettingsCategory, patch: unknown) {
    if (!writableSettingsCategorySchema.safeParse(category).success) {
      throw new BadRequestException('Agent 不允许修改此类系统配置');
    }
    const normalized = validateSettingsPatch(category, patch);
    return this.dbCtx.sqlite.transaction(() => {
      const before = this.getAllSettings()[category];
      const after = { ...before, ...normalized };
      const expectedDigest = this.configurationDigest(category, before, this.configurationRevision(category));
      const changeDigest = createHash('sha256').update(JSON.stringify([
        actorId, category, expectedDigest, Object.entries(normalized).sort(([a], [b]) => a.localeCompare(b)),
      ])).digest('hex');
      const changedKeys = Object.keys(normalized).filter((key) =>
        (before as unknown as Record<string, unknown>)[key] !== normalized[key],
      ).sort();
      return { category, before, after, patch: normalized, expectedDigest, changeDigest, changedKeys };
    })();
  }

  confirmCategoryChange(actorId: string, category: SettingsCategory, patch: unknown, expectedDigest: string, confirmedChangeDigest: string) {
    return this.dbCtx.sqlite.transaction(() => {
      const actor = this.dbCtx.db.select().from(users).where(eq(users.id, actorId)).get();
      if (!actor || actor.role !== 'admin' || actor.isActive !== 1 || actor.platformActive !== 1) throw new ForbiddenException('管理员权限已变化');
      if (this.dbCtx.db.select({ id: permissionAuditLogs.id }).from(permissionAuditLogs)
        .where(eq(permissionAuditLogs.id, 'confirm:' + confirmedChangeDigest)).get()) throw new ConflictException('确认已提交，请查询审计回执');
      const plan = this.planCategoryChange(actorId, category, patch);
      if (plan.expectedDigest !== expectedDigest || plan.changeDigest !== confirmedChangeDigest) {
        throw new ConflictException('设置已变化或确认摘要不匹配，请重新计划并确认');
      }
      if (plan.changedKeys.length > 0) {
        this.persistCategory(actorId, category, plan.before, plan.after, confirmedChangeDigest);
      }
      return { ...this.getConfiguration(), changedKeys: plan.changedKeys };
    }).immediate();
  }

  updateCategory(actorId: string, category: SettingsCategory, patch: Record<string, unknown>) {
    return this.applyCategoryPatch(actorId, category, validateSettingsPatch(category, patch));
  }

  private applyCategoryPatch(actorId: string, category: SettingsCategory, patch: Record<string, unknown>) {
    return this.dbCtx.sqlite.transaction(() => {
      const before = this.getAllSettings()[category];
      const merged = { ...before, ...patch };
      if (this.configurationDigest(category, before) !== this.configurationDigest(category, merged)) {
        this.persistCategory(actorId, category, before, merged);
      }
      return this.getAllSettings();
    }).immediate();
  }

  private persistCategory(actorId: string, category: SettingsCategory, before: SystemSettingsBundle[SettingsCategory], merged: SystemSettingsBundle[SettingsCategory], confirmationDigest?: string) {
    const now = this.nextConfigurationRevision(category);
    this.dbCtx.db.insert(systemSettings).values({
      key: category, category, valueJson: JSON.stringify(merged), updatedBy: actorId, updatedAt: now,
    }).onConflictDoUpdate({
      target: systemSettings.key,
      set: { valueJson: JSON.stringify(merged), updatedBy: actorId, updatedAt: now },
    }).run();

    this.dbCtx.db.insert(permissionAuditLogs).values({
      id: confirmationDigest ? 'confirm:' + confirmationDigest : randomUUID(), actorId, targetType: 'settings', targetId: category,
      action: `update_settings_${category}`, beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify(merged), createdAt: now,
    }).run();
  }

  resetCategory(actorId: string, category: SettingsCategory) {
    const tx = this.dbCtx.sqlite.transaction(() => {
      const current = this.getAllSettings();
      const defaults = { ...DEFAULT_SETTINGS[category] } as Record<
        string,
        unknown
      >;
      if (category === 'data') {
        defaults.lastBackupAt = current.data.lastBackupAt;
      }
      const now = this.nextConfigurationRevision(category);
      const existing = this.dbCtx.db
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, category))
        .get();
      if (existing) {
        this.dbCtx.db
          .update(systemSettings)
          .set({
            valueJson: JSON.stringify(defaults),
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
            valueJson: JSON.stringify(defaults),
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
          action: `reset_settings_${category}`,
          beforeJson: JSON.stringify(current[category]),
          afterJson: JSON.stringify(defaults),
          createdAt: now,
        })
        .run();
    });
    tx.immediate();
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

    this.applyCategoryPatch(actorId, 'data', validateSettingsPatch('data', { lastBackupAt: now }, true));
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

    this.pruneOldBackups();

    return {
      filename,
      sizeBytes: stat.size,
      createdAt: now,
    };
  }

  listBackups() {
    const dir = resolveBackupDir();
    if (!fs.existsSync(dir)) return [];
    const entries = fs.readdirSync(dir);
    return entries
      .filter((name) => name.endsWith('.sqlite'))
      .map((name) => {
        const stat = fs.statSync(path.join(dir, name));
        return {
          filename: name,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getBackupFilePath(filename: string): string {
    const safeName = path.basename(filename);
    if (safeName !== filename || !safeName.endsWith('.sqlite')) {
      throw new NotFoundException('备份文件不存在');
    }
    const dir = resolveBackupDir();
    const resolved = path.resolve(dir, safeName);
    if (!resolved.startsWith(dir + path.sep) || !fs.existsSync(resolved)) {
      throw new NotFoundException('备份文件不存在');
    }
    return resolved;
  }

  pruneOldBackups(retentionDays?: number): number {
    const days = retentionDays ?? this.getAllSettings().data.backupRetentionDays;
    const dir = resolveBackupDir();
    if (!fs.existsSync(dir)) return 0;
    const cutoffMs = Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000;
    let deleted = 0;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.sqlite')) continue;
      const fullPath = path.join(dir, name);
      const stat = fs.statSync(fullPath);
      if (stat.mtimeMs < cutoffMs) {
        fs.unlinkSync(fullPath);
        deleted += 1;
      }
    }
    return deleted;
  }

  pruneAuditLogs(retentionDays?: number): { deletedCount: number } {
    const days =
      retentionDays ?? this.getAllSettings().security.auditRetentionDays;
    const cutoff = new Date(
      Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000,
    ).toISOString();
    const result = this.dbCtx.db
      .delete(permissionAuditLogs)
      .where(lt(permissionAuditLogs.createdAt, cutoff))
      .run();
    return { deletedCount: result.changes };
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  scheduledAuditAndBackupPrune() {
    try {
      const backupsDeleted = this.pruneOldBackups();
      const { deletedCount } = this.pruneAuditLogs();
      if (backupsDeleted > 0 || deletedCount > 0) {
        this.logger.log(
          `Scheduled maintenance removed ${backupsDeleted} old backups and ${deletedCount} audit logs`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Scheduled maintenance failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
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
      .orderBy(desc(permissionAuditLogs.createdAt), desc(permissionAuditLogs.id))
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

  searchAuditMetadata(query: {
    targetType?: string; targetId?: string; actorId?: string; action?: string; confirmationDigest?: string;
    from?: string; to?: string; limit: number; offset: number;
  }) {
    // 不向模型暴露任意 before/after 快照，且不允许通过搜索命中数推断快照内容。
    const where = and(
      query.confirmationDigest ? eq(permissionAuditLogs.id, 'confirm:' + query.confirmationDigest) : undefined,
      query.targetType ? eq(permissionAuditLogs.targetType, query.targetType) : undefined,
      query.targetId ? eq(permissionAuditLogs.targetId, query.targetId) : undefined,
      query.actorId ? eq(permissionAuditLogs.actorId, query.actorId) : undefined,
      query.action ? eq(permissionAuditLogs.action, query.action) : undefined,
      query.from ? gte(permissionAuditLogs.createdAt, query.from) : undefined,
      query.to ? lte(permissionAuditLogs.createdAt, query.to) : undefined,
    );
    const total = Number(this.dbCtx.db.select({ count: sql<number>`count(*)` })
      .from(permissionAuditLogs).where(where).get()?.count ?? 0);
    const items = this.dbCtx.db.select({
      id: permissionAuditLogs.id, actorId: permissionAuditLogs.actorId, actorName: users.displayName,
      targetType: permissionAuditLogs.targetType, targetId: permissionAuditLogs.targetId,
      action: permissionAuditLogs.action, createdAt: permissionAuditLogs.createdAt,
    }).from(permissionAuditLogs).leftJoin(users, eq(users.id, permissionAuditLogs.actorId))
      .where(where).orderBy(desc(permissionAuditLogs.createdAt), desc(permissionAuditLogs.id))
      .limit(query.limit).offset(query.offset).all();
    return { items, total, limit: query.limit, offset: query.offset,
      nextOffset: query.offset + items.length < total ? query.offset + items.length : null };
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
      version: getBuildInfo().version,
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      workbench: {
        applicationId: this.applicationId,
        devAuthEnabled: isDevAuthEnabled(),
        lastSyncedAt: lastSyncedRow?.lastSyncedAt ?? null,
        registeredScopes: Object.keys(OA_SCOPE_NAMES).sort(),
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
