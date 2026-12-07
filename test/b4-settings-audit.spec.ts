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
