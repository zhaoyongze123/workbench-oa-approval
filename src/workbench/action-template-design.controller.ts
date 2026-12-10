import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
} from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor } from '@basilos-ai/workbench-sdk/nestjs';
import { TemplateDesignService } from '../approval/template-design.service.js';
import { TemplateDesignCapabilitiesService } from '../approval/template-design-capabilities.service.js';
import { UserService } from './user.service.js';

@Controller('api/actions/template-design')
export class TemplateDesignActionsController {
  constructor(
    private readonly designs: TemplateDesignService,
    private readonly capabilities: TemplateDesignCapabilitiesService,
    private readonly users: UserService,
  ) {}
  private resolveActor(actor: Actor) {
    const id = actor.userId();
    if (!id) throw new ForbiddenException('需要用户委托身份');
    return this.users.assertActive(
      this.users.ensureByWorkbenchId(id, actor.getUserDisplayName() ?? undefined),
    );
  }

  @Post('save-draft')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.save-draft',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  save(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.designs.save(this.resolveActor(actor), body);
  }

  @Post('patch')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.patch',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  patch(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.designs.patch(this.resolveActor(actor), body);
  }

  @Post('validate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.validate',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  validate(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.designs.validate(this.resolveActor(actor), body);
  }

  @Post('simulate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.simulate',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  simulate(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.designs.simulate(this.resolveActor(actor), body);
  }

  @Post('diff')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.diff',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  diff(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.designs.diff(this.resolveActor(actor), body);
  }

  @Post('publish')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.publish',
    scope: 'oa:template:publish',
    identities: ['user_delegated'],
  })
  publish(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.designs.publish(this.resolveActor(actor), body);
  }

  @Post('restore')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.restore',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  restore(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.designs.restore(this.resolveActor(actor), body);
  }

  @Post('duplicate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.duplicate',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  duplicate(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.designs.duplicate(this.resolveActor(actor), body);
  }

  @Post('configure')
  @HttpCode(200)
  @ExposeApi({
    id: 'oa.template.configure',
    scope: 'oa:template:publish',
    identities: ['user_delegated'],
  })
  configure(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.designs.configure(this.resolveActor(actor), body);
  }

  @Get('versions')
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.versions',
    scope: 'oa:template:read',
    identities: ['user_delegated'],
  })
  versions(@WorkbenchActor() actor: Actor, @Query() query: unknown) {
    return this.designs.versions(this.resolveActor(actor), query);
  }
  @Get('capabilities')
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.capabilities',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  getCapabilities(@WorkbenchActor() actor: Actor, @Query() query: unknown) {
    return this.capabilities.get(this.resolveActor(actor), query);
  }
}
