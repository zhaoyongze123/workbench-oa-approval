import { Body, Controller, ForbiddenException, Header, HttpCode, Post } from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor } from '@basilos-ai/workbench-sdk/nestjs';
import { AnalyticsService } from '../analytics/analytics.service.js';
import { AbilityFactory } from '../authz/ability.factory.js';
import { analyticsQuerySchema } from './analytics-action-definitions.js';
import { UserService } from './user.service.js';

@Controller('api/actions/analytics')
export class AnalyticsActionsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly abilities: AbilityFactory,
    private readonly users: UserService,
  ) {}

  @Post('query')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.analytics.query', scope: 'oa:analytics:read', identities: ['user_delegated'] })
  query(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const id = actor.userId();
    if (!id) throw new ForbiddenException('需要用户委托身份');
    const user = this.users.assertActive(
      this.users.ensureByWorkbenchId(id, actor.getUserDisplayName() ?? undefined),
    );
    this.abilities.assertCan({ userId: user.id, role: user.role, isActive: true }, 'read', 'Analytics');
    const input = analyticsQuerySchema.parse(body);
    return this.analytics.query({ ...input, from: new Date(input.from).toISOString(), to: new Date(input.to).toISOString() });
  }
}
