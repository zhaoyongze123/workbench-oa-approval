import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import { WorkbenchPublic } from '@basilos-ai/workbench-sdk/nestjs';
import { sql } from 'drizzle-orm';
import { DB_CONTEXT } from '../approval/template.service.js';
import { getBuildInfo } from '../config/build-info.js';
import { resolveDeploymentTier } from '../config/runtime-config.js';
import type { DatabaseContext } from '../db/database.js';

@Controller('api/health')
export class HealthController {
  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext) {}

  /** 存活探针：只反映进程可用，不触碰数据库，避免探针放大故障。 */
  @Get('live')
  @WorkbenchPublic()
  live() {
    return { status: 'ok', ...this.metadata() };
  }

  /** 就绪探针：数据库不可用时返回 503，供网关与编排层停止流量。 */
  @Get('ready')
  @WorkbenchPublic()
  ready() {
    try {
      this.dbCtx.db.get(sql`SELECT 1 AS ok`);
    } catch {
      throw new ServiceUnavailableException('数据库不可用');
    }
    return {
      status: 'ok',
      checks: { database: 'ok' },
      ...this.metadata(),
    };
  }

  private metadata() {
    const build = getBuildInfo();
    return {
      tier: resolveDeploymentTier(),
      version: build.version,
      commit: build.commit,
      buildTime: build.buildTime,
      uptimeSeconds: Math.round(process.uptime()),
    };
  }
}
