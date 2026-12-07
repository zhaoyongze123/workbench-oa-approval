import {
  Controller,
  Get,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AbilityFactory } from '../authz/ability.factory.js';
import {
  BrowserIdentityGuard,
  type MemberRequest,
} from '../workbench/browser-identity.guard.js';
import { AnalyticsService } from './analytics.service.js';

@Controller('api/admin/analytics')
@UseGuards(BrowserIdentityGuard)
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly abilities: AbilityFactory,
  ) {}

  @Get()
  getDashboard(
    @Req() req: MemberRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('granularity') granularity?: string,
    @Query('templateId') templateId?: string,
    @Query('metricField') metricField?: string,
  ) {
    this.abilities.assertCan(
      {
        userId: req.member.localUserId,
        role: req.member.role,
        isActive: true,
      },
      'read',
      'Analytics',
      '仅管理员可查看统计分析',
    );
    return this.analytics.getDashboard({
      from,
      to,
      granularity:
        granularity === 'week' || granularity === 'month' ? granularity : 'day',
      templateId,
      metricField,
    });
  }

  @Get('export')
  exportReport(
    @Req() req: MemberRequest,
    @Res() res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('templateId') templateId?: string,
    @Query('format') format?: string,
  ) {
    this.abilities.assertCan(
      {
        userId: req.member.localUserId,
        role: req.member.role,
        isActive: true,
      },
      'export',
      'Analytics',
      '仅管理员可导出统计报表',
    );
    const result = this.analytics.exportInstances({
      from,
      to,
      templateId,
      format: format === 'json' ? 'json' : 'csv',
    });
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`,
    );
    res.send(result.content);
  }
}
