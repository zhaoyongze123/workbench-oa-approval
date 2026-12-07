import fs from 'node:fs';
import {
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import multer from 'multer';
import { AbilityFactory } from '../authz/ability.factory.js';
import {
  BrowserIdentityGuard,
  type MemberRequest,
} from '../workbench/browser-identity.guard.js';
import { AttachmentService } from './attachment.service.js';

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
      limits: { fileSize: 10 * 1024 * 1024 },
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
    return this.attachments.saveUploadedFile(req.member.localUserId, file);
  }

  @Get(':id')
  download(
    @Req() req: MemberRequest,
    @Param('id') id: string,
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
    res.setHeader('Content-Type', record.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(record.originalName)}`,
    );
    fs.createReadStream(filePath).pipe(res);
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
