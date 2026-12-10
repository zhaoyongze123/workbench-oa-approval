import { assertActionReadBudget } from '../common/action-response-budget.js';
import { BadRequestException, Body, Controller, ForbiddenException, Header, HttpCode, Post } from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor } from '@basilos-ai/workbench-sdk/nestjs';
import { AbilityFactory } from '../authz/ability.factory.js';
import { UserAdminService } from '../users/user-admin.service.js';
import { adminUserSearchSchema, adminUserGetSchema, adminRoleSchema, adminStatusSchema } from './account-admin-action-definitions.js';
import { organizationAdminSchema } from './organization-action-definitions.js';
import { UserService } from './user.service.js';

type UserSummary = ReturnType<UserAdminService['getUserDetail']>['user'];
function project(user: UserSummary) {
  const { id, displayName, role, departmentId, managerId, isActive, platformActive, updatedAt } = user;
  return { id, displayName, role, departmentId, managerId, isActive, platformActive, updatedAt };
}

@Controller('api/actions/account-admin')
export class AccountAdminActionsController {
  constructor(private readonly admin: UserAdminService, private readonly users: UserService, private readonly abilities: AbilityFactory) {}
  private authorize(actor: Actor) {
    const wb = actor.userId();
    if (!wb) throw new ForbiddenException('需要当前成员委托身份');
    const user = this.users.assertActive(this.users.ensureByWorkbenchId(wb, actor.getUserDisplayName() ?? undefined));
    this.abilities.assertCan({ userId: user.id, role: user.role, isActive: true }, 'manage', 'User');
    return user.id;
  }

  @Post('search')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.admin.user.search', scope: 'oa:org:admin:read', identities: ['user_delegated'] })
  search(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    this.authorize(actor);
    const page = this.admin.listUsers(adminUserSearchSchema.parse(body));
    return assertActionReadBudget({ items: page.items.map(u => ({ ...project(u), pendingTaskCount: u.pendingTaskCount })),
      total: page.total, limit: page.limit, offset: page.offset,
      nextOffset: page.offset + page.items.length < page.total ? page.offset + page.items.length : null }, '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Post('get')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.admin.user.get', scope: 'oa:org:admin:read', identities: ['user_delegated'] })
  get(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    this.authorize(actor);
    const detail = this.admin.getUserDetail(adminUserGetSchema.parse(body).userId);
    return assertActionReadBudget({ user: project(detail.user), stats: detail.stats }, '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  private execute(actorId: string, input: ReturnType<typeof adminRoleSchema.parse> | ReturnType<typeof adminStatusSchema.parse>) {
    const change = 'role' in input ? { kind: 'role' as const, role: input.role } :
      { kind: 'status' as const, isActive: input.isActive, reassignToUserId: input.reassignToUserId };
    if (input.mode === 'plan') {
      if (input.expectedDigest || input.confirmedChangeDigest) throw new BadRequestException('计划阶段不接受确认摘要');
      return assertActionReadBudget({ mode: 'plan' as const, ...this.admin.planAccountChange(actorId, input.userId, change) }, '账号计划超出预算');
    }
    if (!input.expectedDigest || !input.confirmedChangeDigest) throw new BadRequestException('必须提供已确认的计划摘要');
    return { mode: 'confirm' as const, user: project(this.admin.confirmAccountChange(actorId, input.userId, change, input.expectedDigest, input.confirmedChangeDigest)) };
  }

  @Post('organization/change')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.admin.organization.change', scope: 'oa:org:admin:write', identities: ['user_delegated'] })
  organization(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const actorId = this.authorize(actor);
    const input = organizationAdminSchema.parse(body);
    if (input.mode === 'plan') {
      if (input.expectedDigest || input.confirmedChangeDigest) throw new BadRequestException('计划阶段不接受确认摘要');
      return assertActionReadBudget({ mode: 'plan' as const, ...this.admin.planOrganizationChange(actorId, input.change) }, '组织计划超出预算');
    }
    if (!input.expectedDigest || !input.confirmedChangeDigest) throw new BadRequestException('必须提供确认摘要');
    return { mode: 'confirm' as const, ...this.admin.confirmOrganizationChange(actorId, input.change, input.expectedDigest, input.confirmedChangeDigest) };
  }

  @Post('role')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.admin.user.role', scope: 'oa:org:admin:role', identities: ['user_delegated'] })
  role(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.execute(this.authorize(actor), adminRoleSchema.parse(body));
  }

  @Post('status')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.admin.user.status', scope: 'oa:org:admin:status', identities: ['user_delegated'] })
  status(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    return this.execute(this.authorize(actor), adminStatusSchema.parse(body));
  }
}
