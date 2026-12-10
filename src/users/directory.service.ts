import { Inject, Injectable } from '@nestjs/common';
import { aliasedTable, and, asc, eq, exists, sql, type SQL } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import { departments, userGroupMembers, userGroups, users } from '../db/schema.js';
import { DB_CONTEXT } from '../approval/template.service.js';
import {
  DirectorySearchSchema,
  type DirectorySearchItem,
  type DirectorySearchInput,
} from './directory.schemas.js';

@Injectable()
export class DirectoryService {
  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext) {}

  search(input: DirectorySearchInput) {
    const parsed = DirectorySearchSchema.parse(input);
    return {
      results: parsed.queries.map((query, index) => ({
        index,
        kind: query.kind,
        ...this.searchOne(query),
      })),
    };
  }

  private searchOne(query: DirectorySearchItem) {
    const limit = query.limit ?? 5;
    const offset = query.offset ?? 0;
    if (query.kind === 'person') {
      return this.searchPeople(query, limit, offset);
    }
    if (query.kind === 'department') {
      return this.searchDepartments(query, limit, offset);
    }
    return this.searchGroups(query, limit, offset);
  }

  private searchPeople(query: DirectorySearchItem, limit: number, offset: number) {
    const where = this.personWhere(query);
    const managerUser = aliasedTable(users, 'active_manager');
    const total = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(where)
      .get();
    const rows = this.dbCtx.db
      .select({
        id: users.id,
        name: users.displayName,
        departmentId: users.departmentId,
        departmentName: departments.name,
        managerId: managerUser.id,
      })
      .from(users)
      .leftJoin(departments, eq(departments.id, users.departmentId))
      .leftJoin(
        managerUser,
        and(
          eq(managerUser.id, users.managerId),
          eq(managerUser.isActive, 1),
          eq(managerUser.platformActive, 1),
        ),
      )
      .where(where)
      .orderBy(asc(users.displayName), asc(users.id))
      .limit(limit)
      .offset(offset)
      .all() as Array<{
      id: string;
      name: string;
      departmentId: string | null;
      departmentName: string | null;
      managerId: string | null;
    }>;

    const items = rows.map((row) => ({
      id: row.id,
      name: row.name,
      departmentId: row.departmentId ?? null,
      departmentName: row.departmentName ?? null,
      managerId: row.managerId ?? null,
    }));
    const count = Number(total?.count ?? 0);
    const nextOffset = offset + items.length < count ? offset + items.length : null;
    return { items, total: count, nextOffset };
  }

  private personWhere(query: DirectorySearchItem): SQL {
    const conditions: SQL[] = [eq(users.isActive, 1), eq(users.platformActive, 1)];
    if (query.id) conditions.push(eq(users.id, query.id));
    if (query.query) {
      conditions.push(prefixMatch(users.displayName, query.query));
    }
    if (query.departmentId) conditions.push(eq(users.departmentId, query.departmentId));
    if (query.managerId) conditions.push(eq(users.managerId, query.managerId));
    if (query.groupId) {
      conditions.push(
        exists(
          this.dbCtx.db
            .select({ one: sql`1` })
            .from(userGroupMembers)
            .where(
              and(
                eq(userGroupMembers.userId, users.id),
                eq(userGroupMembers.groupId, query.groupId),
              ),
            ),
        ),
      );
    }
    return and(...conditions)!;
  }

  private searchDepartments(query: DirectorySearchItem, limit: number, offset: number) {
    const where = this.resourceWhere(departments.id, departments.name, query);
    const total = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(departments)
      .where(where)
      .get();
    const parentDepartment = aliasedTable(departments, 'parent_department');
    const rows = this.dbCtx.db
      .select({
        id: departments.id,
        name: departments.name,
        parentId: departments.parentId,
        parentName: parentDepartment.name,
        headUserId: users.id,
      })
      .from(departments)
      .leftJoin(parentDepartment, eq(parentDepartment.id, departments.parentId))
      .leftJoin(
        users,
        and(
          eq(users.id, departments.headUserId),
          eq(users.isActive, 1),
          eq(users.platformActive, 1),
        ),
      )
      .where(where)
      .orderBy(asc(departments.name), asc(departments.id))
      .limit(limit)
      .offset(offset)
      .all() as Array<{
      id: string;
      name: string;
      parentId: string | null;
      parentName: string | null;
      headUserId: string | null;
    }>;
    const items = rows.map((row) => ({
      id: row.id,
      name: row.name,
      parentId: row.parentId ?? null,
      parentName: row.parentName ?? null,
      headUserId: row.headUserId ?? null,
    }));
    const count = Number(total?.count ?? 0);
    return {
      items,
      total: count,
      nextOffset: offset + items.length < count ? offset + items.length : null,
    };
  }

  private searchGroups(query: DirectorySearchItem, limit: number, offset: number) {
    const where = this.resourceWhere(userGroups.id, userGroups.name, query);
    const total = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(userGroups)
      .where(where)
      .get();
    const rows = this.dbCtx.db
      .select({ id: userGroups.id, name: userGroups.name })
      .from(userGroups)
      .where(where)
      .orderBy(asc(userGroups.name), asc(userGroups.id))
      .limit(limit)
      .offset(offset)
      .all();
    const items = rows.map((row) => ({ id: row.id, name: row.name }));
    const count = Number(total?.count ?? 0);
    return {
      items,
      total: count,
      nextOffset: offset + items.length < count ? offset + items.length : null,
    };
  }

  private resourceWhere(
    idColumn: typeof departments.id | typeof userGroups.id,
    nameColumn: typeof departments.name | typeof userGroups.name,
    query: DirectorySearchItem,
  ): SQL {
    const conditions: SQL[] = [];
    if (query.id) conditions.push(eq(idColumn, query.id));
    if (query.query) conditions.push(prefixMatch(nameColumn, query.query));
    return and(...conditions)!;
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

function prefixMatch(column: unknown, value: string): SQL {
  return sql`${column} LIKE ${`${escapeLike(value)}%`} ESCAPE '\\'`;
}
