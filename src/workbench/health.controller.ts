import { Controller, Get, Inject } from '@nestjs/common';
import { WorkbenchPublic } from '@basilos-ai/workbench-sdk/nestjs';
import { sql } from 'drizzle-orm';
import { DB_CONTEXT } from '../approval/template.service.js';
import type { DatabaseContext } from '../db/database.js';

@Controller('api/health')
export class HealthController {
  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext) {}

  @Get('ready')
  @WorkbenchPublic()
  ready() {
    this.dbCtx.db.get(sql`SELECT 1 AS ok`);
    return { status: 'ok' };
  }
}
