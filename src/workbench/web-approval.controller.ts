import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { WorkbenchClient } from '@basilos-ai/workbench-sdk';
import { AbilityFactory } from '../authz/ability.factory.js';
import { ApprovalService } from '../approval/approval.service.js';
import { TemplateService } from '../approval/template.service.js';
import { FlowDefinitionSchema } from '../workflow/flow-compiler.js';
import { FlowDefinitionV2Schema } from '../workflow/flow-model.js';
import {
  BrowserIdentityGuard,
  type MemberRequest,
} from './browser-identity.guard.js';
import { UserService } from './user.service.js';

const saveTemplateSchema = z.object({
  templateId: z.string().min(1).optional(),
  expectedLockVersion: z.number().int().nonnegative().optional(),
  code: z.string().min(1).max(60),
  name: z.string().min(1).max(100),
  description: z.string().max(300).optional(),
  category: z.string().max(40).optional(),
  formSchema: z.record(z.unknown()),
  uiSchema: z.record(z.unknown()).optional(),
  flowDefinition: z.union([FlowDefinitionV2Schema, FlowDefinitionSchema]),
}).superRefine((input, ctx) => {
  if ((input.templateId === undefined) !== (input.expectedLockVersion === undefined)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: '更新草稿时必须同时提供模板 ID 与读取版本',
    });
  }
});

const restoreTemplateSchema = z.object({
  expectedLockVersion: z.number().int().nonnegative(),
  mode: z.enum(['full', 'form-only']).optional(),
});

const publishTemplateSchema = z.object({
  expectedLockVersion: z.number().int().nonnegative(),
});

const toggleTemplateStatusSchema = z.object({
  enabled: z.boolean(),
});

const listQuerySchema = z.object({
  scope: z.enum(['all', 'initiated', 'todo', 'done', 'cc']).optional(),
  templateId: z.string().min(1).optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']).optional(),
  search: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const previewFlowSchema = z.object({
  formData: z.record(z.unknown()),
  selectedApprovers: z.record(z.array(z.string().min(1))).optional(),
});

const batchApproveSchema = z.object({
  items: z
    .array(
      z.object({
        instanceId: z.string().min(1),
        taskId: z.string().min(1),
      }),
    )
    .min(1)
    .max(50),
  comment: z.string().max(1000).optional(),
});

const launchPolicySchema = z.object({
  mode: z.enum(['all', 'restricted']),
  allowedUserIds: z.array(z.string().min(1)).optional(),
  allowedGroupIds: z.array(z.string().min(1)).optional(),
});

const createInstanceSchema = z.object({
  templateId: z.string().min(1),
  formData: z.record(z.unknown()),
  selectedApprovers: z.record(z.array(z.string().min(1))).optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});

const decideTaskSchema = z.object({
  taskId: z.string().min(1),
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().max(1000).optional(),
  formDataPatch: z.record(z.unknown()).optional(),
});

const transferTaskSchema = z.object({
  taskId: z.string().min(1),
  targetUserId: z.string().min(1),
  comment: z.string().max(1000).optional(),
});

const returnTaskSchema = z.object({
  taskId: z.string().min(1),
  targetStageId: z.string().min(1).optional(),
  expectedLockVersion: z.number().int().min(0),
  expectedReopenedStageIds: z.array(z.string().min(1)).min(1).max(100),
  comment: z.string().trim().min(1).max(1000),
});

const commentSchema = z.object({
  content: z.string().trim().min(1).max(2000),
  idempotencyKey: z.string().min(1).max(128).optional(),
});

@Controller('api')
@UseGuards(BrowserIdentityGuard)
export class WebApprovalController {
  constructor(
    private readonly approvals: ApprovalService,
    private readonly templates: TemplateService,
    private readonly users: UserService,
    private readonly workbench: WorkbenchClient,
    private readonly abilities: AbilityFactory,
  ) {}

  @Get('me')
  @Header('Cache-Control', 'no-store, private')
  me(@Req() req: MemberRequest) {
    return { user: req.member };
  }

  @Get('me/session')
  @Header('Cache-Control', 'no-store, private')
  meSession(@Req() req: MemberRequest) {
    return {
      user: this.users.getSessionProfile(req.member.localUserId),
      devMode: req.member.devAuthEnabled,
      logoutUrl: this.workbench.logout(),
    };
  }

  @Get('me/abilities')
  @Header('Cache-Control', 'no-store, private')
  meAbilities(@Req() req: MemberRequest) {
    const actor = {
      userId: req.member.localUserId,
      role: req.member.role,
      isActive: true,
    };
    return {
      role: req.member.role,
      isActive: true,
      packedRules: this.abilities.packForActor(actor),
    };
  }

  @Get('users')
  listUsers() {
    return { users: this.users.listUsers() };
  }

  @Get('templates')
  listTemplates(@Req() req: MemberRequest) {
    return {
      templates: this.templates.listPublishedTemplates(
        req.member.localUserId,
        req.member.role,
      ),
    };
  }

  @Get('admin/templates')
  listAdminTemplates(@Req() req: MemberRequest) {
    return { templates: this.templates.listAllTemplatesForAdmin(req.member.role) };
  }

  @Get('admin/templates/:id/versions')
  listTemplateVersions(@Req() req: MemberRequest, @Param('id') id: string) {
    return {
      versions: this.templates.listTemplateVersions(req.member.role, id),
    };
  }

  @Post('admin/templates/:id/versions/:versionId/restore')
  restoreTemplateVersion(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Body() body: unknown,
  ) {
    const parsed = restoreTemplateSchema.parse(body);
    return this.templates.restoreVersionToDraft(
      req.member.role,
      id,
      versionId,
      parsed.expectedLockVersion,
      parsed.mode ?? 'full',
    );
  }

  @Post('templates')
  saveTemplate(@Req() req: MemberRequest, @Body() body: unknown) {
    const parsed = saveTemplateSchema.parse(body);
    return this.templates.saveDraft(req.member.role, parsed);
  }

  @Post('templates/:id/publish')
  publishTemplate(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = publishTemplateSchema.parse(body);
    return this.templates.publishTemplate(
      req.member.role,
      id,
      parsed.expectedLockVersion,
      { actorId: req.member.localUserId, channel: 'web' },
    );
  }

  @Post('templates/:id/preview-flow')
  previewTemplateFlow(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = previewFlowSchema.parse(body);
    return this.approvals.previewFlow(req.member.localUserId, {
      templateId: id,
      ...parsed,
    });
  }

  @Post('admin/templates/:id/duplicate')
  duplicateTemplate(@Req() req: MemberRequest, @Param('id') id: string) {
    return this.templates.duplicateTemplate(req.member.role, id);
  }

  @Patch('admin/templates/:id/status')
  setTemplateStatus(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = toggleTemplateStatusSchema.parse(body);
    return this.templates.setTemplateEnabled(req.member.role, id, parsed.enabled, { actorId: req.member.localUserId, channel: 'web' });
  }

  @Patch('admin/templates/:id/launch-policy')
  setTemplateLaunchPolicy(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = launchPolicySchema.parse(body);
    return this.templates.setLaunchPolicy(req.member.role, id, parsed, { actorId: req.member.localUserId, channel: 'web' });
  }

  @Get('approvals/summary')
  getWorkbenchSummary(@Req() req: MemberRequest) {
    return this.approvals.getWorkbenchSummary(req.member.localUserId);
  }

  @Get('approvals')
  listInstances(@Req() req: MemberRequest, @Query() query: unknown) {
    const parsed = listQuerySchema.parse(query);
    return this.approvals.listInstances(req.member.localUserId, parsed);
  }

  @Post('approvals')
  createInstance(
    @Req() req: MemberRequest,
    @Body() body: unknown,
    @Headers('idempotency-key') headerKey?: string,
  ) {
    const parsed = createInstanceSchema.parse(body);
    return this.approvals.createInstance(req.member.localUserId, {
      ...parsed,
      idempotencyKey: parsed.idempotencyKey ?? headerKey,
      channel: 'web',
    });
  }

  @Post('approvals/batch-approve')
  batchApprove(@Req() req: MemberRequest, @Body() body: unknown) {
    const parsed = batchApproveSchema.parse(body);
    return this.approvals.batchApprove(
      req.member.localUserId,
      parsed.items,
      parsed.comment,
      'web',
    );
  }

  @Get('approvals/:id')
  getInstance(@Req() req: MemberRequest, @Param('id') id: string) {
    return this.approvals.getInstanceWithUpcoming(req.member.localUserId, id);
  }

  @Post('approvals/:id/decide')
  decideTask(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = decideTaskSchema.parse(body);
    return this.approvals.decideTask(req.member.localUserId, {
      instanceId: id,
      ...parsed,
      channel: 'web',
    });
  }

  @Post('approvals/:id/transfer')
  transferTask(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = transferTaskSchema.parse(body);
    return this.approvals.transferTask(req.member.localUserId, {
      instanceId: id,
      ...parsed,
      channel: 'web',
    });
  }

  @Post('approvals/:id/return')
  returnTask(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = returnTaskSchema.parse(body);
    return this.approvals.returnTask(req.member.localUserId, {
      instanceId: id,
      ...parsed,
      channel: 'web',
    });
  }

  @Post('approvals/:id/withdraw')
  withdrawInstance(@Req() req: MemberRequest, @Param('id') id: string) {
    return this.approvals.withdrawInstance(req.member.localUserId, id, 'web');
  }

  @Post('approvals/:id/remind')
  remindInstance(@Req() req: MemberRequest, @Param('id') id: string, @Body() body: unknown) {
    const input = z.object({ idempotencyKey: z.string().min(1).max(128).optional() }).strict().parse(body ?? {});
    return this.approvals.remindInstance(req.member.localUserId, id, 'web', input.idempotencyKey);
  }

  @Post('approvals/:id/comments')
  addComment(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = commentSchema.parse(body);
    return this.approvals.addComment(
      req.member.localUserId,
      id,
      parsed.content,
      'web',
      parsed.idempotencyKey,
    );
  }

  @Get('notifications')
  listNotifications(
    @Req() req: MemberRequest,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('category') category?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const validCategories = ['all', 'task', 'result', 'cc', 'reminder'] as const;
    const cat = validCategories.includes(
      category as (typeof validCategories)[number],
    )
      ? (category as (typeof validCategories)[number])
      : 'all';
    return this.approvals.listNotificationsPaged(req.member.localUserId, {
      unreadOnly: unreadOnly === 'true',
      category: cat,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Patch('notifications/:id/read')
  markNotificationRead(@Req() req: MemberRequest, @Param('id') id: string) {
    return this.approvals.markNotificationRead(req.member.localUserId, id);
  }

  @Post('notifications/read-all')
  markAllNotificationsRead(@Req() req: MemberRequest) {
    return this.approvals.markAllNotificationsRead(req.member.localUserId);
  }
}
