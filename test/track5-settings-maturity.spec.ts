import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { notifications } from '../src/db/schema.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { UserService } from '../src/workbench/user.service.js';

describe('Track-5: Admin Settings Maturity & Runtime Enforcement', () => {
  it('supports public settings, category reset, backup listing/download, audit pruning, and inAppEnabled enforcement', async () => {
    process.env.OA_DEV_AUTH = 'true';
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

    const app = moduleRef.createNestApplication();
    await app.init();

    try {
      const users = moduleRef.get(UserService);
      const templates = moduleRef.get(TemplateService);
      const approvals = moduleRef.get(ApprovalService);
      const settings = moduleRef.get(SettingsService);

      const admin = users.upsertLocalUser({
        id: 'u_admin',
        workbenchUserId: 'wb_admin',
        displayName: '管理员',
        role: 'admin',
      });
      const requester = users.upsertLocalUser({
        id: 'u_req',
        workbenchUserId: 'wb_req',
        displayName: '申请人',
        role: 'member',
      });
      const approver = users.upsertLocalUser({
        id: 'u_app',
        workbenchUserId: 'wb_app',
        displayName: '审批人',
        role: 'member',
      });

      const server = app.getHttpServer();

      // 1. Update general.appName -> GET /api/settings/public reflects it
      await request(server)
        .patch('/api/admin/settings/general')
        .set('x-dev-user-id', admin.id)
        .send({ appName: '意谱智能审批中心' })
        .expect(200);

      await request(server)
        .patch('/api/admin/settings/general')
        .set('x-dev-user-id', admin.id)
        .send({ appName: '正常名称', unexpected: 'invalid' })
        .expect(400);
      await request(server)
        .patch('/api/admin/settings/notification')
        .set('x-dev-user-id', admin.id)
        .send({ reminderCooldownHours: 73 })
        .expect(400);
      const pubRes = await request(server)
        .get('/api/settings/public')
        .set('x-dev-user-id', requester.id)
        .expect(200);
      expect(pubRes.body.appName).toBe('意谱智能审批中心');

      // 2. Reset general category restores default appName and records audit log
      const resetRes = await request(server)
        .post('/api/admin/settings/general/reset')
        .set('x-dev-user-id', admin.id)
        .expect(201);
      expect(resetRes.body.general.appName).toBe('OA 审批平台');

      const auditList = settings.listAuditLogs({ search: 'reset_settings_general' });
      expect(auditList.items.length).toBeGreaterThanOrEqual(1);

      // 3. Create backup -> listBackups & download work; path traversal rejected
      const backupRes = await request(server)
        .post('/api/admin/settings/backup')
        .set('x-dev-user-id', admin.id)
        .expect(201);
      expect(backupRes.body.filename).toMatch(/^oa-backup-.*\.sqlite$/);

      const backupsList = await request(server)
        .get('/api/admin/system/backups')
        .set('x-dev-user-id', admin.id)
        .expect(200);
      expect(
        backupsList.body.items.some(
          (b: { filename: string }) => b.filename === backupRes.body.filename,
        ),
      ).toBe(true);

      await request(server)
        .get(`/api/admin/system/backups/${backupRes.body.filename}`)
        .set('x-dev-user-id', admin.id)
        .expect(200);

      await request(server)
        .get('/api/admin/system/backups/..%2Fsecret.sqlite')
        .set('x-dev-user-id', admin.id)
        .expect(404);

      // 4. notification.inAppEnabled = false suppresses non-CC in-app notifications
      settings.updateCategory(admin.id, 'notification', {
        inAppEnabled: false,
      });

      const tpl = templates.saveDraft(admin.role, {
        code: 'track5_notif_test',
        name: '通知开关测试模板',
        formSchema: {
          type: 'object',
          required: ['title'],
          properties: { title: { type: 'string', title: '标题' } },
        },
        flowDefinition: {
          schemaVersion: 2,
          nodes: [
            { id: 'start_1', kind: 'start', data: { title: '发起' } },
            {
              id: 'stage_1',
              kind: 'approval',
              data: {
                title: '审批',
                assigneeType: 'users',
                assigneeIds: [approver.id],
                mode: 'any',
              },
            },
            { id: 'end_1', kind: 'end', data: { title: '结束' } },
          ],
        },
      });
      await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

      await approvals.createInstance(requester.id, {
        templateId: tpl.id,
        formData: { title: '关闭站内信后的申请' },
      });

      const approverNotifs = dbCtx.db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, approver.id))
        .all();
      expect(approverNotifs).toHaveLength(0);

      // 5. Audit prune endpoint works
      const pruneRes = await request(server)
        .post('/api/admin/settings/audit/prune')
        .set('x-dev-user-id', admin.id)
        .send({ retentionDays: 180 })
        .expect(201);
      expect(typeof pruneRes.body.deletedCount).toBe('number');
    } finally {
      await app.close();
    }
  });
});
