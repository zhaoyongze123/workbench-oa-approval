import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, desc, eq, inArray, isNull, isNotNull, lt, sql } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalInstances,
  attachments,
  users,
} from '../db/schema.js';
import { DB_CONTEXT } from '../approval/template.service.js';
import { resolveUploadDir } from '../config/runtime-config.js';
import { historicalFieldVisibleSql } from '../approval/historical-field-policy.js';
import { SettingsService } from '../settings/settings.service.js';

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.txt',
  '.log',
  '.csv',
  '.md',
  '.json',
  '.xlsx',
  '.xls',
  '.docx',
  '.doc',
]);

const SAFE_INLINE_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.txt',
  '.csv',
  '.md',
  '.json',
]);

// Match the upload DTO, not every object with an id (e.g. personnel or detail rows).
function attachmentReferences(form: Record<string, unknown>) {
  const refs: Array<{ field: string; id: string; name: string; size: number; type?: string }> = [];
  const scan = (field: string, value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) scan(field, item);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const obj = value as Record<string, unknown>;
    if (typeof obj.id === 'string' && typeof obj.name === 'string' &&
        typeof obj.size === 'number' && (obj.type === undefined || typeof obj.type === 'string')) {
      refs.push({ field, id: obj.id, name: obj.name, size: obj.size, type: obj.type });
      return;
    }
    for (const child of Object.values(obj)) scan(field, child);
  };
  for (const [key, value] of Object.entries(form)) scan(key, value);
  return refs;
}

@Injectable()
export class AttachmentService {
  private readonly logger = new Logger(AttachmentService.name);
  private readonly uploadRoot: string;

  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    @Optional() private readonly settings?: SettingsService,
  ) {
    this.uploadRoot = resolveUploadDir();
    fs.mkdirSync(this.uploadRoot, { recursive: true });
  }

  saveUploadedFile(
    uploaderId: string,
    file: {
      originalname: string;
      mimetype: string;
      size: number;
      buffer: Buffer;
    },
    maxBytes?: number,
  ) {
    const configuredMaxBytes =
      maxBytes ??
      (this.settings?.getAllSettings().file.maxSizeMb ?? 10) * 1024 * 1024;
    if (!file || !file.buffer) {
      throw new BadRequestException('请选择需要上传的文件');
    }
    if (file.size <= 0) {
      throw new BadRequestException('不允许上传空文件');
    }
    if (file.size > configuredMaxBytes) {
      throw new BadRequestException(
        `文件大小超过限制（最大 ${Math.round(configuredMaxBytes / (1024 * 1024))} MB）`,
      );
    }

    const safeName = path.basename(file.originalname || 'file');
    const ext = path.extname(safeName).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw new BadRequestException(`不支持的文件类型：${ext || '未知'}`);
    }

    const id = randomUUID();
    const storageKey = `${id}${ext}`;
    const targetPath = path.resolve(this.uploadRoot, storageKey);
    if (!targetPath.startsWith(this.uploadRoot + path.sep)) {
      throw new BadRequestException('非法文件路径');
    }

    fs.writeFileSync(targetPath, file.buffer, { flag: 'wx', mode: 0o600 });
    const now = new Date().toISOString();

    try {
    this.dbCtx.db
      .insert(attachments)
      .values({
        id,
        instanceId: null,
        uploaderId,
        originalName: safeName,
        storageKey,
        mimeType: file.mimetype || 'application/octet-stream',
        sizeBytes: file.size,
        createdAt: now,
      })
      .run();
    } catch (error) {
      this.unlinkUnreferencedFile(storageKey);
      throw error;
    }

    return {
      id,
      name: safeName,
      size: file.size,
      type: file.mimetype || 'application/octet-stream',
      createdAt: now,
    };
  }

  // Called inside the same SQLite transaction as approval create/patch.
  linkInstanceAttachments(
    actorId: string,
    instanceId: string,
    formData: Record<string, unknown>,
    previousFormData: Record<string, unknown> = {},
  ): void {
    if (!this.dbCtx.sqlite.inTransaction) throw new Error('附件关联必须在审批事务内');
    const previous = new Set(attachmentReferences(previousFormData).map((ref) => JSON.stringify([ref.field, ref.id, ref.name, ref.size, ref.type])));
    const refs = attachmentReferences(formData).filter((ref) =>
      !previous.has(JSON.stringify([ref.field, ref.id, ref.name, ref.size, ref.type])),
    );
    const ids = [...new Set(refs.map((ref) => ref.id))];
    if (ids.length === 0) return;
    if (ids.length > 100) throw new BadRequestException('单次最多关联100个附件');
    const rows = this.dbCtx.db.select().from(attachments).where(inArray(attachments.id, ids)).all();
    const byId = new Map(rows.map((row) => [row.id, row]));
    // A member cannot attach another member's orphan or move an attachment from a different instance.
    // Reusing an already linked attachment in a new field is permitted only for its uploader.
    for (const ref of refs) {
      const row = byId.get(ref.id);
      if (!row || row.uploaderId !== actorId || (row.instanceId && row.instanceId !== instanceId)) {
        throw new ForbiddenException('附件不存在、非本人上传或已关联其他审批单');
      }
      if (row.originalName !== ref.name || row.sizeBytes !== ref.size || (ref.type !== undefined && row.mimeType !== ref.type)) {
        throw new BadRequestException('附件元数据不一致，请重新读取上传结果');
      }
    }
    const orphanIds = rows.filter((row) => row.instanceId === null).map((row) => row.id);
    if (orphanIds.length > 0) {
      const updated = this.dbCtx.db.update(attachments).set({ instanceId })
        .where(and(inArray(attachments.id, orphanIds), eq(attachments.uploaderId, actorId), isNull(attachments.instanceId))).run();
      if (updated.changes !== orphanIds.length) throw new ForbiddenException('附件关联状态已变化');
    }
  }

  // Reuse the same conservative field authorization for direct reads and SQL-filtered lists.
  // Historical stage-level hidden fields are not exposed to non-requesters, even via admin file management.
  private visibleAttachmentsSql(actorId: string, allowStorageAdmin: boolean) {
    const refMatch = sql`EXISTS (
      SELECT 1 FROM json_tree(CASE WHEN f.type IN ('object','array') THEN f.value ELSE '{}' END) j
      WHERE j.key = 'id' AND j.type = 'text' AND j.value = ${attachments.id}
    )`;
    const data = sql`CASE WHEN json_valid(i.form_data_json) THEN i.form_data_json ELSE '{}' END`;
    return sql`(
      (${attachments.instanceId} IS NULL AND (${attachments.uploaderId} = ${actorId} OR ${allowStorageAdmin ? 1 : 0} = 1))
      OR EXISTS (
        SELECT 1 FROM approval_instances i
        JOIN approval_template_versions v ON v.id = i.template_version_id
        WHERE i.id = ${attachments.instanceId}
          AND (
            i.requester_id = ${actorId} OR ${allowStorageAdmin ? 1 : 0} = 1
            OR EXISTS (SELECT 1 FROM approval_tasks t WHERE t.instance_id = i.id AND t.assignee_id = ${actorId})
            OR EXISTS (SELECT 1 FROM notifications n WHERE n.instance_id = i.id AND n.user_id = ${actorId} AND n.type = 'cc')
          )
          AND EXISTS (SELECT 1 FROM json_each(${data}) f WHERE ${refMatch})
          AND (
            i.requester_id = ${actorId}
            OR (v.flow_schema_version = 1)
            OR (
              v.flow_schema_version = 2 AND NOT EXISTS (
                SELECT 1 FROM json_each(${data}) f
                WHERE ${refMatch}
                  AND NOT ${historicalFieldVisibleSql(sql.raw('v.flow_rules_json'), sql.raw('f.key'))}
              )
            )
          )
      )
    )`;
  }

  getAuthorizedAttachment(actorId: string, actorRole: string, attachmentId: string) {
    const record = this.dbCtx.db
      .select()
      .from(attachments)
      .where(eq(attachments.id, attachmentId))
      .get();
    if (!record) {
      throw new NotFoundException('附件不存在');
    }

    const allowed = this.dbCtx.db.select({ id: attachments.id }).from(attachments)
      .where(and(eq(attachments.id, attachmentId), this.visibleAttachmentsSql(actorId, actorRole === 'admin'))).get();
    if (!allowed) {
      throw new ForbiddenException('无权访问该附件');
    }

    const filePath = path.resolve(this.uploadRoot, record.storageKey);
    if (
      !filePath.startsWith(this.uploadRoot + path.sep) ||
      !fs.existsSync(filePath)
    ) {
      throw new NotFoundException('附件文件已丢失');
    }

    return { record, filePath };
  }

  // Delete the orphan row under the writer lock before touching the filesystem.
  // A failed unlink must never leave a referenced attachment missing its content.
  private unlinkUnreferencedFile(storageKey: string): boolean {
    const filePath = path.resolve(this.uploadRoot, storageKey);
    if (!filePath.startsWith(this.uploadRoot + path.sep)) return false;
    try {
      fs.unlinkSync(filePath);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.logger.warn('Unreferenced attachment file could not be removed');
      return false;
    }
  }

  deleteAttachment(actorId: string, actorRole: string, attachmentId: string) {
    const record = this.dbCtx.sqlite.transaction(() => {
      const row = this.dbCtx.db.select().from(attachments).where(eq(attachments.id, attachmentId)).get();
      if (!row) throw new NotFoundException('附件不存在');
      if (actorRole !== 'admin' && row.uploaderId !== actorId) throw new ForbiddenException('仅上传者或管理员可删除附件');
      if (row.instanceId) throw new ForbiddenException('已提交审批单的附件不可删除');
      const deleted = this.dbCtx.db.delete(attachments).where(and(eq(attachments.id, attachmentId), isNull(attachments.instanceId))).run();
      if (deleted.changes !== 1) throw new ForbiddenException('附件关联状态已变化');
      return row;
    }).immediate();
    this.unlinkUnreferencedFile(record.storageKey);
    return { ok: true };
  }

  isInlinePreviewable(filename: string): boolean {
    const ext = path.extname(filename || '').toLowerCase();
    return SAFE_INLINE_EXTENSIONS.has(ext);
  }

  getUploadConfig() {
    const fileSettings = this.settings?.getAllSettings().file;
    return {
      maxSizeMb: fileSettings?.maxSizeMb ?? 10,
      orphanRetentionHours: fileSettings?.orphanRetentionHours ?? 24,
      allowedExtensions: Array.from(ALLOWED_EXTENSIONS),
    };
  }

  listAttachments(
    actorId: string,
    actorRole: string,
    query: {
      scope?: 'mine' | 'all';
      status?: 'all' | 'linked' | 'orphan';
      q?: string;
      page?: number;
      pageSize?: number;
    } = {},
  ) {
    const scope = query.scope === 'all' ? 'all' : 'mine';
    if (scope === 'all' && actorRole !== 'admin') {
      throw new ForbiddenException('仅管理员可查看全局附件列表');
    }

    const scopeWhere = and(
      scope === 'mine' ? eq(attachments.uploaderId, actorId) : undefined,
      this.visibleAttachmentsSql(actorId, actorRole === 'admin' && scope === 'all'),
    );
    const aggregate = this.dbCtx.db.select({
      totalCount: sql<number>`count(*)`,
      totalBytes: sql<number>`coalesce(sum(${attachments.sizeBytes}), 0)`,
      orphanCount: sql<number>`coalesce(sum(case when ${attachments.instanceId} is null then 1 else 0 end), 0)`,
      orphanBytes: sql<number>`coalesce(sum(case when ${attachments.instanceId} is null then ${attachments.sizeBytes} else 0 end), 0)`,
    }).from(attachments).where(scopeWhere).get();
    const stats = aggregate ?? { totalCount: 0, totalBytes: 0, orphanCount: 0, orphanBytes: 0 };
    const statusFilter = query.status ?? 'all';
    const keyword = query.q?.trim().toLowerCase() ?? '';
    const where = and(scopeWhere,
      statusFilter === 'linked' ? isNotNull(attachments.instanceId) : statusFilter === 'orphan' ? isNull(attachments.instanceId) : undefined,
      keyword ? sql`instr(lower(${attachments.originalName}), ${keyword}) > 0` : undefined,
    );
    const page = Number.isSafeInteger(query.page) ? Math.min(50000, Math.max(1, query.page!)) : 1;
    const pageSize = Number.isSafeInteger(query.pageSize) ? Math.min(100, Math.max(1, query.pageSize!)) : 20;
    const offset = (page - 1) * pageSize;
    const total = Number(this.dbCtx.db.select({ count: sql<number>`count(*)` }).from(attachments).where(where).get()?.count ?? 0);
    const paged = this.dbCtx.db.select({
      id: attachments.id, instanceId: attachments.instanceId, uploaderId: attachments.uploaderId,
      originalName: attachments.originalName, mimeType: attachments.mimeType, sizeBytes: attachments.sizeBytes,
      createdAt: attachments.createdAt,
    }).from(attachments).where(where).orderBy(desc(attachments.createdAt), desc(attachments.id))
      .limit(pageSize).offset(offset).all();

    const uploaderIds = Array.from(new Set(paged.map((r) => r.uploaderId)));
    const uploaderMap = new Map<string, string>();
    if (uploaderIds.length > 0) {
      const uploaderRows = this.dbCtx.db
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(inArray(users.id, uploaderIds))
        .all();
      for (const u of uploaderRows) {
        uploaderMap.set(u.id, u.displayName);
      }
    }

    const instanceIds = Array.from(
      new Set(
        paged
          .map((r) => r.instanceId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const instanceMap = new Map<
      string,
      { status: string; title: string | null }
    >();
    if (instanceIds.length > 0) {
      const instRows = this.dbCtx.db
        .select({
          id: approvalInstances.id,
          status: approvalInstances.status,
          requesterId: approvalInstances.requesterId,
          formDataJson: approvalInstances.formDataJson,
        })
        .from(approvalInstances)
        .where(inArray(approvalInstances.id, instanceIds))
        .all();
      for (const inst of instRows) {
        let title: string | null = null;
        try {
          const parsed = JSON.parse(inst.formDataJson) as Record<
            string,
            unknown
          >;
          const rawTitle = parsed.title ?? parsed.subject;
          if (inst.requesterId === actorId && typeof rawTitle === 'string' && rawTitle.trim()) {
            title = rawTitle.trim();
          }
        } catch {
          title = null;
        }
        instanceMap.set(inst.id, { status: inst.status, title });
      }
    }

    const items = paged.map((item) => {
      const instInfo = item.instanceId
        ? instanceMap.get(item.instanceId)
        : undefined;
      return {
        id: item.id,
        name: item.originalName,
        size: item.sizeBytes,
        type: item.mimeType,
        instanceId: item.instanceId,
        instanceStatus: instInfo?.status ?? null,
        instanceTitle: instInfo?.title ?? null,
        uploaderId: item.uploaderId,
        uploaderName: uploaderMap.get(item.uploaderId) ?? item.uploaderId,
        createdAt: item.createdAt,
      };
    });

    return {
      items,
      total,
      page,
      pageSize,
      stats,
    };
  }

  searchMetadata(actorId: string, query: { instanceId?: string; limit: number; offset: number }) {
    const where = and(
      this.visibleAttachmentsSql(actorId, false),
      query.instanceId ? eq(attachments.instanceId, query.instanceId) : eq(attachments.uploaderId, actorId),
    );
    const total = Number(this.dbCtx.db.select({ count: sql<number>`count(*)` }).from(attachments).where(where).get()?.count ?? 0);
    const items = this.dbCtx.db.select({
      id: attachments.id, instanceId: attachments.instanceId, name: attachments.originalName,
      size: attachments.sizeBytes, type: attachments.mimeType, createdAt: attachments.createdAt,
    }).from(attachments).where(where).orderBy(desc(attachments.createdAt), desc(attachments.id))
      .limit(query.limit).offset(query.offset).all();
    return { items, total, limit: query.limit, offset: query.offset,
      nextOffset: query.offset + items.length < total ? query.offset + items.length : null };
  }

  cleanupOrphanedAttachments(maxAgeMs = 24 * 60 * 60 * 1000): number {
    return this.cleanupOrphanedAttachmentsWithReport(maxAgeMs).deletedCount;
  }

  cleanupOrphanedAttachmentsWithReport(maxAgeMs?: number): {
    deletedCount: number;
    freedBytes: number;
  } {
    const effectiveMaxAgeMs =
      maxAgeMs ??
      (this.settings?.getAllSettings().file.orphanRetentionHours ?? 24) *
        60 *
        60 *
        1000;
    const cutoff = new Date(Date.now() - effectiveMaxAgeMs).toISOString();
    let deletedCount = 0;
    let freedBytes = 0;
    // Each batch has a short immediate transaction. Link/create uses the same
    // SQLite writer lock. Once committed, the removed IDs cannot be attached.
    for (;;) {
      const claimed = this.dbCtx.sqlite.transaction(() => {
        const rows = this.dbCtx.db.select().from(attachments)
          .where(and(isNull(attachments.instanceId), lt(attachments.createdAt, cutoff)))
          .limit(100).all();
        for (const row of rows) {
          const result = this.dbCtx.db.delete(attachments)
            .where(and(eq(attachments.id, row.id), isNull(attachments.instanceId), lt(attachments.createdAt, cutoff))).run();
          if (result.changes !== 1) throw new Error('Orphan claim changed inside transaction');
        }
        return rows;
      }).immediate();
      for (const row of claimed) {
        deletedCount++;
        if (this.unlinkUnreferencedFile(row.storageKey)) freedBytes += row.sizeBytes;
      }
      if (claimed.length < 100) break;
    }
    return { deletedCount, freedBytes };
  }

  @Cron(CronExpression.EVERY_HOUR)
  scheduledOrphanCleanup() {
    try {
      const result = this.cleanupOrphanedAttachmentsWithReport();
      if (result.deletedCount > 0) {
        this.logger.log(
          `Scheduled orphan attachment cleanup removed ${result.deletedCount} files (${result.freedBytes} bytes)`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Scheduled orphan attachment cleanup failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

}
