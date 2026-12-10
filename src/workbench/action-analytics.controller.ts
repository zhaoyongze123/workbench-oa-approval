import { assertActionReadBudget } from '../common/action-response-budget.js';
import { Body, Controller, ForbiddenException, Header, HttpCode, Post } from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor } from '@basilos-ai/workbench-sdk/nestjs';
import { AnalyticsService } from '../analytics/analytics.service.js';
import { AbilityFactory } from '../authz/ability.factory.js';
import { analyticsCapabilitiesSchema, analyticsExportSchema, analyticsQuerySchema } from './analytics-action-definitions.js';
import { UserService } from './user.service.js';

@Controller('api/actions/analytics')
export class AnalyticsActionsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly abilities: AbilityFactory,
    private readonly users: UserService,
  ) {}

  private authorize(actor: Actor) {
    const id = actor.userId();
    if (!id) throw new ForbiddenException('需要用户委托身份');
    const user = this.users.assertActive(
      this.users.ensureByWorkbenchId(id, actor.getUserDisplayName() ?? undefined),
    );
    this.abilities.assertCan({ userId: user.id, role: user.role, isActive: true }, 'read', 'Analytics');
  }

  @Post('capabilities')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.analytics.capabilities', scope: 'oa:analytics:read', identities: ['user_delegated'] })
  capabilities(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    this.authorize(actor);
    return assertActionReadBudget(this.analytics.capabilities(analyticsCapabilitiesSchema.parse(body).templateId), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Post('export')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.analytics.export', scope: 'oa:analytics:read', identities: ['user_delegated'] })
  export(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    this.authorize(actor);
    const input = analyticsExportSchema.parse(body);
    return assertActionReadBudget(this.analytics.exportReport({ ...input, from: new Date(input.from).toISOString(), to: new Date(input.to).toISOString() }, input.format), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Post('query')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.analytics.query', scope: 'oa:analytics:read', identities: ['user_delegated'] })
  query(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    this.authorize(actor);
    const input = analyticsQuerySchema.parse(body);
    return assertActionReadBudget(this.analytics.query({ ...input, from: new Date(input.from).toISOString(), to: new Date(input.to).toISOString() }), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }
}
