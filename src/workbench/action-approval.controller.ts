import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor } from '@basilos-ai/workbench-sdk/nestjs';
import { z } from 'zod';
import { ApprovalService } from '../approval/approval.service.js';
import { TemplateService } from '../approval/template.service.js';
import { UserService } from './user.service.js';

const listActionSchema = z.object({
  scope: z.enum(['all', 'initiated', 'todo', 'done']).optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']).optional(),
  search: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const createActionSchema = z.object({
  templateId: z.string().min(1),
  formData: z.record(z.unknown()),
  idempotencyKey: z.string().min(1).max(128).optional(),
});

const decideActionSchema = z.object({
  taskId: z.string().min(1),
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().max(1000).optional(),
});

const transferActionSchema = z.object({
  taskId: z.string().min(1),
  targetUserId: z.string().min(1),
  comment: z.string().max(1000).optional(),
});

const commentActionSchema = z.object({
  content: z.string().trim().min(1).max(2000),
});

@Controller('api/actions/approvals')
export class ApprovalActionsController {
  constructor(
    private readonly approvals: ApprovalService,
    private readonly templates: TemplateService,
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

  @Get('templates')
  @ExposeApi({
    id: 'oa.template.list',
    scope: 'oa:read',
    identities: ['user_delegated'],
  })
  listTemplates(@WorkbenchActor() actor: Actor) {
    const user = this.resolveActorUser(actor);
    if (user.isActive === 0) {
      throw new ForbiddenException('当前账号已在 OA 应用内停用');
    }
    return { templates: this.templates.listPublishedTemplates(user.id, user.role) };
  }

  @Get()
  @ExposeApi({
    id: 'oa.approval.list',
    scope: 'oa:read',
    identities: ['user_delegated'],
  })
  list(@WorkbenchActor() actor: Actor, @Query() query: unknown) {
    const user = this.resolveActorUser(actor);
    const parsed = listActionSchema.parse(query);
    return {
      ...this.approvals.listInstances(user.id, parsed),
      todoTasks: this.approvals.listMyTodoTasks(user.id),
    };
  }

  @Get(':id')
  @ExposeApi({
    id: 'oa.approval.get',
    scope: 'oa:read',
    identities: ['user_delegated'],
  })
  get(@WorkbenchActor() actor: Actor, @Param('id') id: string) {
    const user = this.resolveActorUser(actor);
    return this.approvals.getInstance(user.id, id);
  }

  @Post()
  @ExposeApi({
    id: 'oa.approval.create',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  create(
    @WorkbenchActor() actor: Actor,
    @Body() body: unknown,
    @Headers('idempotency-key') headerKey?: string,
  ) {
    const user = this.resolveActorUser(actor);
    const parsed = createActionSchema.parse(body);
    return this.approvals.createInstance(user.id, {
      ...parsed,
      idempotencyKey: parsed.idempotencyKey ?? headerKey,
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

  @Post(':id/transfer')
  @ExposeApi({
    id: 'oa.approval.transfer',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  transfer(
    @WorkbenchActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const user = this.resolveActorUser(actor);
    const parsed = transferActionSchema.parse(body);
    return this.approvals.transferTask(user.id, {
      instanceId: id,
      ...parsed,
      channel: 'gateway',
    });
  }

  @Post(':id/withdraw')
  @ExposeApi({
    id: 'oa.approval.withdraw',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  withdraw(@WorkbenchActor() actor: Actor, @Param('id') id: string) {
    const user = this.resolveActorUser(actor);
    return this.approvals.withdrawInstance(user.id, id, 'gateway');
  }

  @Post(':id/comments')
  @ExposeApi({
    id: 'oa.approval.comment',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  comment(
    @WorkbenchActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const user = this.resolveActorUser(actor);
    const parsed = commentActionSchema.parse(body);
    return this.approvals.addComment(user.id, id, parsed.content, 'gateway');
  }
}
