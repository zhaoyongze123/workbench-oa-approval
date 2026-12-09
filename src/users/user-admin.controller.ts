import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  NotImplementedException,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AbilityFactory } from '../authz/ability.factory.js';
import {
  BrowserIdentityGuard,
  type MemberRequest,
} from '../workbench/browser-identity.guard.js';
import { UserAdminService } from './user-admin.service.js';

const updateRoleSchema = z.object({
  role: z.enum(['admin', 'member']),
});

const updateStatusSchema = z.object({
  isActive: z.boolean(),
  pendingTaskPolicy: z.enum(['reassign', 'cancel']).optional(),
  reassignToUserId: z.string().min(1).optional(),
});

const bulkUsersSchema = z.object({
  userIds: z.array(z.string().min(1)).min(1).max(100),
  action: z.enum(['enable', 'disable', 'grant_admin', 'revoke_admin']),
  pendingTaskPolicy: z.enum(['reassign', 'cancel']).optional(),
  reassignToUserId: z.string().min(1).optional(),
});

const createGroupSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(240).optional(),
  memberIds: z.array(z.string().min(1)).optional(),
});

const updateGroupSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  description: z.string().max(240).optional(),
  memberIds: z.array(z.string().min(1)).optional(),
});

const createDepartmentSchema = z.object({
  name: z.string().min(1).max(80),
  parentId: z.string().nullable().optional(),
  headUserId: z.string().nullable().optional(),
});

const updateDepartmentSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  parentId: z.string().nullable().optional(),
  headUserId: z.string().nullable().optional(),
});

const updateUserOrgSchema = z.object({
  managerId: z.string().nullable().optional(),
  departmentId: z.string().nullable().optional(),
});

@Controller('api')
@UseGuards(BrowserIdentityGuard)
export class UserAdminController {
  constructor(
    private readonly userAdmin: UserAdminService,
    private readonly abilities: AbilityFactory,
  ) {}

  private assertAdminUsers(req: MemberRequest) {
    this.abilities.assertCan(
      {
        userId: req.member.localUserId,
        role: req.member.role,
        isActive: true,
      },
      'manage',
      'User',
      '仅管理员可管理用户与权限',
    );
  }

  @Get('admin/users')
  listAdminUsers(
    @Req() req: MemberRequest,
    @Query('search') search?: string,
    @Query('role') role?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    this.assertAdminUsers(req);
    return this.userAdmin.listUsers({
      search,
      role: role === 'admin' || role === 'member' ? role : undefined,
      status: status === 'active' || status === 'disabled' ? status : undefined,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('admin/users/:id')
  getUserDetail(@Req() req: MemberRequest, @Param('id') id: string) {
    this.assertAdminUsers(req);
    return this.userAdmin.getUserDetail(id);
  }

  @Patch('admin/users/:id/role')
  updateUserRole(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    this.assertAdminUsers(req);
    const parsed = updateRoleSchema.parse(body);
    return this.userAdmin.updateUserRole(
      req.member.localUserId,
      id,
      parsed.role,
    );
  }

  @Patch('admin/users/:id/status')
  updateUserStatus(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    this.assertAdminUsers(req);
    const parsed = updateStatusSchema.parse(body);
    return this.userAdmin.updateUserStatus(
      req.member.localUserId,
      id,
      parsed.isActive,
      {
        pendingTaskPolicy: parsed.pendingTaskPolicy,
        reassignToUserId: parsed.reassignToUserId,
      },
    );
  }

  @Post('admin/users/bulk')
  bulkUsers(@Req() req: MemberRequest, @Body() body: unknown) {
    this.assertAdminUsers(req);
    const parsed = bulkUsersSchema.parse(body);
    return this.userAdmin.bulkUpdateUsers(req.member.localUserId, parsed);
  }

  @Post('admin/users/sync')
  syncUsers(@Req() req: MemberRequest) {
    this.assertAdminUsers(req);
    throw new NotImplementedException('Workbench 尚未提供用户目录主动拉取接口');
  }

  @Get('user-groups')
  listPublicGroups() {
    return { groups: this.userAdmin.listUserGroups() };
  }

  @Get('admin/user-groups')
  listAdminGroups(@Req() req: MemberRequest) {
    this.assertAdminUsers(req);
    return { groups: this.userAdmin.listUserGroups() };
  }

  @Post('admin/user-groups')
  createGroup(@Req() req: MemberRequest, @Body() body: unknown) {
    this.assertAdminUsers(req);
    const parsed = createGroupSchema.parse(body);
    return this.userAdmin.createUserGroup(req.member.localUserId, parsed);
  }

  @Patch('admin/user-groups/:id')
  updateGroup(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    this.assertAdminUsers(req);
    const parsed = updateGroupSchema.parse(body);
    return this.userAdmin.updateUserGroup(req.member.localUserId, id, parsed);
  }

  @Delete('admin/user-groups/:id')
  deleteGroup(@Req() req: MemberRequest, @Param('id') id: string) {
    this.assertAdminUsers(req);
    return this.userAdmin.deleteUserGroup(req.member.localUserId, id);
  }

  @Patch('admin/users/:id/org')
  updateUserOrg(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    this.assertAdminUsers(req);
    const parsed = updateUserOrgSchema.parse(body);
    return this.userAdmin.updateUserOrg(req.member.localUserId, id, parsed);
  }

  @Get('departments')
  listPublicDepartments() {
    return { departments: this.userAdmin.listDepartments() };
  }

  @Get('admin/departments')
  listAdminDepartments(@Req() req: MemberRequest) {
    this.assertAdminUsers(req);
    return { departments: this.userAdmin.listDepartments() };
  }

  @Post('admin/departments')
  createDepartment(@Req() req: MemberRequest, @Body() body: unknown) {
    this.assertAdminUsers(req);
    const parsed = createDepartmentSchema.parse(body);
    return this.userAdmin.createDepartment(req.member.localUserId, parsed);
  }

  @Patch('admin/departments/:id')
  updateDepartment(
    @Req() req: MemberRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    this.assertAdminUsers(req);
    const parsed = updateDepartmentSchema.parse(body);
    return this.userAdmin.updateDepartment(req.member.localUserId, id, parsed);
  }

  @Delete('admin/departments/:id')
  deleteDepartment(@Req() req: MemberRequest, @Param('id') id: string) {
    this.assertAdminUsers(req);
    return this.userAdmin.deleteDepartment(req.member.localUserId, id);
  }
}
