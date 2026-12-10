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
    const baseline = service.snapshot('u_req');
    const patch = { expectedDigest: baseline.preferencesDigest, patch: { notifications: { reminder: true } } };
    const changed = service.patch('u_req', patch);
    expect(changed.preferences).toEqual({
      ...updated,
      notifications: { ...updated.notifications, reminder: true },
    });
    expect(changed.preferencesDigest).not.toBe(baseline.preferencesDigest);
    expect(() => service.patch('u_req', patch)).toThrow();
    expect(() => service.patch('u_mgr', { ...patch, expectedDigest: changed.preferencesDigest })).toThrow();
    expect(service.snapshot('u_req')).toEqual(changed);
    expect(service.patch('u_req', {
      expectedDigest: changed.preferencesDigest,
      patch: { notifications: { reminder: true } },
    })).toEqual(changed);
    const beforeWeb = service.snapshot('u_req');
    expect(() => service.patchWeb('u_req', { expectedDigest: beforeWeb.preferencesDigest, patch: { favoriteTemplateIds: ['forbidden'] } }, () => { throw new Error('forbidden'); })).toThrow('forbidden');
    expect(service.snapshot('u_req')).toEqual(beforeWeb);
    const web = service.patchWeb('u_req', { expectedDigest: beforeWeb.preferencesDigest, patch: { favoriteTemplateIds: ['tpl_1', 'tpl_2'] } }, (id) => expect(id).toBe('tpl_2'));
    expect(web.preferences.favoriteTemplateIds).toEqual(['tpl_1', 'tpl_2']);
    expect(web.preferences.notifications).toEqual(beforeWeb.preferences.notifications);
    expect(() => service.patch('u_req', { expectedDigest: beforeWeb.preferencesDigest, patch: { defaultWorkbench: 'all' } })).toThrow();
    expect(service.get('u_mgr').defaultWorkbench).toBe('todo');
    expect(context.db.select().from(userPreferences).where(eq(userPreferences.userId, 'u_mgr')).get()).toBeUndefined();
  });
});
