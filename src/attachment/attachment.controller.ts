import fs from 'node:fs';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import multer from 'multer';
import { TextDecoder } from 'node:util';
import { AbilityFactory } from '../authz/ability.factory.js';
import {
  BrowserIdentityGuard,
  type MemberRequest,
} from '../workbench/browser-identity.guard.js';
import { AttachmentService } from './attachment.service.js';

function decodeMulterFilename(originalname: string): string {
  // Multer/busboy 会把部分 UTF-8 文件名头字节按 Latin-1 暴露；仅严格按 UTF-8 可解码时还原，避免破坏原生 Latin-1 名称。
  for (const character of originalname) {
    if (character.codePointAt(0)! > 0xff) return originalname;
  }

  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      Buffer.from(originalname, 'latin1'),
    );
  } catch {
    return originalname;
  }
}

@Controller('api/attachments')
@UseGuards(BrowserIdentityGuard)
export class AttachmentController {
  constructor(
    private readonly attachments: AttachmentService,
    private readonly abilities: AbilityFactory,
  ) {}

  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      storage: multer.memoryStorage(),
      limits: { fileSize: 50 * 1024 * 1024 },
    }),
  )
  upload(
    @Req() req: MemberRequest,
    @UploadedFile()
    file: {
      originalname: string;
      mimetype: string;
      size: number;
      buffer: Buffer;
    },
  ) {
    this.abilities.assertCan(
      {
        userId: req.member.localUserId,
        role: req.member.role,
        isActive: true,
      },
      'create',
      'Attachment',
      '无权上传附件',
    );
    return this.attachments.saveUploadedFile(
      req.member.localUserId,
      file ? { ...file, originalname: decodeMulterFilename(file.originalname) } : file,
    );
  }

  @Get('config')
  getConfig() {
    return this.attachments.getUploadConfig();
  }

  @Get()
  list(
    @Req() req: MemberRequest,
    @Query('scope') scope?: 'mine' | 'all',
    @Query('status') status?: 'all' | 'linked' | 'orphan',
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    this.abilities.assertCan(
      {
        userId: req.member.localUserId,
        role: req.member.role,
        isActive: true,
      },
      'read',
      'Attachment',
      '无权查看附件列表',
    );
    return this.attachments.listAttachments(
      req.member.localUserId,
      req.member.role,
      {
        scope,
        status,
        q,
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      },
    );
  }

  @Post('cleanup')
  cleanup(
    @Req() req: MemberRequest,
    @Body() body?: { maxAgeHours?: number },
  ) {
    if (req.member.role !== 'admin') {
      throw new ForbiddenException('仅管理员可执行附件清理');
    }
    const maxAgeMs =
      typeof body?.maxAgeHours === 'number' && Number.isFinite(body.maxAgeHours)
        ? Math.max(0, body.maxAgeHours) * 60 * 60 * 1000
        : undefined;
    return this.attachments.cleanupOrphanedAttachmentsWithReport(maxAgeMs);
  }

  @Get(':id')
  download(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Query('inline') inline: string | undefined,
    @Res() res: Response,
  ) {
    this.abilities.assertCan(
      {
        userId: req.member.localUserId,
        role: req.member.role,
        isActive: true,
      },
      'read',
      'Attachment',
      '无权下载附件',
    );
    const { record, filePath } = this.attachments.getAuthorizedAttachment(
      req.member.localUserId,
      req.member.role,
      id,
    );
    const wantsInline = inline === 'true' || inline === '1';
    const disposition =
      wantsInline && this.attachments.isInlinePreviewable(record.originalName)
        ? 'inline'
        : 'attachment';
    // Uploaded Content-Type is caller controlled. Never serve active HTML/SVG
    // or script under the application's authenticated origin.
    const inlineTypes: Record<string, string> = {
      pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
      webp: 'image/webp', gif: 'image/gif',
    };
    const ext = record.originalName.split('.').pop()?.toLowerCase() ?? '';
    res.setHeader('Content-Type', disposition === 'inline'
      ? (inlineTypes[ext] ?? 'text/plain; charset=utf-8') : 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename*=UTF-8''${encodeURIComponent(record.originalName)}`,
    );
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(404).end();
      else res.destroy();
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  @Delete(':id')
  remove(@Req() req: MemberRequest, @Param('id') id: string) {
    return this.attachments.deleteAttachment(
      req.member.localUserId,
      req.member.role,
      id,
    );
  }
}
