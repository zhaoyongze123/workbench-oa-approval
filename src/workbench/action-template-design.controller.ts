import { assertActionReadBudget } from '../common/action-response-budget.js';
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
  async validate(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return assertActionReadBudget(await this.designs.validate(this.resolveActor(actor), body), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Post('simulate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.simulate',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  async simulate(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return assertActionReadBudget(await this.designs.simulate(this.resolveActor(actor), body), '模拟结果超出预算，请减少场景数或 maxSteps');
  }

  @Post('diff')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.diff',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  async diff(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return assertActionReadBudget(await this.designs.diff(this.resolveActor(actor), body), '差异超出预算，请按更小变更批次比较');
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

  @Post('delete-draft')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.delete-draft',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  deleteDraft(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.designs.deleteDraft(this.resolveActor(actor), body);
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
    return assertActionReadBudget(this.designs.versions(this.resolveActor(actor), query), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }
  @Get('capabilities')
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.template.capabilities',
    scope: 'oa:template:design',
    identities: ['user_delegated'],
  })
  getCapabilities(@WorkbenchActor() actor: Actor, @Query() query: unknown) {
    return assertActionReadBudget(this.capabilities.get(this.resolveActor(actor), query), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }
}
