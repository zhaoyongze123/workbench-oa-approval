import { assertActionReadBudget } from '../common/action-response-budget.js';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Query,
} from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor } from '@basilos-ai/workbench-sdk/nestjs';
import {
  TemplateGetSchema,
  TemplateSearchSchema,
} from '../approval/template-query.schemas.js';
import { TemplateQueryService } from '../approval/template-query.service.js';
import { DirectorySearchSchema } from '../users/directory.schemas.js';
import { DirectoryService } from '../users/directory.service.js';
import { UserService } from './user.service.js';

@Controller('api/actions')
export class DiscoveryActionsController {
  constructor(
    private readonly directory: DirectoryService,
    private readonly templates: TemplateQueryService,
    private readonly users: UserService,
  ) {}

  private resolveActorUser(actor: Actor) {
    const workbenchUserId = actor.userId();
    if (!workbenchUserId) {
      throw new ForbiddenException('需要当前成员的用户委托身份');
    }
    return this.users.assertActive(
      this.users.ensureByWorkbenchId(
        workbenchUserId,
        actor.getUserDisplayName() ?? undefined,
      ),
    );
  }

  @Post('directory/search')
  @HttpCode(200)
  @ExposeApi({
    id: 'oa.directory.search',
    scope: 'oa:org:read',
    identities: ['user_delegated'],
  })
  searchDirectory(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    this.resolveActorUser(actor);
    const input = DirectorySearchSchema.parse(body);
    return assertActionReadBudget(this.directory.search(input), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Get('templates')
  @ExposeApi({
    id: 'oa.template.search',
    scope: 'oa:template:read',
    identities: ['user_delegated'],
  })
  searchTemplates(@WorkbenchActor() actor: Actor, @Query() query: unknown) {
    const user = this.resolveActorUser(actor);
    const input = TemplateSearchSchema.parse(query);
    return assertActionReadBudget(this.templates.search({ id: user.id, role: user.role }, input), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Post('templates/read')
  @HttpCode(200)
  @ExposeApi({
    id: 'oa.template.get',
    scope: 'oa:template:read',
    identities: ['user_delegated'],
  })
  getTemplate(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    const input = TemplateGetSchema.parse(body);
    return assertActionReadBudget(this.templates.get({ id: user.id, role: user.role }, input), '模板分区超出预算，请分别读取 metadata、form、ui、flow 或 launchPolicy');
  }
}
