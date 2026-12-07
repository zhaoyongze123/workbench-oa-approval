import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
} from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor } from '@basilos-ai/workbench-sdk/nestjs';
import { z } from 'zod';
import { ApprovalService } from '../approval/approval.service.js';
import { UserService } from './user.service.js';

const createActionSchema = z.object({
  templateId: z.string().min(1),
  formData: z.record(z.unknown()),
});

const decideActionSchema = z.object({
  taskId: z.string().min(1),
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().optional(),
});

@Controller('api/actions/approvals')
export class ApprovalActionsController {
  constructor(
    private readonly approvals: ApprovalService,
    private readonly users: UserService,
  ) {}

  private resolveActorUser(actor: Actor) {
    const wbId = actor.userId();
    if (!wbId) {
      throw new ForbiddenException('需要当前成员的用户委托身份');
    }
    return this.users.ensureByWorkbenchId(
      wbId,
      actor.getUserDisplayName() ?? undefined,
    );
  }

  @Get()
  @ExposeApi({
    id: 'oa.approval.list',
    scope: 'oa:read',
    identities: ['user_delegated'],
  })
  list(@WorkbenchActor() actor: Actor) {
    const user = this.resolveActorUser(actor);
    return {
      instances: this.approvals.listMyInstances(user.id),
      todoTasks: this.approvals.listMyTodoTasks(user.id),
    };
  }

  @Post()
  @ExposeApi({
    id: 'oa.approval.create',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  create(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    const parsed = createActionSchema.parse(body);
    return this.approvals.createInstance(user.id, {
      ...parsed,
      channel: 'gateway',
    });
  }

  @Post(':id/decide')
  @ExposeApi({
    id: 'oa.approval.decide',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  decide(
    @WorkbenchActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const user = this.resolveActorUser(actor);
    const parsed = decideActionSchema.parse(body);
    return this.approvals.decideTask(user.id, {
      instanceId: id,
      ...parsed,
      channel: 'gateway',
    });
  }
}
