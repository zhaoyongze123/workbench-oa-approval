import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, eq, inArray, isNull, lt } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalInstances,
  approvalTasks,
  attachments,
  notifications,
  users,
} from '../db/schema.js';
import { DB_CONTEXT } from '../approval/template.service.js';
import { SettingsService } from '../settings/settings.service.js';

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.txt',
  '.csv',
  '.xlsx',
  '.xls',
  '.docx',
  '.doc',
]);

function resolveUploadRoot(): string {
  if (process.env.OA_UPLOAD_DIR?.trim()) {
    return path.resolve(process.env.OA_UPLOAD_DIR.trim());
  }
  const dbPath = process.env.OA_DB_PATH?.trim();
  if (dbPath && dbPath !== ':memory:') {
    return path.resolve(path.dirname(dbPath), 'oa-uploads');
  }
  return path.join(os.tmpdir(), 'oa-approval-uploads');
}

@Injectable()
export class AttachmentService {
  private readonly uploadRoot: string;

  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    @Optional() private readonly settings?: SettingsService,
  ) {
    this.uploadRoot = resolveUploadRoot();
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

    fs.writeFileSync(targetPath, file.buffer);
    const now = new Date().toISOString();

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

    return {
      id,
      name: safeName,
      size: file.size,
      type: file.mimetype || 'application/octet-stream',
      createdAt: now,
    };
  }

  linkInstanceAttachments(
    instanceId: string,
    formData: Record<string, unknown>,
  ): void {
    const ids: string[] = [];
    const scan = (val: unknown) => {
      if (Array.isArray(val)) {
        for (const item of val) {
          if (
            item &&
            typeof item === 'object' &&
            typeof (item as { id?: unknown }).id === 'string'
          ) {
            ids.push((item as { id: string }).id);
          } else {
            scan(item);
          }
        }
      } else if (val && typeof val === 'object') {
        for (const v of Object.values(val as Record<string, unknown>)) {
          scan(v);
        }
      }
    };
    scan(formData);
    if (ids.length === 0) return;

    this.dbCtx.db
      .update(attachments)
      .set({ instanceId })
      .where(
        and(inArray(attachments.id, ids), isNull(attachments.instanceId)),
      )
      .run();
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

    const allowed = this.canAccessRecord(actorId, actorRole, record);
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

  deleteAttachment(actorId: string, actorRole: string, attachmentId: string) {
    const record = this.dbCtx.db
      .select()
      .from(attachments)
      .where(eq(attachments.id, attachmentId))
      .get();
    if (!record) {
      throw new NotFoundException('附件不存在');
    }
    if (actorRole !== 'admin' && record.uploaderId !== actorId) {
      throw new ForbiddenException('仅上传者或管理员可删除附件');
    }

    this.dbCtx.db
      .delete(attachments)
      .where(eq(attachments.id, attachmentId))
      .run();

    const filePath = path.resolve(this.uploadRoot, record.storageKey);
    if (
      filePath.startsWith(this.uploadRoot + path.sep) &&
      fs.existsSync(filePath)
    ) {
      fs.unlinkSync(filePath);
    }
    return { ok: true };
  }

  cleanupOrphanedAttachments(maxAgeMs = 24 * 60 * 60 * 1000): number {
    const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
    const orphans = this.dbCtx.db
      .select()
      .from(attachments)
      .where(and(isNull(attachments.instanceId), lt(attachments.createdAt, cutoff)))
      .all();

    for (const item of orphans) {
      const filePath = path.resolve(this.uploadRoot, item.storageKey);
      if (
        filePath.startsWith(this.uploadRoot + path.sep) &&
        fs.existsSync(filePath)
      ) {
        fs.unlinkSync(filePath);
      }
      this.dbCtx.db
        .delete(attachments)
        .where(eq(attachments.id, item.id))
        .run();
    }
    return orphans.length;
  }

  private canAccessRecord(
    actorId: string,
    actorRole: string,
    record: { uploaderId: string; instanceId: string | null },
  ): boolean {
    if (actorRole === 'admin' || record.uploaderId === actorId) {
      return true;
    }
    if (!record.instanceId) {
      return false;
    }
    const inst = this.dbCtx.db
      .select({ requesterId: approvalInstances.requesterId })
      .from(approvalInstances)
      .where(eq(approvalInstances.id, record.instanceId))
      .get();
    if (!inst) return false;
    if (inst.requesterId === actorId) return true;

    const task = this.dbCtx.db
      .select({ id: approvalTasks.id })
      .from(approvalTasks)
      .where(
        and(
          eq(approvalTasks.instanceId, record.instanceId),
          eq(approvalTasks.assigneeId, actorId),
        ),
      )
      .get();
    if (task) return true;

    const ccNotif = this.dbCtx.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.instanceId, record.instanceId),
          eq(notifications.userId, actorId),
          eq(notifications.type, 'cc'),
        ),
      )
      .get();
    if (ccNotif) return true;

    const actor = this.dbCtx.db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, actorId))
      .get();
    return actor?.role === 'admin';
  }
}
