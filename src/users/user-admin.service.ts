import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalInstances,
  approvalTasks,
  auditLogs,
  departments,
  permissionAuditLogs,
  userGroupMembers,
  userGroups,
  users,
} from '../db/schema.js';
import { deliverNotification } from '../approval/notification-delivery.js';
import { SettingsService } from '../settings/settings.service.js';
import type { OrganizationChange } from './organization-change.schemas.js';
import { DB_CONTEXT } from '../approval/template.service.js';

export interface ListUsersQuery {
  search?: string;
  role?: 'admin' | 'member';
  status?: 'active' | 'disabled';
  limit?: number;
  offset?: number;
}

export interface DisableUserPolicy {
  pendingTaskPolicy?: 'reassign' | 'cancel';
  reassignToUserId?: string;
}

type AccountChange = { kind: 'role'; role: 'admin' | 'member' } | { kind: 'status'; isActive: boolean; reassignToUserId?: string };

@Injectable()
export class UserAdminService {
  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext, @Optional() private readonly settings?: SettingsService) {}

  listUsers(query: ListUsersQuery) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);

    const conditions = [];
    if (query.search?.trim()) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          like(users.displayName, pattern),
          like(users.email, pattern),
          like(users.id, pattern),
          like(users.workbenchUserId, pattern),
        ),
      );
    }
    if (query.role) {
      conditions.push(eq(users.role, query.role));
    }
    if (query.status === 'active') {
      conditions.push(and(eq(users.isActive, 1), eq(users.platformActive, 1)));
    } else if (query.status === 'disabled') {
      conditions.push(or(eq(users.isActive, 0), eq(users.platformActive, 0)));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const rows = this.dbCtx.db
      .select()
      .from(users)
      .where(whereClause)
      .orderBy(desc(users.updatedAt), asc(users.id))
      .limit(limit)
      .offset(offset)
      .all();

    const totalRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(whereClause)
      .get();

    const summaryRow = this.dbCtx.db
      .select({
        total: sql<number>`count(*)`,
        admins: sql<number>`sum(case when ${users.role} = 'admin' and ${users.isActive} = 1 then 1 else 0 end)`,
        members: sql<number>`sum(case when ${users.role} = 'member' and ${users.isActive} = 1 then 1 else 0 end)`,
        disabled: sql<number>`sum(case when ${users.isActive} = 0 then 1 else 0 end)`,
      })
      .from(users)
      .get();

    // Single grouped query for pending tasks (zero N+1)
    const pendingCounts = new Map<string, number>();
    if (rows.length > 0) {
      const userIds = rows.map((r) => r.id);
      const countRows = this.dbCtx.db
        .select({
          assigneeId: approvalTasks.assigneeId,
          count: sql<number>`count(*)`,
        })
        .from(approvalTasks)
        .where(
          and(
            eq(approvalTasks.status, 'pending'),
            inArray(approvalTasks.assigneeId, userIds),
          ),
        )
        .groupBy(approvalTasks.assigneeId)
        .all();
      for (const c of countRows) {
        pendingCounts.set(c.assigneeId, Number(c.count));
      }
    }

    const managerIds = Array.from(
      new Set(
        rows
          .map((u) => u.managerId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const managerNameMap = new Map<string, string>();
    if (managerIds.length > 0) {
      const mRows = this.dbCtx.db
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(inArray(users.id, managerIds))
        .all();
      for (const m of mRows) managerNameMap.set(m.id, m.displayName);
    }

    return {
      items: rows.map((u) => ({
        id: u.id,
        workbenchUserId: u.workbenchUserId,
        displayName: u.displayName,
        email: u.email,
        department: u.department,
        departmentId: u.departmentId ?? null,
        managerId: u.managerId ?? null,
        managerName: u.managerId ? (managerNameMap.get(u.managerId) ?? null) : null,
        role: u.role,
        roleSource: u.roleSource,
        isActive: u.isActive === 1,
        platformActive: u.platformActive === 1,
        lastSyncedAt: u.lastSyncedAt,
        updatedAt: u.updatedAt,
        pendingTaskCount: pendingCounts.get(u.id) ?? 0,
      })),
      total: Number(totalRow?.count ?? 0),
      limit,
      offset,
      summary: {
        total: Number(summaryRow?.total ?? 0),
        admins: Number(summaryRow?.admins ?? 0),
        members: Number(summaryRow?.members ?? 0),
        disabled: Number(summaryRow?.disabled ?? 0),
      },
    };
  }

  getUserDetail(userId: string) {
    const user = this.dbCtx.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .get();
    if (!user) {
      throw new NotFoundException('用户不存在');
    }

    const initiatedRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(approvalInstances)
      .where(eq(approvalInstances.requesterId, userId))
      .get();

    const pendingRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(approvalTasks)
      .where(
        and(
          eq(approvalTasks.assigneeId, userId),
          eq(approvalTasks.status, 'pending'),
        ),
      )
      .get();

    const handledRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(approvalTasks)
      .where(
        and(
          eq(approvalTasks.assigneeId, userId),
          inArray(approvalTasks.status, ['approved', 'rejected']),
        ),
      )
      .get();

    const recentTasks = this.dbCtx.db
      .select({
        id: approvalTasks.id,
        instanceId: approvalTasks.instanceId,
        stageId: approvalTasks.stageId,
        taskType: approvalTasks.taskType,
        status: approvalTasks.status,
        createdAt: approvalTasks.createdAt,
        handledAt: approvalTasks.handledAt,
      })
      .from(approvalTasks)
      .where(eq(approvalTasks.assigneeId, userId))
      .orderBy(desc(approvalTasks.createdAt))
      .limit(10)
      .all();

    const auditLogs = this.dbCtx.db
      .select()
      .from(permissionAuditLogs)
      .where(
        or(
          eq(permissionAuditLogs.targetId, userId),
          eq(permissionAuditLogs.actorId, userId),
        ),
      )
      .orderBy(desc(permissionAuditLogs.createdAt))
      .limit(20)
      .all();

    const manager = user.managerId
      ? this.dbCtx.db
          .select({ id: users.id, displayName: users.displayName })
          .from(users)
          .where(eq(users.id, user.managerId))
          .get()
      : null;

    return {
      user: {
        id: user.id,
        workbenchUserId: user.workbenchUserId,
        displayName: user.displayName,
        email: user.email,
        department: user.department,
        departmentId: user.departmentId ?? null,
        managerId: user.managerId ?? null,
        managerName: manager?.displayName ?? null,
        role: user.role,
        roleSource: user.roleSource,
        isActive: user.isActive === 1,
        platformActive: user.platformActive === 1,
        lastSyncedAt: user.lastSyncedAt,
        updatedAt: user.updatedAt,
      },
      stats: {
        initiatedCount: Number(initiatedRow?.count ?? 0),
        pendingTaskCount: Number(pendingRow?.count ?? 0),
        handledCount: Number(handledRow?.count ?? 0),
      },
      recentTasks,
      auditLogs,
    };
  }

  private accountOrganizationImpact(userId: string) {
    const directReports = this.dbCtx.db.select({ id: users.id, updatedAt: users.updatedAt }).from(users)
      .where(and(eq(users.managerId, userId), eq(users.isActive, 1), eq(users.platformActive, 1))).orderBy(asc(users.id)).all();
    const headedDepartments = this.dbCtx.db.select({ id: departments.id, updatedAt: departments.updatedAt }).from(departments)
      .where(eq(departments.headUserId, userId)).orderBy(asc(departments.id)).all();
    const groups = this.dbCtx.db.select({ id: userGroupMembers.groupId }).from(userGroupMembers)
      .where(eq(userGroupMembers.userId, userId)).orderBy(asc(userGroupMembers.groupId)).all().map(group => ({
        id: group.id, references: this.groupReferenceCount(group.id),
        remainingActive: this.dbCtx.sqlite.prepare(`SELECT count(*) AS count FROM user_group_members m JOIN users u ON u.id=m.user_id WHERE m.group_id=? AND m.user_id<>? AND u.is_active=1 AND u.platform_active=1`).get(group.id, userId) as { count: number },
      }));
    const fixedTemplateReferences = this.dbCtx.sqlite.prepare(`
      SELECT DISTINCT v.id FROM approval_template_versions v JOIN approval_templates t ON t.id=v.template_id
      WHERE ((t.status='published' AND v.version_no=t.latest_version_no) OR EXISTS
        (SELECT 1 FROM approval_instances i WHERE i.template_version_id=v.id AND i.status='pending'))
      AND (NOT json_valid(v.flow_rules_json) OR EXISTS (
        SELECT 1 FROM json_tree(CASE WHEN json_valid(v.flow_rules_json) THEN v.flow_rules_json ELSE '{}' END) j
        WHERE j.key IN ('assigneeIds','fallbackUserIds') AND j.type='array'
        AND EXISTS (SELECT 1 FROM json_each(j.value) f WHERE f.value=?)
      )) ORDER BY v.id
    `).all(userId);
    return { directReports, headedDepartments, groups, fixedTemplateReferences };
  }

  private assertDisableOrganizationSafe(impact: ReturnType<UserAdminService['accountOrganizationImpact']>) {
    if (impact.directReports.length || impact.headedDepartments.length) throw new ConflictException('请先调整活跃成员的直属主管和部门负责人');
    if (impact.groups.some(group => group.references > 0 && group.remainingActive.count === 0)) throw new ConflictException('停用会使被引用的用户组没有活跃成员，请先补充承接成员');
  }

  // The plan includes actual task IDs and instance versions in the digest, not the public response.
  planAccountChange(actorId: string, targetUserId: string, change: AccountChange) {
    const target = this.dbCtx.db.select().from(users).where(eq(users.id, targetUserId)).get();
    if (!target) throw new NotFoundException('用户不存在');
    if (actorId === targetUserId && (change.kind === 'role' ? change.role !== 'admin' : !change.isActive)) {
      throw new BadRequestException('不允许降低当前登录管理员自身权限');
    }
    const activeAdmins = this.countActiveAdmins();
    const reducingAdmin = target.role === 'admin' && target.isActive === 1 && target.platformActive === 1 &&
      (change.kind === 'role' ? change.role !== 'admin' : !change.isActive);
    if (reducingAdmin && activeAdmins <= 1) throw new ConflictException('系统至少需要保留一名活跃管理员');

    const pending = this.dbCtx.db.select({
      id: approvalTasks.id, instanceId: approvalTasks.instanceId, stageId: approvalTasks.stageId,
      activationId: approvalTasks.activationId, lockVersion: approvalInstances.lockVersion,
      instanceStatus: approvalInstances.status,
    }).from(approvalTasks).innerJoin(approvalInstances, eq(approvalInstances.id, approvalTasks.instanceId))
      .where(and(eq(approvalTasks.assigneeId, targetUserId), eq(approvalTasks.status, 'pending')))
      .orderBy(asc(approvalTasks.id)).limit(101).all();
    if (pending.length > 100) throw new BadRequestException('待办超过100条，请先在工作台分批处置');
    const disabling = change.kind === 'status' && !change.isActive;
    const impact = this.accountOrganizationImpact(targetUserId);
    if (disabling && target.isActive === 1) this.assertDisableOrganizationSafe(impact);
    const organizationImpact = { directReportCount: impact.directReports.length, departmentHeadCount: impact.headedDepartments.length, groupMembershipCount: impact.groups.length, fixedTemplateVersionCount: impact.fixedTemplateReferences.length };
    let successor: { id: string; updatedAt: string } | null = null;
    if (disabling && pending.length > 0) {
      if (!change.reassignToUserId || change.reassignToUserId === targetUserId) {
        throw new BadRequestException('仍有待办，必须指定有效承接人；不支持直接取消运行中任务');
      }
      const row = this.dbCtx.db.select().from(users).where(eq(users.id, change.reassignToUserId)).get();
      if (!row || row.isActive !== 1 || row.platformActive !== 1) throw new BadRequestException('承接人不存在或已停用');
      successor = { id: row.id, updatedAt: row.updatedAt };
    }
    if (change.kind === 'status' && change.reassignToUserId && (!disabling || pending.length === 0)) {
      throw new BadRequestException('没有需要转交的待办');
    }
    const before = { role: target.role, isActive: target.isActive === 1, platformActive: target.platformActive === 1 };
    const after = { ...before, ...(change.kind === 'role' ? { role: change.role } : { isActive: change.isActive }) };
    const expectedDigest = createHash('sha256').update(JSON.stringify([target.id, target.updatedAt, before, activeAdmins, pending, successor, impact])).digest('hex');
    const normalized = change.kind === 'role' ? { kind: change.kind, role: change.role } : { kind: change.kind, isActive: change.isActive, reassignToUserId: change.reassignToUserId ?? null };
    const changeDigest = createHash('sha256').update(JSON.stringify([actorId, targetUserId, expectedDigest, normalized])).digest('hex');
    return { targetUserId, before, after, organizationImpact, pendingTaskCount: pending.length, affectedInstanceCount: new Set(pending.map(t => t.instanceId)).size, successorId: successor?.id ?? null, expectedDigest, changeDigest };
  }

  private assertCurrentAdmin(actorId: string) {
    const actor = this.dbCtx.db.select().from(users).where(eq(users.id, actorId)).get();
    if (!actor || actor.role !== 'admin' || actor.isActive !== 1 || actor.platformActive !== 1) throw new ForbiddenException('管理员权限已变化');
  }

  private assertUnusedConfirmation(digest: string) {
    if (this.dbCtx.db.select({ id: permissionAuditLogs.id }).from(permissionAuditLogs).where(eq(permissionAuditLogs.id, 'confirm:' + digest)).get()) {
      throw new ConflictException('确认已提交，请查询审计回执');
    }
  }

  private recordConfirmation(actorId: string, targetType: string, targetId: string, digest: string, action: string) {
    this.dbCtx.db.insert(permissionAuditLogs).values({
      id: 'confirm:' + digest, actorId, targetType, targetId, action,
      beforeJson: '{}', afterJson: JSON.stringify({ channel: 'gateway', committed: true }), createdAt: new Date().toISOString(),
    }).run();
  }

  confirmAccountChange(actorId: string, targetUserId: string, change: AccountChange, expectedDigest: string, confirmedChangeDigest: string) {
    return this.dbCtx.sqlite.transaction(() => {
      this.assertCurrentAdmin(actorId);
      this.assertUnusedConfirmation(confirmedChangeDigest);
      const plan = this.planAccountChange(actorId, targetUserId, change);
      if (plan.expectedDigest !== expectedDigest || plan.changeDigest !== confirmedChangeDigest) {
        throw new ConflictException('账号或待办状态已变化，请重新计划并确认');
      }
      const result = change.kind === 'role' ? this.updateUserRole(actorId, targetUserId, change.role) :
        this.updateUserStatus(actorId, targetUserId, change.isActive, change.reassignToUserId
          ? { pendingTaskPolicy: 'reassign', reassignToUserId: change.reassignToUserId } : undefined, 'gateway');
      this.recordConfirmation(actorId, 'user', targetUserId, confirmedChangeDigest, 'confirm_account_' + change.kind);
      return result;
    }).immediate();
  }

  private countActiveAdmins(): number {
    const row = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(
        and(
          eq(users.role, 'admin'),
          eq(users.isActive, 1),
          eq(users.platformActive, 1),
        ),
      )
      .get();
    return Number(row?.count ?? 0);
  }

  private writeAudit(
    actorId: string,
    targetType: string,
    targetId: string,
    action: string,
    beforeObj: Record<string, unknown>,
    afterObj: Record<string, unknown>,
  ) {
    this.dbCtx.db
      .insert(permissionAuditLogs)
      .values({
        id: randomUUID(),
        actorId,
        targetType,
        targetId,
        action,
        beforeJson: JSON.stringify(beforeObj),
        afterJson: JSON.stringify(afterObj),
        createdAt: new Date().toISOString(),
      })
      .run();
  }

  updateUserRole(
    actorId: string,
    targetUserId: string,
    nextRole: 'admin' | 'member',
  ) {
    if (actorId === targetUserId && nextRole !== 'admin') {
      throw new BadRequestException('不允许撤销当前登录管理员自身的管理员身份');
    }

    const tx = this.dbCtx.sqlite.transaction(() => {
      const target = this.dbCtx.db
        .select()
        .from(users)
        .where(eq(users.id, targetUserId))
        .get();
      if (!target) throw new NotFoundException('用户不存在');

      if (target.role === 'admin' && nextRole !== 'admin' && target.isActive === 1 && target.platformActive === 1) {
        if (this.countActiveAdmins() <= 1) {
          throw new ConflictException('系统至少需要保留一名活跃管理员');
        }
      }

      const now = new Date().toISOString();
      this.dbCtx.db
        .update(users)
        .set({
          role: nextRole,
          roleSource: 'manual',
          updatedAt: now,
        })
        .where(eq(users.id, targetUserId))
        .run();

      this.writeAudit(
        actorId,
        'user',
        targetUserId,
        nextRole === 'admin' ? 'grant_admin' : 'revoke_admin',
        { role: target.role, roleSource: target.roleSource },
        { role: nextRole, roleSource: 'manual' },
      );
    });

    tx.immediate();
    return this.getUserDetail(targetUserId).user;
  }

  updateUserStatus(
    actorId: string,
    targetUserId: string,
    isActive: boolean,
    policy?: DisableUserPolicy,
    channel: 'web' | 'gateway' = 'web',
  ) {
    if (actorId === targetUserId && !isActive) {
      throw new BadRequestException('不允许停用当前登录账号');
    }

    const tx = this.dbCtx.sqlite.transaction(() => {
      const target = this.dbCtx.db
        .select()
        .from(users)
        .where(eq(users.id, targetUserId))
        .get();
      if (!target) throw new NotFoundException('用户不存在');

      if (!isActive && target.role === 'admin' && target.isActive === 1 && target.platformActive === 1) {
        if (this.countActiveAdmins() <= 1) {
          throw new ConflictException('不能停用系统最后一名活跃管理员');
        }
      }

      const now = new Date().toISOString();
      let handledPendingCount = 0;

      const impact = this.accountOrganizationImpact(targetUserId);
      if (!isActive && target.isActive === 1) this.assertDisableOrganizationSafe(impact);
      if (!isActive) {
        const pendingTasks = this.dbCtx.db
          .select()
          .from(approvalTasks)
          .where(
            and(
              eq(approvalTasks.assigneeId, targetUserId),
              eq(approvalTasks.status, 'pending'),
            ),
          )
          .all();

        if (pendingTasks.length > 0) {
          if (!policy?.pendingTaskPolicy) {
            throw new BadRequestException(
              `该用户还有 ${pendingTasks.length} 条待办任务，请指定待办处置方式（转交他人或取消）`,
            );
          }

          if (policy.pendingTaskPolicy === 'reassign') {
            if (!policy.reassignToUserId || policy.reassignToUserId === targetUserId) {
              throw new BadRequestException('请选择有效的待办承接人');
            }
            const successor = this.dbCtx.db
              .select()
              .from(users)
              .where(eq(users.id, policy.reassignToUserId))
              .get();
            if (!successor || successor.isActive === 0 || successor.platformActive === 0) {
              throw new BadRequestException('待办承接人不存在或已停用');
            }
            // Every impacted instance gets a new CAS version before replacing tasks.
            // An in-flight decision based on the old version must fail instead of resurrecting work.
            for (const id of new Set(pendingTasks.map((task) => task.instanceId))) {
              const instance = this.dbCtx.db.select().from(approvalInstances).where(eq(approvalInstances.id, id)).get();
              if (!instance || instance.status !== 'pending') throw new ConflictException('待办与审批状态不一致');
              const result = this.dbCtx.db.update(approvalInstances)
                .set({ lockVersion: instance.lockVersion + 1, updatedAt: now })
                .where(and(eq(approvalInstances.id, id), eq(approvalInstances.lockVersion, instance.lockVersion))).run();
              if (result.changes !== 1) throw new ConflictException('审批状态已变化');
            }
            for (const task of pendingTasks) {
              const duplicate = this.dbCtx.db.select({ id: approvalTasks.id }).from(approvalTasks).where(and(
                eq(approvalTasks.instanceId, task.instanceId), eq(approvalTasks.stageId, task.stageId),
                eq(approvalTasks.assigneeId, successor.id), eq(approvalTasks.status, 'pending'),
              )).get();
              if (duplicate) throw new ConflictException('承接人已有同环节待办，请先单独处理');
              this.dbCtx.db
                .update(approvalTasks)
                .set({
                  status: 'transferred',
                  handledAt: now,
                  comment: '原处理人停用，系统自动转交',
                })
                .where(eq(approvalTasks.id, task.id))
                .run();

              const newTaskId = randomUUID();
              this.dbCtx.db
                .insert(approvalTasks)
                .values({
                  id: newTaskId,
                  instanceId: task.instanceId,
                  stageId: task.stageId,
                  assigneeId: successor.id,
                  taskType: task.taskType,
                  activationId: task.activationId,
                  stepOrder: task.stepOrder,
                  dueAt: task.dueAt,
                  status: 'pending',
                  transferredFrom: targetUserId,
                  createdAt: now,
                })
                .run();
              const delivered = deliverNotification(this.dbCtx, this.settings?.getAllSettings().notification.inAppEnabled !== false, {
                id: randomUUID(), userId: successor.id, instanceId: task.instanceId,
                type: 'task_transferred', title: '账号停用后的待办承接',
                content: '原处理人已停用，该审批任务由您继续处理',
                isRead: 0, createdAt: now, dedupeKey: 'disable-reassign:' + task.id,
              });
              this.dbCtx.db.insert(auditLogs).values({
                id: randomUUID(), instanceId: task.instanceId, actorId,
                channel, action: 'task_transferred',
                payloadJson: JSON.stringify({ fromTaskId: task.id, newTaskId, targetUserId: successor.id,
                  reason: 'account_disabled', notificationDelivered: delivered }), createdAt: now,
              }).run();
            }
          } else {
            throw new BadRequestException('不能直接取消运行中待办，否则可能使审批流程停滞；请转交有效承接人');
          }
          handledPendingCount = pendingTasks.length;
        }
      }

      this.dbCtx.db
        .update(users)
        .set({
          isActive: isActive ? 1 : 0,
          updatedAt: now,
        })
        .where(eq(users.id, targetUserId))
        .run();

      this.writeAudit(
        actorId,
        'user',
        targetUserId,
        isActive ? 'enable_user' : 'disable_user',
        { isActive: target.isActive === 1 },
        {
          isActive,
          pendingTaskPolicy: policy?.pendingTaskPolicy ?? null,
          handledPendingCount,
          successorId: policy?.reassignToUserId ?? null,
          organizationImpact: { directReportCount: impact.directReports.length, departmentHeadCount: impact.headedDepartments.length, groupMembershipCount: impact.groups.length, fixedTemplateVersionCount: impact.fixedTemplateReferences.length },
        },
      );
    });

    tx.immediate();
    return this.getUserDetail(targetUserId).user;
  }

  bulkUpdateUsers(
    actorId: string,
    input: {
      userIds: string[];
      action: 'enable' | 'disable' | 'grant_admin' | 'revoke_admin';
      pendingTaskPolicy?: 'reassign' | 'cancel';
      reassignToUserId?: string;
    },
  ) {
    const uniqueIds = Array.from(new Set(input.userIds));
    return this.dbCtx.sqlite.transaction(() => {
    for (const uid of uniqueIds) {
      if (input.action === 'enable') {
        this.updateUserStatus(actorId, uid, true);
      } else if (input.action === 'disable') {
        this.updateUserStatus(actorId, uid, false, {
          pendingTaskPolicy: input.pendingTaskPolicy,
          reassignToUserId: input.reassignToUserId,
        });
      } else if (input.action === 'grant_admin') {
        this.updateUserRole(actorId, uid, 'admin');
      } else if (input.action === 'revoke_admin') {
        this.updateUserRole(actorId, uid, 'member');
      }
    }
    return { updatedCount: uniqueIds.length };
    }).immediate();
  }

  // Current published versions and versions used by pending approvals must retain their group references.
  private groupReferenceCount(groupId: string) {
    const row = this.dbCtx.sqlite.prepare(`
      SELECT count(*) AS count FROM approval_templates t
      WHERE (t.status = 'published' AND (
        EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(t.launch_policy_json) THEN t.launch_policy_json ELSE '{}' END, '$.allowedGroupIds') g WHERE g.value = ?)
        OR NOT json_valid(t.launch_policy_json)
      )) OR EXISTS (
        SELECT 1 FROM approval_template_versions v
        WHERE v.template_id = t.id
          AND ((t.status = 'published' AND v.version_no = t.latest_version_no)
            OR EXISTS (SELECT 1 FROM approval_instances i WHERE i.template_version_id = v.id AND i.status = 'pending'))
          AND (NOT json_valid(v.flow_rules_json) OR EXISTS (
            SELECT 1 FROM json_tree(CASE WHEN json_valid(v.flow_rules_json) THEN v.flow_rules_json ELSE '{}' END) j
            WHERE j.key = 'assigneeGroupIds' AND j.type = 'array'
              AND EXISTS (SELECT 1 FROM json_each(j.value) g WHERE g.value = ?)
          ))
      )
    `).get(groupId, groupId) as { count: number };
    return row.count;
  }

  private groupMemberSnapshot(groupId: string) {
    const rows = this.dbCtx.db.select({ id: userGroupMembers.userId, active: users.isActive, platformActive: users.platformActive })
      .from(userGroupMembers).innerJoin(users, eq(users.id, userGroupMembers.userId))
      .where(eq(userGroupMembers.groupId, groupId)).orderBy(asc(userGroupMembers.userId)).limit(101).all();
    if (rows.length > 100) throw new BadRequestException('用户组超过100名成员，请在工作台管理');
    return rows;
  }

  private validateGroupMembers(ids: string[]) {
    if (ids.length === 0) return [];
    const rows = this.dbCtx.db.select({ id: users.id, active: users.isActive, platformActive: users.platformActive })
      .from(users).where(inArray(users.id, ids)).orderBy(asc(users.id)).all();
    if (rows.length !== new Set(ids).size) throw new BadRequestException('成员不存在');
    return rows;
  }

  planOrganizationChange(actorId: string, change: OrganizationChange) {
    const kind = change.kind;
    let before: Record<string, unknown>;
    let after: Record<string, unknown>;
    let dependencies: unknown;
    let referencedTemplateCount = 0;
    let affectedMemberCount: number;
    if (change.kind === 'group.create' || change.kind === 'group.update' || change.kind === 'group.delete') {
      const existing = 'id' in change ? this.dbCtx.db.select().from(userGroups).where(eq(userGroups.id, change.id)).get() : undefined;
      if ('id' in change && !existing) throw new NotFoundException('用户组不存在');
      const oldMembers = existing ? this.groupMemberSnapshot(existing.id) : [];
      const patch = 'patch' in change ? change.patch : undefined;
      const nextMembers = patch?.memberIds === undefined ? oldMembers : this.validateGroupMembers(patch.memberIds);
      const nextName = patch?.name ?? existing?.name;
      if (nextName) {
        const duplicate = this.dbCtx.db.select({ id: userGroups.id }).from(userGroups).where(eq(userGroups.name, nextName)).get();
        if (duplicate && duplicate.id !== existing?.id) throw new ConflictException('用户组名称已存在');
      }
      referencedTemplateCount = existing ? this.groupReferenceCount(existing.id) : 0;
      if (change.kind === 'group.delete' && referencedTemplateCount > 0) throw new ConflictException('用户组仍被已发布模板或运行中审批引用');
      if (patch?.memberIds && referencedTemplateCount > 0 && !nextMembers.some(u => u.active === 1 && u.platformActive === 1)) {
        throw new ConflictException('被引用的用户组必须保留活跃成员');
      }
      before = existing ? { ...existing, memberIds: oldMembers.map(u => u.id) } : {};
      after = change.kind === 'group.delete' ? {} : { name: nextName, description: patch?.description ?? existing?.description ?? '', memberIds: nextMembers.map(u => u.id) };
      affectedMemberCount = new Set([...oldMembers, ...nextMembers].map(u => u.id)).size;
      dependencies = [oldMembers, nextMembers, referencedTemplateCount];
    } else if (change.kind === 'user.assign') {
      const user = this.dbCtx.db.select().from(users).where(eq(users.id, change.id)).get();
      if (!user) throw new NotFoundException('用户不存在');
      const managerId = change.patch.managerId === undefined ? user.managerId : change.patch.managerId;
      const departmentId = change.patch.departmentId === undefined ? user.departmentId : change.patch.departmentId;
      const department = departmentId ? this.dbCtx.db.select().from(departments).where(eq(departments.id, departmentId)).get() : null;
      if (departmentId && !department) throw new NotFoundException('部门不存在');
      const chain: Array<{ id: string; managerId: string | null; updatedAt: string }> = [];
      let cursor = managerId;
      const seen = new Set([user.id]);
      while (cursor) {
        if (seen.has(cursor) || chain.length >= 100) throw new BadRequestException('汇报关系存在循环或超出检查上限');
        seen.add(cursor);
        const row = this.dbCtx.db.select({ id: users.id, managerId: users.managerId, updatedAt: users.updatedAt }).from(users).where(eq(users.id, cursor)).get();
        if (!row) throw new NotFoundException('主管不存在');
        chain.push(row); cursor = row.managerId;
      }
      before = { id: user.id, managerId: user.managerId, departmentId: user.departmentId, updatedAt: user.updatedAt };
      after = { managerId, departmentId }; dependencies = [chain, department]; affectedMemberCount = 1;
    } else {
      const existing = 'id' in change ? this.dbCtx.db.select().from(departments).where(eq(departments.id, change.id)).get() : undefined;
      if ('id' in change && !existing) throw new NotFoundException('部门不存在');
      const patch = 'patch' in change ? change.patch : undefined;
      const nextName = patch?.name ?? existing?.name;
      const parentId = patch?.parentId === undefined ? existing?.parentId ?? null : patch.parentId;
      const headUserId = patch?.headUserId === undefined ? existing?.headUserId ?? null : patch.headUserId;
      if (nextName) {
        const duplicate = this.dbCtx.db.select({ id: departments.id }).from(departments).where(eq(departments.name, nextName)).get();
        if (duplicate && duplicate.id !== existing?.id) throw new ConflictException('部门名称已存在');
      }
      const chain: Array<typeof departments.$inferSelect> = [];
      let cursor = parentId;
      const seen = new Set(existing ? [existing.id] : []);
      while (cursor) {
        if (seen.has(cursor) || chain.length >= 100) throw new BadRequestException('部门层级存在循环或超出检查上限');
        seen.add(cursor);
        const row = this.dbCtx.db.select().from(departments).where(eq(departments.id, cursor)).get();
        if (!row) throw new NotFoundException('上级部门不存在');
        chain.push(row); cursor = row.parentId;
      }
      const head = headUserId ? this.validateGroupMembers([headUserId]) : [];
      const count = existing ? this.dbCtx.db.select({ count: sql<number>`count(*)` }).from(users)
        .where(or(eq(users.departmentId, existing.id), and(sql`${users.departmentId} IS NULL`, eq(users.department, existing.name)))).get()?.count ?? 0 : 0;
      const children = existing ? this.dbCtx.db.select({ count: sql<number>`count(*)` }).from(departments).where(eq(departments.parentId, existing.id)).get()?.count ?? 0 : 0;
      if (change.kind === 'department.delete' && (count > 0 || children > 0)) throw new ConflictException('部门仍有成员或子部门');
      before = existing ? { ...existing } : {};
      after = change.kind === 'department.delete' ? {} : { name: nextName, parentId, headUserId };
      affectedMemberCount = count; dependencies = [chain, head, count, children];
    }
    const expectedDigest = createHash('sha256').update(JSON.stringify([kind, before, dependencies])).digest('hex');
    const changeDigest = createHash('sha256').update(JSON.stringify([actorId, change, expectedDigest, after])).digest('hex');
    return { kind, before, after, affectedMemberCount, referencedTemplateCount, expectedDigest, changeDigest };
  }

  confirmOrganizationChange(actorId: string, change: OrganizationChange, expectedDigest: string, confirmedChangeDigest: string) {
    return this.dbCtx.sqlite.transaction(() => {
      this.assertCurrentAdmin(actorId);
      this.assertUnusedConfirmation(confirmedChangeDigest);
      const plan = this.planOrganizationChange(actorId, change);
      if (plan.expectedDigest !== expectedDigest || plan.changeDigest !== confirmedChangeDigest) throw new ConflictException('组织状态已变化，请重新计划并确认');
      const result = (() => {
        switch (change.kind) {
          case 'department.create': return { id: this.createDepartment(actorId, change.patch).id, deleted: false };
          case 'department.update': return { id: this.updateDepartment(actorId, change.id, change.patch).id, deleted: false };
          case 'department.delete': this.deleteDepartment(actorId, change.id); return { id: change.id, deleted: true };
          case 'group.create': return { id: this.createUserGroup(actorId, change.patch).id, deleted: false };
          case 'group.update': return { id: this.updateUserGroup(actorId, change.id, change.patch).id, deleted: false };
          case 'group.delete': this.deleteUserGroup(actorId, change.id); return { id: change.id, deleted: true };
          case 'user.assign': this.updateUserOrg(actorId, change.id, change.patch); return { id: change.id, deleted: false };
        }
      })();
      this.recordConfirmation(actorId, change.kind.split('.')[0], result.id, confirmedChangeDigest, 'confirm_organization_' + change.kind);
      return result;
    }).immediate();
  }

  listUserGroups() {
    const groups = this.dbCtx.db
      .select()
      .from(userGroups)
      .orderBy(desc(userGroups.updatedAt))
      .all();

    const members = this.dbCtx.db
      .select({
        groupId: userGroupMembers.groupId,
        userId: userGroupMembers.userId,
        displayName: users.displayName,
        isActive: users.isActive,
      })
      .from(userGroupMembers)
      .innerJoin(users, eq(users.id, userGroupMembers.userId))
      .all();

    const byGroup = new Map<
      string,
      Array<{ userId: string; displayName: string; isActive: boolean }>
    >();
    for (const m of members) {
      const list = byGroup.get(m.groupId) ?? [];
      list.push({
        userId: m.userId,
        displayName: m.displayName,
        isActive: m.isActive === 1,
      });
      byGroup.set(m.groupId, list);
    }

    return groups.map((g) => ({
      ...g,
      members: byGroup.get(g.id) ?? [],
    }));
  }

  createUserGroup(
    actorId: string,
    input: { name: string; description?: string; memberIds?: string[] },
  ) {
    const name = input.name.trim();
    if (!name) throw new BadRequestException('用户组名称不能为空');
    const now = new Date().toISOString();
    const id = randomUUID();

    const tx = this.dbCtx.sqlite.transaction(() => {
      if (this.dbCtx.db.select({ id: userGroups.id }).from(userGroups).where(eq(userGroups.name, name)).get()) throw new ConflictException('用户组名称已存在');
      this.validateGroupMembers(input.memberIds ?? []);
      this.dbCtx.db
        .insert(userGroups)
        .values({
          id,
          name,
          description: input.description?.trim() ?? '',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      for (const uid of Array.from(new Set(input.memberIds ?? []))) {
        this.dbCtx.db
          .insert(userGroupMembers)
          .values({
            id: randomUUID(),
            groupId: id,
            userId: uid,
            addedAt: now,
          })
          .onConflictDoNothing()
          .run();
      }
      this.writeAudit(actorId, 'user_group', id, 'create_group', {}, { name, description: input.description?.trim() ?? '', memberIds: [...new Set(input.memberIds ?? [])].sort() });
    });
    tx.immediate();
    return this.listUserGroups().find((g) => g.id === id)!;
  }

  updateUserGroup(
    actorId: string,
    groupId: string,
    input: { name?: string; description?: string; memberIds?: string[] },
  ) {
    const tx = this.dbCtx.sqlite.transaction(() => {
      const existing = this.dbCtx.db
        .select()
        .from(userGroups)
        .where(eq(userGroups.id, groupId))
        .get();
      if (!existing) throw new NotFoundException('用户组不存在');
      const oldMembers = this.dbCtx.db.select({ userId: userGroupMembers.userId }).from(userGroupMembers).where(eq(userGroupMembers.groupId, groupId)).orderBy(asc(userGroupMembers.userId)).all().map(u => u.userId);
      if (input.name !== undefined && !input.name.trim()) throw new BadRequestException('用户组名称不能为空');
      if (input.name !== undefined) {
        const duplicate = this.dbCtx.db.select({ id: userGroups.id }).from(userGroups).where(eq(userGroups.name, input.name.trim())).get();
        if (duplicate && duplicate.id !== groupId) throw new ConflictException('用户组名称已存在');
      }
      if (input.memberIds) {
        const members = this.validateGroupMembers(input.memberIds);
        if (this.groupReferenceCount(groupId) > 0 && !members.some(u => u.active === 1 && u.platformActive === 1)) throw new ConflictException('被引用的用户组必须保留活跃成员');
      }

      const now = new Date().toISOString();
      this.dbCtx.db
        .update(userGroups)
        .set({
          name: input.name?.trim() || existing.name,
          description:
            input.description !== undefined
              ? input.description.trim()
              : existing.description,
          updatedAt: now,
        })
        .where(eq(userGroups.id, groupId))
        .run();

      if (input.memberIds) {
        this.dbCtx.db
          .delete(userGroupMembers)
          .where(eq(userGroupMembers.groupId, groupId))
          .run();
        for (const uid of Array.from(new Set(input.memberIds))) {
          this.dbCtx.db
            .insert(userGroupMembers)
            .values({
              id: randomUUID(),
              groupId,
              userId: uid,
              addedAt: now,
            })
            .onConflictDoNothing()
            .run();
        }
      }
      this.writeAudit(
        actorId,
        'user_group',
        groupId,
        'update_group',
        { name: existing.name, description: existing.description, memberIds: oldMembers },
        { name: input.name?.trim() ?? existing.name, description: input.description?.trim() ?? existing.description, memberIds: input.memberIds ? [...new Set(input.memberIds)].sort() : oldMembers },
      );
    });
    tx.immediate();
    return this.listUserGroups().find((g) => g.id === groupId)!;
  }

  deleteUserGroup(actorId: string, groupId: string) {
    const tx = this.dbCtx.sqlite.transaction(() => {
      const existing = this.dbCtx.db
        .select()
        .from(userGroups)
        .where(eq(userGroups.id, groupId))
        .get();
      if (!existing) throw new NotFoundException('用户组不存在');
      if (this.groupReferenceCount(groupId) > 0) throw new ConflictException('用户组仍被已发布模板或运行中审批引用');

      this.dbCtx.db
        .delete(userGroupMembers)
        .where(eq(userGroupMembers.groupId, groupId))
        .run();
      this.dbCtx.db
        .delete(userGroups)
        .where(eq(userGroups.id, groupId))
        .run();
      this.writeAudit(
        actorId,
        'user_group',
        groupId,
        'delete_group',
        { name: existing.name },
        {},
      );
    });
    tx.immediate();
    return { ok: true };
  }

  resolveActiveMemberIdsForGroups(groupIds: string[]): string[] {
    if (groupIds.length === 0) return [];
    const rows = this.dbCtx.db
      .select({ userId: userGroupMembers.userId })
      .from(userGroupMembers)
      .innerJoin(users, eq(users.id, userGroupMembers.userId))
      .where(
        and(
          inArray(userGroupMembers.groupId, groupIds),
          eq(users.isActive, 1),
          eq(users.platformActive, 1),
        ),
      )
      .all();
    return Array.from(new Set(rows.map((r) => r.userId)));
  }

  updateUserOrg(
    actorId: string,
    targetUserId: string,
    input: { managerId?: string | null; departmentId?: string | null },
  ) {
    return this.dbCtx.sqlite.transaction(() => {
    const existing = this.dbCtx.db
      .select()
      .from(users)
      .where(eq(users.id, targetUserId))
      .get();
    if (!existing) {
      throw new NotFoundException('目标用户不存在');
    }

    let nextManagerId = existing.managerId ?? null;
    if (input.managerId !== undefined) {
      const candidate = input.managerId?.trim() || null;
      if (candidate === targetUserId) {
        throw new BadRequestException('不能将用户设为自己的直属主管');
      }
      if (candidate) {
        const managerRow = this.dbCtx.db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, candidate))
          .get();
        if (!managerRow) {
          throw new NotFoundException('指定的直属主管不存在');
        }
        // Check manager chain for cycles
        const visited = new Set<string>([targetUserId]);
        let cursor: string | null = candidate;
        while (cursor) {
          if (visited.has(cursor)) {
            throw new BadRequestException('不能形成循环汇报关系');
          }
          visited.add(cursor);
          const row = this.dbCtx.db
            .select({ managerId: users.managerId })
            .from(users)
            .where(eq(users.id, cursor))
            .get();
          cursor = row?.managerId ?? null;
        }
      }
      nextManagerId = candidate;
    }

    let nextDepartmentId = existing.departmentId ?? null;
    let nextDepartmentName = existing.department;
    if (input.departmentId !== undefined) {
      const candidateDeptId = input.departmentId?.trim() || null;
      if (candidateDeptId) {
        const dept = this.dbCtx.db
          .select()
          .from(departments)
          .where(eq(departments.id, candidateDeptId))
          .get();
        if (!dept) {
          throw new NotFoundException('指定的部门不存在');
        }
        nextDepartmentId = dept.id;
        nextDepartmentName = dept.name;
      } else {
        nextDepartmentId = null;
        nextDepartmentName = '';
      }
    }

    const now = new Date().toISOString();
    this.dbCtx.sqlite.transaction(() => {
      this.dbCtx.db
        .update(users)
        .set({
          managerId: nextManagerId,
          departmentId: nextDepartmentId,
          department: nextDepartmentName,
          updatedAt: now,
        })
        .where(eq(users.id, targetUserId))
        .run();

      this.writeAudit(
        actorId,
        'user',
        targetUserId,
        'update_user_org',
        {
          managerId: existing.managerId ?? null,
          departmentId: existing.departmentId ?? null,
        },
        {
          managerId: nextManagerId,
          departmentId: nextDepartmentId,
        },
      );
    })();

    return this.getUserDetail(targetUserId);
    }).immediate();
  }

  listDepartments() {
    const depts = this.dbCtx.db
      .select()
      .from(departments)
      .orderBy(asc(departments.name))
      .all();

    const allUsers = this.dbCtx.db
      .select({
        id: users.id,
        displayName: users.displayName,
        departmentId: users.departmentId,
        department: users.department,
      })
      .from(users)
      .all();

    const userNameMap = new Map(allUsers.map((u) => [u.id, u.displayName]));
    return depts.map((d) => {
      const memberCount = allUsers.filter(
        (u) => u.departmentId === d.id || (!u.departmentId && u.department === d.name),
      ).length;
      return {
        id: d.id,
        name: d.name,
        parentId: d.parentId ?? null,
        headUserId: d.headUserId ?? null,
        headUserName: d.headUserId ? (userNameMap.get(d.headUserId) ?? null) : null,
        memberCount,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      };
    });
  }

  createDepartment(
    actorId: string,
    input: { name: string; parentId?: string | null; headUserId?: string | null },
  ) {
    return this.dbCtx.sqlite.transaction(() => {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new BadRequestException('部门名称不能为空');
    }
    const duplicate = this.dbCtx.db
      .select({ id: departments.id })
      .from(departments)
      .where(eq(departments.name, trimmedName))
      .get();
    if (duplicate) {
      throw new ConflictException(`部门「${trimmedName}」已存在`);
    }

    const parentId = input.parentId?.trim() || null;
    if (parentId) {
      const parent = this.dbCtx.db
        .select({ id: departments.id })
        .from(departments)
        .where(eq(departments.id, parentId))
        .get();
      if (!parent) {
        throw new NotFoundException('上级部门不存在');
      }
    }

    const headUserId = input.headUserId?.trim() || null;
    if (headUserId) {
      const head = this.dbCtx.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, headUserId))
        .get();
      if (!head) {
        throw new NotFoundException('指定的部门负责人不存在');
      }
    }

    const id = `dept_${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    this.dbCtx.sqlite.transaction(() => {
      this.dbCtx.db
        .insert(departments)
        .values({
          id,
          name: trimmedName,
          parentId,
          headUserId,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      this.writeAudit(
        actorId,
        'department',
        id,
        'create_department',
        {},
        { name: trimmedName, parentId, headUserId },
      );
    })();

    return this.listDepartments().find((d) => d.id === id)!;
    }).immediate();
  }

  updateDepartment(
    actorId: string,
    deptId: string,
    input: { name?: string; parentId?: string | null; headUserId?: string | null },
  ) {
    return this.dbCtx.sqlite.transaction(() => {
    const existing = this.dbCtx.db
      .select()
      .from(departments)
      .where(eq(departments.id, deptId))
      .get();
    if (!existing) {
      throw new NotFoundException('部门不存在');
    }

    const nextName = input.name !== undefined ? input.name.trim() : existing.name;
    if (!nextName) {
      throw new BadRequestException('部门名称不能为空');
    }
    if (nextName !== existing.name) {
      const dup = this.dbCtx.db
        .select({ id: departments.id })
        .from(departments)
        .where(eq(departments.name, nextName))
        .get();
      if (dup) {
        throw new ConflictException(`部门「${nextName}」已存在`);
      }
    }

    let nextParentId = existing.parentId ?? null;
    if (input.parentId !== undefined) {
      const candidate = input.parentId?.trim() || null;
      if (candidate === deptId) {
        throw new BadRequestException('不能将部门设为自己的上级部门');
      }
      if (candidate) {
        const visited = new Set<string>([deptId]);
        let cursor: string | null = candidate;
        while (cursor) {
          if (visited.has(cursor)) {
            throw new BadRequestException('不能形成循环部门层级');
          }
          visited.add(cursor);
          const row = this.dbCtx.db
            .select({ parentId: departments.parentId })
            .from(departments)
            .where(eq(departments.id, cursor))
            .get();
          if (!row) {
            throw new NotFoundException('上级部门不存在');
          }
          cursor = row.parentId ?? null;
        }
      }
      nextParentId = candidate;
    }

    let nextHeadUserId = existing.headUserId ?? null;
    if (input.headUserId !== undefined) {
      const candidate = input.headUserId?.trim() || null;
      if (candidate) {
        const head = this.dbCtx.db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, candidate))
          .get();
        if (!head) {
          throw new NotFoundException('指定的部门负责人不存在');
        }
      }
      nextHeadUserId = candidate;
    }

    const now = new Date().toISOString();
    this.dbCtx.sqlite.transaction(() => {
      this.dbCtx.db
        .update(departments)
        .set({
          name: nextName,
          parentId: nextParentId,
          headUserId: nextHeadUserId,
          updatedAt: now,
        })
        .where(eq(departments.id, deptId))
        .run();

      if (nextName !== existing.name) {
        this.dbCtx.db
          .update(users)
          .set({ department: nextName, updatedAt: now })
          .where(eq(users.departmentId, deptId))
          .run();
      }

      this.writeAudit(
        actorId,
        'department',
        deptId,
        'update_department',
        {
          name: existing.name,
          parentId: existing.parentId,
          headUserId: existing.headUserId,
        },
        {
          name: nextName,
          parentId: nextParentId,
          headUserId: nextHeadUserId,
        },
      );
    })();

    return this.listDepartments().find((d) => d.id === deptId)!;
    }).immediate();
  }

  deleteDepartment(actorId: string, deptId: string) {
    return this.dbCtx.sqlite.transaction(() => {
    const existing = this.dbCtx.db
      .select()
      .from(departments)
      .where(eq(departments.id, deptId))
      .get();
    if (!existing) {
      throw new NotFoundException('部门不存在');
    }

    const child = this.dbCtx.db
      .select({ id: departments.id })
      .from(departments)
      .where(eq(departments.parentId, deptId))
      .get();
    if (child) {
      throw new BadRequestException('该部门下存在子部门，请先调整或删除子部门');
    }

    const member = this.dbCtx.db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.departmentId, deptId), and(sql`${users.departmentId} IS NULL`, eq(users.department, existing.name))))
      .get();
    if (member) {
      throw new BadRequestException('该部门下仍有成员，请先调整成员归属后再删除');
    }

    this.dbCtx.sqlite.transaction(() => {
      this.dbCtx.db
        .delete(departments)
        .where(eq(departments.id, deptId))
        .run();
      this.writeAudit(
        actorId,
        'department',
        deptId,
        'delete_department',
        { name: existing.name },
        {},
      );
    })();

    return { ok: true };
    }).immediate();
  }

  seedDefaultDepartments() {
    const now = new Date().toISOString();
    const defaults = [
      { id: 'dept_info', name: '信息部', headUserId: 'u_admin' },
      { id: 'dept_rd', name: '产品研发部', headUserId: 'u_mgr' },
      { id: 'dept_fin', name: '财务部', headUserId: 'u_fin' },
    ];
    for (const d of defaults) {
      const exists = this.dbCtx.db
        .select({ id: departments.id })
        .from(departments)
        .where(eq(departments.name, d.name))
        .get();
      const deptId = exists?.id ?? d.id;
      if (!exists) {
        const headExists = this.dbCtx.db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, d.headUserId))
          .get();
        this.dbCtx.db
          .insert(departments)
          .values({
            id: deptId,
            name: d.name,
            parentId: null,
            headUserId: headExists ? d.headUserId : null,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }
      this.dbCtx.db
        .update(users)
        .set({ departmentId: deptId })
        .where(
          and(
            eq(users.department, d.name),
            sql`${users.departmentId} IS NULL`,
          ),
        )
        .run();
    }
  }
}
