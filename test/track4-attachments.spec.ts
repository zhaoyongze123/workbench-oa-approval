import { Test } from '@nestjs/testing';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { AttachmentService } from '../src/attachment/attachment.service.js';
import { createDatabase } from '../src/db/database.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { UserService } from '../src/workbench/user.service.js';

describe('Track-4: Attachment & File Management', () => {
  it('supports upload config, inline preview headers, scoped listing, submitted deletion guard, and orphan cleanup', async () => {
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
      const attachmentService = moduleRef.get(AttachmentService);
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

      settings.updateCategory(
        admin.id,
        'file',
        { maxSizeMb: 15, orphanRetentionHours: 48 },
      );

      const server = app.getHttpServer();

      // 1. Upload config reflects SettingsService.file
      const configRes = await request(server)
        .get('/api/attachments/config')
        .set('x-dev-user-id', requester.id)
        .expect(200);
      expect(configRes.body.maxSizeMb).toBe(15);
      expect(configRes.body.orphanRetentionHours).toBe(48);
      expect(configRes.body.allowedExtensions).toContain('.docx');
      expect(configRes.body.allowedExtensions).toContain('.xlsx');

      // 2. Upload .txt (inline previewable) and .docx (attachment download only)
      const txtUpload = await request(server)
        .post('/api/attachments')
        .set('x-dev-user-id', requester.id)
        .attach('file', Buffer.from('hello oa preview\nline 2'), 'notes.txt')
        .expect(201);

      const docxUpload = await request(server)
        .post('/api/attachments')
        .set('x-dev-user-id', requester.id)
        .attach('file', Buffer.from('PK\x03\x04fake-docx'), 'report.docx')
        .expect(201);

      // 3. ?inline=true sets inline for .txt and attachment for .docx, both with X-Content-Type-Options: nosniff
      const inlineTxt = await request(server)
        .get(`/api/attachments/${txtUpload.body.id}?inline=true`)
        .set('x-dev-user-id', requester.id)
        .expect(200);
      expect(inlineTxt.headers['content-disposition']).toMatch(/^inline;/);
      expect(inlineTxt.headers['x-content-type-options']).toBe('nosniff');

      const inlineDocx = await request(server)
        .get(`/api/attachments/${docxUpload.body.id}?inline=true`)
        .set('x-dev-user-id', requester.id)
        .expect(200);
      expect(inlineDocx.headers['content-disposition']).toMatch(/^attachment;/);
      expect(inlineDocx.headers['x-content-type-options']).toBe('nosniff');

      // 4. Link txtUpload to a submitted approval instance
      const tpl = templates.saveDraft(admin.role, {
        code: 'track4_attachment_test',
        name: '附件测试模板',
        formSchema: {
          type: 'object',
          required: ['title'],
          properties: {
            title: { type: 'string', title: '标题' },
            files: {
              type: 'array',
              title: '附件',
              items: { type: 'object' },
            },
          },
        },
        uiSchema: { files: { 'ui:widget': 'AttachmentWidget' } },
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
      await templates.publishTemplate(admin.role, tpl.id);

      const created = await approvals.createInstance(requester.id, {
        templateId: tpl.id,
        formData: {
          title: '带附件的申请',
          files: [txtUpload.body],
        },
      });
      expect(created.instance.id).toBeTruthy();

      // 5. Non-admin cannot delete attachment linked to submitted instance
      await request(server)
        .delete(`/api/attachments/${txtUpload.body.id}`)
        .set('x-dev-user-id', requester.id)
        .expect(403);

      // 6. Listing: non-admin forbidden from scope=all, allowed for scope=mine
      await request(server)
        .get('/api/attachments?scope=all')
        .set('x-dev-user-id', requester.id)
        .expect(403);

      const adminList = await request(server)
        .get('/api/attachments?scope=all&status=all')
        .set('x-dev-user-id', admin.id)
        .expect(200);
      expect(adminList.body.stats.totalCount).toBe(2);
      expect(adminList.body.stats.orphanCount).toBe(1);

      const orphanList = await request(server)
        .get('/api/attachments?scope=all&status=orphan')
        .set('x-dev-user-id', admin.id)
        .expect(200);
      expect(orphanList.body.items).toHaveLength(1);
      expect(orphanList.body.items[0].id).toBe(docxUpload.body.id);

      // 7. Cleanup endpoint requires admin and cleans expired orphans when maxAgeHours=0
      await request(server)
        .post('/api/attachments/cleanup')
        .set('x-dev-user-id', requester.id)
        .send({ maxAgeHours: 0 })
        .expect(403);

      const cleanupRes = await request(server)
        .post('/api/attachments/cleanup')
        .set('x-dev-user-id', admin.id)
        .send({ maxAgeHours: 0 })
        .expect(201);
      expect(cleanupRes.body.deletedCount).toBe(1);
      expect(cleanupRes.body.freedBytes).toBeGreaterThan(0);

      // Linked attachment remains accessible
      expect(() =>
        attachmentService.getAuthorizedAttachment(
          approver.id,
          approver.role,
          txtUpload.body.id,
        ),
      ).not.toThrow();
    } finally {
      await app.close();
    }
  });
});
