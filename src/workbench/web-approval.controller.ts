import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { ApprovalService } from '../approval/approval.service.js';
import { TemplateService } from '../approval/template.service.js';
import {
  BrowserIdentityGuard,
  type MemberRequest,
} from './browser-identity.guard.js';

const createInstanceSchema = z.object({
  templateId: z.string().min(1),
  formData: z.record(z.unknown()),
});

const decideTaskSchema = z.object({
  taskId: z.string().min(1),
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().optional(),
});

const transferTaskSchema = z.object({
  taskId: z.string().min(1),
  targetUserId: z.string().min(1),
  comment: z.string().optional(),
});

@Controller('api')
@UseGuards(BrowserIdentityGuard)
export class WebApprovalController {
  constructor(
    private readonly approvals: ApprovalService,
    private readonly templates: TemplateService,
  ) {}

  @Get('templates')
  listTemplates() {
    return { templates: this.templates.listTemplates() };
  }

  @Get('approvals')
  listMyInstances(@Req() req: MemberRequest) {
    return {
      instances: this.approvals.listMyInstances(req.member.localUserId),
      todoTasks: this.approvals.listMyTodoTasks(req.member.localUserId),
    };
  }

  @Post('approvals')
  createInstance(@Req() req: MemberRequest, @Body() body: unknown) {
    const parsed = createInstanceSchema.parse(body);
    return this.approvals.createInstance(req.member.localUserId, {
      ...parsed,
      channel: 'web',
    });
  }

  @Get('approvals/:id')
  getInstance(@Req() req: MemberRequest, @Param('id') id: string) {
    return this.approvals.getInstance(req.member.localUserId, id);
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

  @Get('notifications')
  listNotifications(@Req() req: MemberRequest) {
    return {
      notifications: this.approvals.listNotifications(req.member.localUserId),
    };
  }
}
