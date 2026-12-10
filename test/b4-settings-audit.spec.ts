import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AbilityFactory } from '../src/authz/ability.factory.js';
import { createDatabase } from '../src/db/database.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { UserService } from '../src/workbench/user.service.js';

describe('B4: System Settings, SQLite Backup, Audit Logs & System Status', () => {
  it('persists settings across categories, creates consistent SQLite backup, records audit logs, and enforces CASL', async () => {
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
    const settings = moduleRef.get(SettingsService);
    const abilities = moduleRef.get(AbilityFactory);

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: 'wb_admin',
      displayName: '管理员',
      role: 'admin',
    });
    const member = users.upsertLocalUser({
      id: 'u_emp',
      workbenchUserId: 'wb_emp',
      displayName: '普通成员',
      role: 'member',
    });

    // Non-admin blocked by CASL
    expect(() =>
      abilities.assertCan(
        { userId: member.id, role: member.role, isActive: true },
        'manage',
        'Settings',
      ),
    ).toThrow(ForbiddenException);

    // Update settings & verify persistence
    const updated = settings.updateCategory(admin.id, 'general', {
      appName: '意谱企业 OA',
    });
    expect(updated.general.appName).toBe('意谱企业 OA');
    expect(settings.getAllSettings().general.appName).toBe('意谱企业 OA');

    // Shared field whitelist + range validation; no public mutation of backup timestamp.
    expect(() => settings.updateCategory(admin.id, 'notification', { reminderCooldownHours: -1 })).toThrow();
    expect(() => settings.updateCategory(admin.id, 'general', { secret: 'injected' })).toThrow();
    expect(() => settings.updateCategory(admin.id, 'data', { lastBackupAt: null })).toThrow();
    expect(() => settings.planCategoryChange(admin.id, 'security', { auditRetentionDays: 7 })).toThrow();
    const plan = settings.planCategoryChange(admin.id, 'notification', { reminderCooldownHours: 8 });
    expect(settings.getAllSettings().notification.reminderCooldownHours).toBe(4);
    expect(plan.changedKeys).toEqual(['reminderCooldownHours']);
    expect(() => settings.confirmCategoryChange(member.id, 'notification', plan.patch, plan.expectedDigest, plan.changeDigest)).toThrow();
    expect(() => settings.confirmCategoryChange(admin.id, 'notification', { reminderCooldownHours: 9 }, plan.expectedDigest, plan.changeDigest)).toThrow();
    settings.updateCategory(admin.id, 'notification', { reminderEnabled: false });
    expect(() => settings.confirmCategoryChange(admin.id, 'notification', plan.patch, plan.expectedDigest, plan.changeDigest)).toThrow();
    const fresh = settings.planCategoryChange(admin.id, 'notification', plan.patch);
    const confirmed = settings.confirmCategoryChange(admin.id, 'notification', fresh.patch, fresh.expectedDigest, fresh.changeDigest);
    expect(confirmed.settings.notification).toMatchObject({ reminderEnabled: false, reminderCooldownHours: 8 });
    expect(settings.searchAuditMetadata({ confirmationDigest: fresh.changeDigest, actorId: admin.id, limit: 20, offset: 0 }).items).toEqual([expect.objectContaining({ id: 'confirm:' + fresh.changeDigest, targetId: 'notification', action: 'update_settings_notification' })]);
    expect(settings.searchAuditMetadata({ confirmationDigest: fresh.changeDigest, actorId: member.id, limit: 20, offset: 0 }).total).toBe(0);
    expect(() => settings.confirmCategoryChange(admin.id, 'notification', fresh.patch, fresh.expectedDigest, fresh.changeDigest)).toThrow();
    const meta = settings.searchAuditMetadata({ targetType: 'settings', targetId: 'notification', limit: 1, offset: 0 });
    expect(meta.total).toBe(2);
    expect(meta.nextOffset).toBe(1);
    expect(meta.items[0]).not.toHaveProperty('beforeJson');
    expect(meta.items[0]).not.toHaveProperty('afterJson');

    // A -> B -> A still invalidates the old confirmation; a newly planned change works.
    const original = settings.planCategoryChange(admin.id, 'notification', { reminderCooldownHours: 9 });
    settings.updateCategory(admin.id, 'notification', { reminderCooldownHours: 10 });
    settings.updateCategory(admin.id, 'notification', { reminderCooldownHours: 8 });
    expect(() => settings.confirmCategoryChange(admin.id, 'notification', original.patch, original.expectedDigest, original.changeDigest)).toThrow();
    const replanned = settings.planCategoryChange(admin.id, 'notification', original.patch);
    expect(replanned.changeDigest).not.toBe(original.changeDigest);
    expect(settings.confirmCategoryChange(admin.id, 'notification', replanned.patch, replanned.expectedDigest, replanned.changeDigest).settings.notification.reminderCooldownHours).toBe(9);

    // SQLite consistent backup
    const backup = await settings.createDatabaseBackup(admin.id);
    expect(backup.filename).toMatch(/^oa-backup-.*\.sqlite$/);
    expect(backup.sizeBytes).toBeGreaterThan(0);
    const backupFile = path.join(
      os.tmpdir(),
      'oa-approval-backups',
      backup.filename,
    );
    expect(fs.existsSync(backupFile)).toBe(true);
    fs.unlinkSync(backupFile);

    // Audit logs recorded
    const logs = settings.listAuditLogs({ search: 'general' });
    expect(logs.items.some((l) => l.action === 'update_settings_general')).toBe(
      true,
    );

    // System status
    const status = settings.getSystemStatus();
    expect(status.status).toBe('healthy');
    expect(status.workbench.applicationId).toBe('101');
    expect(status.counts.users).toBe(2);
  });
});
