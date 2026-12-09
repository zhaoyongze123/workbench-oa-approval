import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/database.js';
import { users as usersTable } from '../src/db/schema.js';
import { ensureDemoUser } from '../src/seed/demo-users.js';
import { UserService } from '../src/workbench/user.service.js';

describe('demo user seeding', () => {
  const dbCtx = createDatabase(':memory:');
  const users = new UserService(dbCtx);

  afterEach(() => {
    dbCtx.sqlite.exec('DELETE FROM users');
  });

  it('preserves manually edited records when demo seeding runs again', () => {
    const seeded = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: '1001',
      displayName: '李四',
      email: 'lisi@oa.local',
      department: '产品研发部',
      role: 'member',
      managerId: 'u_mgr',
    });
    dbCtx.db
      .update(usersTable)
      .set({
        displayName: '李四（手动调整）',
        email: 'li.si@company.example',
        department: '业务运营部',
        role: 'admin',
        managerId: null,
      })
      .where(eq(usersTable.id, seeded.id))
      .run();

    const result = ensureDemoUser(users, {
      id: 'u_req',
      workbenchUserId: '1001',
      displayName: '李四（员工）',
      email: 'lisi@oa.local',
      department: '产品研发部',
      role: 'member',
      managerId: 'u_mgr',
    });

    expect(result).toMatchObject({
      id: 'u_req',
      displayName: '李四（手动调整）',
      email: 'li.si@company.example',
      department: '业务运营部',
      role: 'admin',
      managerId: null,
    });
  });
});
