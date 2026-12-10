import { assertActionReadBudget } from '../common/action-response-budget.js';
import { Body, Controller, ForbiddenException, Get, Header, HttpCode, Post, Query } from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor } from '@basilos-ai/workbench-sdk/nestjs';
import { z } from 'zod';
import { AbilityFactory, type AppSubject } from '../authz/ability.factory.js';
import { SettingsService } from '../settings/settings.service.js';
import { auditSearchActionSchema, settingsUpdateActionSchema } from './system-action-definitions.js';
import { UserService } from './user.service.js';

@Controller('api/actions/system')
export class SystemActionsController {
  constructor(private readonly settings: SettingsService, private readonly abilities: AbilityFactory, private readonly users: UserService) {}

  private authorized(actor: Actor, subject: AppSubject) {
    const wbId = actor.userId();
    if (!wbId) throw new ForbiddenException('需要用户委托身份');
    const user = this.users.assertActive(this.users.ensureByWorkbenchId(wbId, actor.getUserDisplayName() ?? undefined));
    this.abilities.assertCan({ userId: user.id, role: user.role, isActive: true }, subject === 'AuditLog' ? 'read' : 'manage', subject);
    return user;
  }

  @Get('settings')
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.settings.get', scope: 'oa:settings:read', identities: ['user_delegated'] })
  getSettings(@WorkbenchActor() actor: Actor, @Query() query: unknown) {
    this.authorized(actor, 'Settings');
    z.object({}).strict().parse(query);
    return assertActionReadBudget(this.settings.getConfiguration(), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Post('settings/update')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.settings.update', scope: 'oa:settings:write', identities: ['user_delegated'] })
  updateSettings(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.authorized(actor, 'Settings');
    const input = settingsUpdateActionSchema.parse(body);
    if (input.mode === 'plan') return { mode: 'plan' as const, ...this.settings.planCategoryChange(user.id, input.category, input.patch) };
    return { mode: 'confirm' as const, ...this.settings.confirmCategoryChange(
      user.id, input.category, input.patch, input.expectedDigest!, input.confirmedChangeDigest!,
    ) };
  }

  @Post('audit/search')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.audit.search', scope: 'oa:audit:read', identities: ['user_delegated'] })
  auditSearch(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.authorized(actor, 'AuditLog');
    const input = auditSearchActionSchema.parse(body);
    return assertActionReadBudget(this.settings.searchAuditMetadata({
      ...input, ...(input.confirmationDigest ? { actorId: user.id } : {}), from: input.from ? new Date(input.from).toISOString() : undefined,
      to: input.to ? new Date(input.to).toISOString() : undefined,
    }), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Get('status')
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.system.status', scope: 'oa:system:read', identities: ['user_delegated'] })
  status(@WorkbenchActor() actor: Actor, @Query() query: unknown) {
    this.authorized(actor, 'Settings');
    z.object({}).strict().parse(query);
    const result = this.settings.getSystemStatus();
    return assertActionReadBudget({
      localDatabaseReadable: true as const, version: result.version, uptimeSeconds: result.uptimeSeconds,
      counts: result.counts, lastSyncedAt: result.workbench.lastSyncedAt,
      configuredScopes: result.workbench.registeredScopes, platformConnectivity: 'not_checked' as const,
    }, '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }
}
