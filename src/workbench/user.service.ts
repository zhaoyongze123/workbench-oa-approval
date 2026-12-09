import { randomUUID } from 'node:crypto';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { UserSyncRequest } from '@basilos-ai/workbench-sdk';
import { and, eq } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import { userGroupMembers, userGroups, users } from '../db/schema.js';
import { DB_CONTEXT } from '../approval/template.service.js';

export function getBootstrapAdminWorkbenchIds(): Set<string> {
  const raw = process.env.OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS ?? '';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

@Injectable()
export class UserService {
  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext) {}

  upsertLocalUser(input: {
    id: string;
    workbenchUserId: string;
    displayName: string;
    email?: string;
    department?: string;
    role?: string;
    managerId?: string | null;
    syncVersion?: string;
  }) {
    const now = new Date().toISOString();
    const existing = this.dbCtx.db
      .select()
      .from(users)
      .where(eq(users.workbenchUserId, input.workbenchUserId))
      .get();

    if (existing) {
      this.dbCtx.db
        .update(users)
        .set({
          displayName: input.displayName,
          email: input.email ?? existing.email,
          department: input.department ?? existing.department,
          role: input.role ?? existing.role,
          managerId:
            input.managerId !== undefined ? input.managerId : existing.managerId,
          workbenchSyncVersion: input.syncVersion ?? existing.workbenchSyncVersion,
          updatedAt: now,
        })
        .where(eq(users.id, existing.id))
        .run();
      return this.getById(existing.id)!;
    }

    this.dbCtx.db
      .insert(users)
      .values({
        id: input.id,
        workbenchUserId: input.workbenchUserId,
        displayName: input.displayName,
        email: input.email ?? '',
        department: input.department ?? '',
        role: input.role ?? 'member',
        managerId: input.managerId ?? null,
        workbenchSyncVersion: input.syncVersion ?? '0',
        updatedAt: now,
      })
      .run();
    return this.getById(input.id)!;
  }

  async applyWorkbenchUpdate(
    workbenchUserId: string,
    update: UserSyncRequest,
  ): Promise<void> {
    const now = new Date().toISOString();
    const incomingVersion = update.version;
    const compareVersions = (left: string, right: string) => {
      const a = left.replace(/^0+/, '') || '0';
      const b = right.replace(/^0+/, '') || '0';
      return a.length === b.length
        ? a < b
          ? -1
          : a > b
            ? 1
            : 0
        : a.length - b.length;
    };
    const displayName = update.profile?.displayName?.trim();
    const hasDisplayName = update.profile !== undefined && 'displayName' in update.profile;
    const hasEmail = update.profile !== undefined && 'email' in update.profile;
    const email = update.profile?.email;

    const tx = this.dbCtx.sqlite.transaction(() => {
      const existing = this.dbCtx.db
        .select()
        .from(users)
        .where(eq(users.workbenchUserId, workbenchUserId))
        .get();

      if (existing) {
        if (compareVersions(incomingVersion, existing.workbenchSyncVersion) <= 0) {
          // 忽略旧版本或重复投递
          return;
        }
        const bootstrapAdmin =
          existing.roleSource === 'bootstrap' &&
          getBootstrapAdminWorkbenchIds().has(workbenchUserId);
        this.dbCtx.db
          .update(users)
          .set({
            ...(hasDisplayName ? { displayName: displayName || workbenchUserId } : {}),
            ...(hasEmail ? { email: email?.trim() ?? '' } : {}),
            ...(bootstrapAdmin ? { role: 'admin' } : {}),
            platformActive: update.active ? 1 : 0,
            workbenchSyncVersion: incomingVersion,
            lastSyncedAt: now,
            updatedAt: now,
          })
          .where(eq(users.id, existing.id))
          .run();
        return;
      }

      const role = getBootstrapAdminWorkbenchIds().has(workbenchUserId)
        ? 'admin'
        : 'member';
      this.dbCtx.db
        .insert(users)
        .values({
          id: randomUUID(),
          workbenchUserId,
          displayName: displayName || workbenchUserId,
          email: email || '',
          role,
          roleSource: getBootstrapAdminWorkbenchIds().has(workbenchUserId)
            ? 'bootstrap'
            : 'member',
          managerId: null,
          platformActive: update.active ? 1 : 0,
          workbenchSyncVersion: incomingVersion,
          lastSyncedAt: now,
          updatedAt: now,
        })
        .run();
    });

    tx();
  }

  ensureByWorkbenchId(workbenchUserId: string, displayName?: string) {
    const isAdmin = getBootstrapAdminWorkbenchIds().has(workbenchUserId);
    const existing = this.dbCtx.db
      .select()
      .from(users)
      .where(eq(users.workbenchUserId, workbenchUserId))
      .get();
    if (existing) {
      if (
        isAdmin &&
        existing.roleSource === 'bootstrap' &&
        existing.role !== 'admin'
      ) {
        this.dbCtx.db
          .update(users)
          .set({ role: 'admin', updatedAt: new Date().toISOString() })
          .where(eq(users.id, existing.id))
          .run();
        return this.getById(existing.id)!;
      }
      return existing;
    }

    const now = new Date().toISOString();
    const id = randomUUID();
    this.dbCtx.db
      .insert(users)
      .values({
        id,
        workbenchUserId,
        displayName: displayName || workbenchUserId,
        email: '',
        role: isAdmin ? 'admin' : 'member',
        roleSource: isAdmin ? 'bootstrap' : 'member',
        isActive: 1,
        platformActive: 1,
        managerId: null,
        syncVersion: 0,
        updatedAt: now,
      })
      .run();
    return this.getById(id)!;
  }

  getByWorkbenchId(workbenchUserId: string) {
    return this.dbCtx.db
      .select()
      .from(users)
      .where(eq(users.workbenchUserId, workbenchUserId))
      .get();
  }

  getById(id: string) {
    return this.dbCtx.db.select().from(users).where(eq(users.id, id)).get();
  }

  assertActive(user: NonNullable<ReturnType<UserService['getById']>>) {
    if (user.isActive === 0 || user.platformActive === 0) {
      throw new ForbiddenException('当前账号已停用，请联系管理员');
    }
    return user;
  }

  getSessionProfile(localUserId: string) {
    const user = this.getById(localUserId);
    if (!user) return null;
    const manager = user.managerId ? this.getById(user.managerId) : undefined;
    const groups = this.dbCtx.db
      .select({ name: userGroups.name })
      .from(userGroupMembers)
      .innerJoin(userGroups, eq(userGroups.id, userGroupMembers.groupId))
      .where(eq(userGroupMembers.userId, localUserId))
      .all()
      .map((group) => group.name);
    return {
      id: user.id,
      workbenchUserId: user.workbenchUserId,
      displayName: user.displayName,
      email: user.email,
      department: user.department,
      managerDisplayName: manager?.displayName ?? null,
      userGroupNames: groups,
      role: user.role,
      isActive: user.isActive === 1,
      platformActive: user.platformActive === 1,
    };
  }

  listUsers() {
    return this.dbCtx.db
      .select({
        id: users.id,
        workbenchUserId: users.workbenchUserId,
        displayName: users.displayName,
        email: users.email,
        department: users.department,
        role: users.role,
        isActive: users.isActive,
      })
      .from(users)
      .where(and(eq(users.isActive, 1), eq(users.platformActive, 1)))
      .all();
  }
}
