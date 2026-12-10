import { assertActionReadBudget, boundedApprovalMutation } from '../common/action-response-budget.js';
import {
  Body,
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor } from '@basilos-ai/workbench-sdk/nestjs';
import {
  approvalPreviewActionSchema,
  approvalReadSchema,
  approvalRecoverSchema,
  remindActionSchema,
  notificationSearchSchema,
  notificationMarkReadSchema,
  searchApprovalActionSchema,
  searchTaskActionSchema,
  summaryActionSchema,
  listActionSchema,
  createActionSchema,
  decideActionSchema,
  transferActionSchema,
  commentActionSchema,
  returnActionSchema,
  batchApproveActionSchema,
} from './action-schemas.js';
import { AttachmentService } from '../attachment/attachment.service.js';
import { attachmentSearchSchema } from './attachment-action-definitions.js';
import { ApprovalService } from '../approval/approval.service.js';
import { TemplateService } from '../approval/template.service.js';
import { UserService } from './user.service.js';

@Controller('api/actions/approvals')
export class ApprovalActionsController {
  constructor(
    private readonly approvals: ApprovalService,
    private readonly templates: TemplateService,
    private readonly users: UserService,
    private readonly attachments: AttachmentService,
  ) {}

  private resolveActorUser(actor: Actor) {
    const wbId = actor.userId();
    if (!wbId) {
      throw new ForbiddenException('需要当前成员的用户委托身份');
    }
    return this.users.assertActive(this.users.ensureByWorkbenchId(
      wbId,
      actor.getUserDisplayName() ?? undefined,
    ));
  }

  @Get('templates')
  @ExposeApi({
    id: 'oa.template.list',
    scope: 'oa:read',
    identities: ['user_delegated'],
  })
  listTemplates(@WorkbenchActor() actor: Actor) {
    const user = this.resolveActorUser(actor);
    return assertActionReadBudget({ templates: this.templates.listPublishedTemplates(user.id, user.role) }, '旧模板列表超出预算，请使用 oa.template.search 和 oa.template.get');
  }

  @Get('summary')
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.workbench.summary',
    scope: 'oa:read',
    identities: ['user_delegated'],
  })
  summary(@WorkbenchActor() actor: Actor, @Query() query: unknown) {
    summaryActionSchema.parse(query);
    const user = this.resolveActorUser(actor);
    return this.approvals.getWorkbenchSummary(user.id);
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
    return assertActionReadBudget({
      ...this.approvals.listInstances(user.id, parsed),
      todoTasks: this.approvals.listMyTodoTasks(user.id, parsed.limit ?? 20, parsed.offset ?? 0),
    }, '旧审批列表超出预算，请使用 oa.approval.search');
  }

  @Post('search')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.approval.search', scope: 'oa:read', identities: ['user_delegated'] })
  search(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    const input = searchApprovalActionSchema.parse(body);
    return assertActionReadBudget(this.approvals.searchInstances(user.id, {
      ...input,
      createdFrom: input.createdFrom ? new Date(input.createdFrom).toISOString() : undefined,
      createdTo: input.createdTo ? new Date(input.createdTo).toISOString() : undefined,
      dueBefore: input.dueBefore ? new Date(input.dueBefore).toISOString() : undefined,
    }), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Post('read')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.approval.read', scope: 'oa:read', identities: ['user_delegated'] })
  read(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.approvals.readInstanceSection(this.resolveActorUser(actor).id, approvalReadSchema.parse(body));
  }

  @Post('recover')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.approval.recover', scope: 'oa:read', identities: ['user_delegated'] })
  recover(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.approvals.recoverOperation(this.resolveActorUser(actor).id, approvalRecoverSchema.parse(body));
  }

  @Post('tasks/search')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.task.search', scope: 'oa:read', identities: ['user_delegated'] })
  searchTasks(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    return assertActionReadBudget(this.approvals.searchMyTodoTasks(user.id, searchTaskActionSchema.parse(body)), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Post('notifications/search')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.notification.search', scope: 'oa:read', identities: ['user_delegated'] })
  searchNotifications(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    const input = notificationSearchSchema.parse(body);
    const page = this.approvals.listNotificationsPaged(user.id, input);
    const items = page.notifications.map(({ id, instanceId, type, title, content, isRead, createdAt }) =>
      ({ id, instanceId, type, title, content, isRead: isRead === 1, createdAt }),
    );
    return assertActionReadBudget({
      items, total: page.total, unreadCount: page.unreadCount, limit: page.limit, offset: page.offset,
      nextOffset: page.offset + items.length < page.total ? page.offset + items.length : null,
    }, '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Post('notifications/mark-read')
  @HttpCode(200)
  @ExposeApi({ id: 'oa.notification.mark-read', scope: 'oa:write', identities: ['user_delegated'] })
  markNotificationsRead(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    const input = notificationMarkReadSchema.parse(body);
    return this.approvals.markNotificationsRead(user.id, input.all === true ? undefined : input.ids);
  }

  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.approval.preview', scope: 'oa:read', identities: ['user_delegated'] })
  async preview(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    const input = approvalPreviewActionSchema.parse(body);
    const result = await this.approvals.previewFlow(user.id, input);
    return assertActionReadBudget({
      ...result,
      hasUnresolvedApprovers: result.stages.some((stage) => stage.unresolved === true),
      assumption: 'all_approved' as const,
    }, '流程预览超出预算，请缩小流程设计范围');
  }

  @Post('attachments/search')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.attachment.search', scope: 'oa:read', identities: ['user_delegated'] })
  searchAttachments(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    return assertActionReadBudget(this.attachments.searchMetadata(user.id, attachmentSearchSchema.parse(body)), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Get(':id')
  @ExposeApi({
    id: 'oa.approval.get',
    scope: 'oa:read',
    identities: ['user_delegated'],
  })
  get(@WorkbenchActor() actor: Actor, @Param('id') id: string) {
    const user = this.resolveActorUser(actor);
    return assertActionReadBudget(this.approvals.getInstance(user.id, id), '完整审批详情超出预算，请使用 oa.approval.read 分区读取');
  }

  @Post()
  @ExposeApi({
    id: 'oa.approval.create',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  async create(
    @WorkbenchActor() actor: Actor,
    @Body() body: unknown,
    @Headers('idempotency-key') headerKey?: string,
  ) {
    const user = this.resolveActorUser(actor);
    const input = createActionSchema.parse(body);
    if (input.idempotencyKey && headerKey && input.idempotencyKey !== headerKey) {
      throw new BadRequestException('请求头与正文的幂等键不一致');
    }
    const parsed = createActionSchema.parse({
      ...input,
      idempotencyKey: input.idempotencyKey ?? headerKey,
    });
    return boundedApprovalMutation(await this.approvals.createInstance(user.id, {
      ...parsed,
      idempotencyKey: parsed.idempotencyKey ?? headerKey,
      channel: 'gateway',
    }));
  }

  @Post('batch-approve')
  @ExposeApi({
    id: 'oa.approval.batch-approve',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  batchApprove(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    const parsed = batchApproveActionSchema.parse(body);
    return this.approvals.batchApprove(
      user.id,
      parsed.items,
      parsed.comment,
      'gateway',
    );
  }

  @Post(':id/decide')
  @ExposeApi({
    id: 'oa.approval.decide',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  async decide(@WorkbenchActor() actor: Actor, @Param('id') id: string, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    const parsed = decideActionSchema.parse(body);
    return boundedApprovalMutation(await this.approvals.decideTask(user.id, {
      instanceId: id,
      ...parsed,
      channel: 'gateway',
    }));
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
    return boundedApprovalMutation(this.approvals.transferTask(user.id, {
      instanceId: id,
      ...parsed,
      channel: 'gateway',
    }));
  }

  @Post(':id/withdraw')
  @ExposeApi({
    id: 'oa.approval.withdraw',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  withdraw(@WorkbenchActor() actor: Actor, @Param('id') id: string) {
    const user = this.resolveActorUser(actor);
    return boundedApprovalMutation(this.approvals.withdrawInstance(user.id, id, 'gateway'));
  }

  @Post(':id/return')
  @ExposeApi({
    id: 'oa.approval.return',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  async returnTask(
    @WorkbenchActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const user = this.resolveActorUser(actor);
    const parsed = returnActionSchema.parse(body);
    return boundedApprovalMutation(await this.approvals.returnTask(user.id, {
      instanceId: id,
      ...parsed,
      channel: 'gateway',
    }));
  }

  @Post(':id/remind')
  @ExposeApi({
    id: 'oa.approval.remind',
    scope: 'oa:write',
    identities: ['user_delegated'],
  })
  remind(@WorkbenchActor() actor: Actor, @Param('id') id: string, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    const input = remindActionSchema.parse(body ?? {});
    return this.approvals.remindInstance(user.id, id, 'gateway', input.idempotencyKey);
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
    return boundedApprovalMutation(this.approvals.addComment(user.id, id, parsed.content, 'gateway', parsed.idempotencyKey));
  }
}
