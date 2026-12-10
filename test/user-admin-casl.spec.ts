import {
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { ApproverResolver } from '../src/approval/approver-resolver.js';
import { TemplateService } from '../src/approval/template.service.js';
import { AbilityFactory } from '../src/authz/ability.factory.js';
import { createDatabase } from '../src/db/database.js';
import { seedDefaultTemplates } from '../src/seed/seed-templates.js';
import { UserAdminService } from '../src/users/user-admin.service.js';
import { UserService } from '../src/workbench/user.service.js';

describe('B1: User Management, User Groups, Bootstrap Protection & CASL', () => {
  it('enforces CASL abilities, prevents bootstrap admin re-grant, protects last admin, handles pending tasks on disable, and resolves user_group', async () => {
    const prevBootstrap = process.env.OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS;
    process.env.OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS = 'wb_boot_admin';

    try {
      const dbCtx = createDatabase(':memory:');
      const moduleRef = await Test.createTestingModule({
        imports: [
          AppModule.register({
            workbench: {
              url: 'http://127.0.0.1:9999',
              audience: 'oa',
              allowInsecureLocalhost: true,
            },
            applicationId: '101',
            dbContext: dbCtx,
          }),
        ],
      }).compile();

      const users = moduleRef.get(UserService);
      const userAdmin = moduleRef.get(UserAdminService);
      const abilities = moduleRef.get(AbilityFactory);
      const templates = moduleRef.get(TemplateService);
      const approvals = moduleRef.get(ApprovalService);
      const resolver = moduleRef.get(ApproverResolver);

      // 1. Bootstrap admin + second admin + requester
      const bootAdmin = users.ensureByWorkbenchId('wb_boot_admin', '初始管理员');
      expect(bootAdmin.role).toBe('admin');

      const superAdmin = users.upsertLocalUser({
        id: 'u_super',
        workbenchUserId: 'wb_super',
        displayName: '超管',
        role: 'admin',
      });
      const reqUser = users.upsertLocalUser({
        id: 'u_req',
        workbenchUserId: 'wb_req',
        displayName: '员工李四',
        role: 'member',
      });
      const backupApprover = users.upsertLocalUser({
        id: 'u_backup',
        workbenchUserId: 'wb_backup',
        displayName: '替补审批人',
        role: 'member',
      });

      // CASL checks
      expect(
        abilities
          .createForActor({ userId: superAdmin.id, role: 'admin', isActive: true })
          .can('manage', 'User'),
      ).toBe(true);
      expect(
        abilities
          .createForActor({ userId: reqUser.id, role: 'member', isActive: true })
          .can('manage', 'User'),
      ).toBe(false);
      expect(
        abilities
          .createForActor({ userId: reqUser.id, role: 'admin', isActive: false })
          .can('read', 'Instance'),
      ).toBe(false);
      expect(
        abilities.packForActor({
          userId: reqUser.id,
          role: 'member',
          isActive: true,
        }).length,
      ).toBeGreaterThan(0);

      // 2. Revoke bootstrap admin -> Workbench sync / login MUST NOT re-grant admin
      userAdmin.updateUserRole(superAdmin.id, bootAdmin.id, 'member');
      await users.applyWorkbenchUpdate('wb_boot_admin', {
        active: true,
        version: '5',
        profile: { displayName: '初始管理员改名', email: 'boot@test.local' },
      });
      const afterSync = users.ensureByWorkbenchId('wb_boot_admin');
      expect(afterSync.role).toBe('member');
      expect(afterSync.roleSource).toBe('manual');

      const syncTarget = users.upsertLocalUser({
        id: 'u_sync_target',
        workbenchUserId: 'wb_sync_target',
        displayName: '原始姓名',
      });
      await users.applyWorkbenchUpdate('wb_new_sync_user', {
        active: false,
        version: '1',
      });
      const newSyncedUser = users.getByWorkbenchId('wb_new_sync_user')!;
      expect(newSyncedUser.roleSource).toBe('member');
      expect(newSyncedUser.lastSyncedAt).toBeTruthy();
      expect(newSyncedUser.isActive).toBe(1);
      expect(newSyncedUser.platformActive).toBe(0);
      expect(users.listUsers().some((user) => user.id === newSyncedUser.id)).toBe(
        false,
      );
      const largeVersion = '90071992547409931234567890';
      await users.applyWorkbenchUpdate('wb_sync_target', {
        active: false,
        version: largeVersion,
        profile: { displayName: '同步姓名', email: 'sync@example.com' },
      });
      userAdmin.updateUserStatus(superAdmin.id, syncTarget.id, false);
      await users.applyWorkbenchUpdate('wb_sync_target', {
        active: true,
        version: '90071992547409931234567891',
      });
      const syncedUser = users.getByWorkbenchId('wb_sync_target')!;
      expect(syncedUser.workbenchSyncVersion).toBe('90071992547409931234567891');
      expect(syncedUser.platformActive).toBe(1);
      expect(syncedUser.isActive).toBe(0);
      expect(syncedUser.displayName).toBe('同步姓名');
      await users.applyWorkbenchUpdate('wb_sync_target', {
        active: true,
        version: '90071992547409931234567890',
      });
      expect(users.getByWorkbenchId('wb_sync_target')?.workbenchSyncVersion).toBe(
        '90071992547409931234567891',
      );
      await users.applyWorkbenchUpdate('wb_sync_target', {
        active: true,
        version: '90071992547409931234567892',
        profile: { displayName: '   ', email: null },
      });
      expect(users.getByWorkbenchId('wb_sync_target')?.displayName).toBe(
        'wb_sync_target',
      );
      expect(users.getByWorkbenchId('wb_sync_target')?.email).toBe('');

      // 3. Self-demote & last-admin protection
      expect(() =>
        userAdmin.updateUserRole(superAdmin.id, superAdmin.id, 'member'),
      ).toThrow(BadRequestException);

      // Create a third admin so superAdmin can be demoted by bootAdmin? No, bootAdmin is member now;
      // verify superAdmin cannot disable self or demote last admin via bulk
      expect(() =>
        userAdmin.updateUserStatus(superAdmin.id, superAdmin.id, false),
      ).toThrow(BadRequestException);

      // Grant bootAdmin back temporarily, then verify last-admin protection on bulk/disable
      userAdmin.updateUserRole(superAdmin.id, bootAdmin.id, 'admin');
      userAdmin.updateUserRole(bootAdmin.id, superAdmin.id, 'member');
      expect(() =>
        userAdmin.updateUserRole(superAdmin.id, bootAdmin.id, 'member'),
      ).toThrow(ConflictException);
      expect(() =>
        userAdmin.updateUserStatus(superAdmin.id, bootAdmin.id, false),
      ).toThrow(ConflictException);

      // 4. Disable user with pending tasks -> requires policy & transfers atomically
      const seeded = await seedDefaultTemplates(
        templates,
        bootAdmin.role,
        superAdmin.id,
        backupApprover.id,
      );
      const created = await approvals.createInstance(reqUser.id, {
        channel: 'web',
        templateId: seeded.general.id,
        formData: { subject: '测试待办转交', details: '详情' },
      });
      expect(created.tasks.some((t) => t.assigneeId === superAdmin.id)).toBe(
        true,
      );

      await users.applyWorkbenchUpdate('wb_backup', {
        active: false,
        version: '1',
      });
      expect(() =>
        userAdmin.updateUserStatus(bootAdmin.id, superAdmin.id, false, {
          pendingTaskPolicy: 'reassign',
          reassignToUserId: backupApprover.id,
        }),
      ).toThrow(BadRequestException);
      await users.applyWorkbenchUpdate('wb_backup', {
        active: true,
        version: '2',
      });

      // Without policy -> throws BadRequestException
      expect(() =>
        userAdmin.updateUserStatus(bootAdmin.id, superAdmin.id, false),
      ).toThrow(BadRequestException);

      expect(() => userAdmin.updateUserStatus(bootAdmin.id, superAdmin.id, false, { pendingTaskPolicy: 'cancel' })).toThrow(BadRequestException);
      const original = approvals.getInstance(superAdmin.id, created.instance.id);
      const change = { kind: 'status' as const, isActive: false, reassignToUserId: backupApprover.id };
      const plan = userAdmin.planAccountChange(bootAdmin.id, superAdmin.id, change);
      expect(plan.pendingTaskCount).toBeGreaterThan(0);
      expect(() => userAdmin.confirmAccountChange(bootAdmin.id, superAdmin.id, change, plan.expectedDigest, '0'.repeat(64))).toThrow(ConflictException);
      expect(users.getById(superAdmin.id)?.isActive).toBe(1);

      // With reassign policy -> transfers pending task to backupApprover
      userAdmin.updateUserStatus(bootAdmin.id, superAdmin.id, false, {
        pendingTaskPolicy: 'reassign',
        reassignToUserId: backupApprover.id,
      });
      const detailAfterDisable = approvals.getInstance(
        backupApprover.id,
        created.instance.id,
      );
      expect(
        detailAfterDisable.tasks.some(
          (t) =>
            t.assigneeId === backupApprover.id &&
            t.status === 'pending' &&
            t.transferredFrom === superAdmin.id,
        ),
      ).toBe(true);

      expect(detailAfterDisable.instance.lockVersion).toBe(original.instance.lockVersion + 1);
      expect(approvals.listNotificationsPaged(backupApprover.id, { category: 'task' }).notifications
        .filter(n => n.instanceId === created.instance.id && n.type === 'task_transferred')).toHaveLength(1);
      expect(detailAfterDisable.auditLogs.some(log => log.action === 'task_transferred' && log.actorId === bootAdmin.id)).toBe(true);
      // Re-enable superAdmin
      userAdmin.updateUserStatus(bootAdmin.id, superAdmin.id, true);

      // 5. User Group CRUD + user_group approver resolution (active members only)
      const group = userAdmin.createUserGroup(bootAdmin.id, {
        name: '法务复核组',
        description: '合同复核人员',
        memberIds: [superAdmin.id, backupApprover.id],
      });
      const groupChange = { kind: 'group.update' as const, id: group.id, patch: { description: '新描述' } };
      const groupPlan = userAdmin.planOrganizationChange(bootAdmin.id, groupChange);
      userAdmin.updateUserGroup(bootAdmin.id, group.id, { description: '并发修改' });
      expect(() => userAdmin.confirmOrganizationChange(bootAdmin.id, groupChange, groupPlan.expectedDigest, groupPlan.changeDigest)).toThrow(ConflictException);
      await users.applyWorkbenchUpdate('wb_backup', {
        active: false,
        version: '3',
      });
      const resolved = resolver.resolveStageApprovers({
        rule: {
          nodeId: 'stage_grp',
          assigneeType: 'user_group',
          assigneeIds: [],
          assigneeGroupIds: [group.id],
          emptyApproverPolicy: 'admin',
          duplicatePolicy: 'keep',
        },
        requesterId: reqUser.id,
        formData: {},
        priorApprovedUserIds: new Set(),
      });
      expect(resolved.assigneeIds).toEqual([superAdmin.id]);

      // List users returns grouped pendingTaskCount & summary
      const listRes = userAdmin.listUsers({ search: '员工' });
      expect(listRes.items.length).toBe(1);
      expect(listRes.summary.total).toBe(6);
    } finally {
      if (prevBootstrap === undefined) {
        delete process.env.OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS;
      } else {
        process.env.OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS = prevBootstrap;
      }
    }
  });
});
