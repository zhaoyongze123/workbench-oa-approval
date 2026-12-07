import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalInstances,
  approvalTasks,
  permissionAuditLogs,
  userGroupMembers,
  userGroups,
  users,
} from '../db/schema.js';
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

@Injectable()
export class UserAdminService {
  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext) {}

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
      conditions.push(eq(users.isActive, 1));
    } else if (query.status === 'disabled') {
      conditions.push(eq(users.isActive, 0));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const rows = this.dbCtx.db
      .select()
      .from(users)
      .where(whereClause)
      .orderBy(desc(users.updatedAt))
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

    return {
      items: rows.map((u) => ({
        id: u.id,
        workbenchUserId: u.workbenchUserId,
        displayName: u.displayName,
        email: u.email,
        department: u.department,
        role: u.role,
        roleSource: u.roleSource,
        isActive: u.isActive === 1,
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

    return {
      user: {
        id: user.id,
        workbenchUserId: user.workbenchUserId,
        displayName: user.displayName,
        email: user.email,
        role: user.role,
        roleSource: user.roleSource,
        isActive: user.isActive === 1,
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

  private countActiveAdmins(): number {
    const row = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(and(eq(users.role, 'admin'), eq(users.isActive, 1)))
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

      if (target.role === 'admin' && nextRole !== 'admin' && target.isActive === 1) {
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

    tx();
    return this.getUserDetail(targetUserId).user;
  }

  updateUserStatus(
    actorId: string,
    targetUserId: string,
    isActive: boolean,
    policy?: DisableUserPolicy,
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

      if (!isActive && target.role === 'admin' && target.isActive === 1) {
        if (this.countActiveAdmins() <= 1) {
          throw new ConflictException('不能停用系统最后一名活跃管理员');
        }
      }

      const now = new Date().toISOString();
      let handledPendingCount = 0;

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
            if (!successor || successor.isActive === 0) {
              throw new BadRequestException('待办承接人不存在或已停用');
            }
            for (const task of pendingTasks) {
              this.dbCtx.db
                .update(approvalTasks)
                .set({
                  status: 'transferred',
                  handledAt: now,
                  comment: '原处理人停用，系统自动转交',
                })
                .where(eq(approvalTasks.id, task.id))
                .run();

              this.dbCtx.db
                .insert(approvalTasks)
                .values({
                  id: randomUUID(),
                  instanceId: task.instanceId,
                  stageId: task.stageId,
                  assigneeId: successor.id,
                  taskType: task.taskType,
                  stepOrder: task.stepOrder,
                  dueAt: task.dueAt,
                  status: 'pending',
                  transferredFrom: targetUserId,
                  createdAt: now,
                })
                .run();
            }
          } else {
            this.dbCtx.db
              .update(approvalTasks)
              .set({
                status: 'canceled',
                handledAt: now,
                comment: '原处理人停用，管理员取消待办',
              })
              .where(
                and(
                  eq(approvalTasks.assigneeId, targetUserId),
                  eq(approvalTasks.status, 'pending'),
                ),
              )
              .run();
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
        },
      );
    });

    tx();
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
  }

  syncDirectoryTimestamp(actorId: string) {
    const now = new Date().toISOString();
    this.dbCtx.db
      .update(users)
      .set({ lastSyncedAt: now })
      .run();
    const total = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .get();
    this.writeAudit(
      actorId,
      'system',
      'user_sync',
      'sync_users',
      {},
      { syncedAt: now, total: Number(total?.count ?? 0) },
    );
    return { syncedAt: now, totalUsers: Number(total?.count ?? 0) };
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
      this.writeAudit(actorId, 'user_group', id, 'create_group', {}, { name });
    });
    tx();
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
        { name: existing.name },
        { name: input.name ?? existing.name },
      );
    });
    tx();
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
    tx();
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
        ),
      )
      .all();
    return Array.from(new Set(rows.map((r) => r.userId)));
  }
}
