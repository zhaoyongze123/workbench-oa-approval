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
    return this.directory.search(input);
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
    return this.templates.search({ id: user.id, role: user.role }, input);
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
    return this.templates.get({ id: user.id, role: user.role }, input);
  }
}
