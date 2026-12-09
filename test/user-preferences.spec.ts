import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/database.js';
import { userPreferences, users } from '../src/db/schema.js';
import { UserPreferencesService } from '../src/users/user-preferences.service.js';

describe('UserPreferencesService', () => {
  const contexts: Array<ReturnType<typeof createDatabase>> = [];
  afterEach(() => {
    for (const context of contexts.splice(0)) context.sqlite.close();
  });

  it('isolates defaults and saves preferences by local user ID', () => {
    const context = createDatabase();
    contexts.push(context);
    for (const id of ['u_req', 'u_mgr']) {
      context.db.insert(users).values({
        id,
        workbenchUserId: `wb_${id}`,
        displayName: id,
        email: `${id}@example.com`,
        department: '',
        role: 'member',
        roleSource: 'sync',
        isActive: 1,
        updatedAt: new Date().toISOString(),
      }).run();
    }
    const service = new UserPreferencesService(context);
    const updated = service.update('u_req', {
      notifications: { task: true, result: false, cc: true, reminder: false },
      commonComments: ['已核对'],
      defaultWorkbench: 'initiated',
      favoriteTemplateIds: ['tpl_1'],
    });

    expect(service.get('u_req')).toEqual(updated);
    expect(service.get('u_mgr').defaultWorkbench).toBe('todo');
    expect(context.db.select().from(userPreferences).where(eq(userPreferences.userId, 'u_mgr')).get()).toBeUndefined();
  });
});
