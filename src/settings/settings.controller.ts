import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AbilityFactory } from '../authz/ability.factory.js';
import {
  BrowserIdentityGuard,
  type MemberRequest,
} from '../workbench/browser-identity.guard.js';
import { SettingsService, type SettingsCategory } from './settings.service.js';

const VALID_CATEGORIES = new Set<SettingsCategory>([
  'general',
  'approval',
  'notification',
  'file',
  'data',
  'security',
]);

const patchBodySchema = z.record(z.unknown());

@Controller('api/admin')
@UseGuards(BrowserIdentityGuard)
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly abilities: AbilityFactory,
  ) {}

  @Get('settings')
  getSettings(@Req() req: MemberRequest) {
    this.abilities.assertCan(
      {
        userId: req.member.localUserId,
        role: req.member.role,
        isActive: true,
      },
      'manage',
      'Settings',
      '仅管理员可查看系统设置',
    );
    return this.settings.getAllSettings();
  }

  @Patch('settings/:category')
  updateCategory(
    @Req() req: MemberRequest,
    @Param('category') category: string,
    @Body() body: unknown,
  ) {
    this.abilities.assertCan(
      {
        userId: req.member.localUserId,
        role: req.member.role,
        isActive: true,
      },
      'manage',
      'Settings',
      '仅管理员可修改系统设置',
    );
    if (!VALID_CATEGORIES.has(category as SettingsCategory)) {
      throw new BadRequestException(`不支持的设置分类：${category}`);
    }
    const patch = patchBodySchema.parse(body);
    return this.settings.updateCategory(
      req.member.localUserId,
      category as SettingsCategory,
      patch,
    );
  }

  @Post('settings/backup')
  backupDatabase(@Req() req: MemberRequest) {
    this.abilities.assertCan(
      {
        userId: req.member.localUserId,
        role: req.member.role,
        isActive: true,
      },
      'manage',
      'Settings',
      '仅管理员可执行数据库备份',
    );
    return this.settings.createDatabaseBackup(req.member.localUserId);
  }

  @Get('audit-logs')
  listAuditLogs(
    @Req() req: MemberRequest,
    @Query('search') search?: string,
    @Query('targetType') targetType?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    this.abilities.assertCan(
      {
        userId: req.member.localUserId,
        role: req.member.role,
        isActive: true,
      },
      'read',
      'AuditLog',
      '仅管理员可查看审计日志',
    );
    return this.settings.listAuditLogs({
      search,
      targetType,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('system/status')
  getSystemStatus(@Req() req: MemberRequest) {
    this.abilities.assertCan(
      {
        userId: req.member.localUserId,
        role: req.member.role,
        isActive: true,
      },
      'manage',
      'Settings',
      '仅管理员可查看系统运行状态',
    );
    return this.settings.getSystemStatus();
  }
}
