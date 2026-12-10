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

      await request(server)
        .post('/api/attachments')
        .set('x-dev-user-id', requester.id)
        .expect(400);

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

      // 文件名只在 HTTP 编码边界解码一次，业务服务接收到的 Unicode 名称不做转码。
      const mixedName = 'FY26-年度预算依据.txt';
      const mixedNameUpload = await request(server)
        .post('/api/attachments')
        .set('x-dev-user-id', requester.id)
        .attach('file', Buffer.from('mixed filename'), mixedName)
        .expect(201);
      expect(mixedNameUpload.body.name).toBe(mixedName);

      const latin1Boundary = 'oa-latin1-filename-boundary';
      const latin1Body = Buffer.concat([
        Buffer.from(
          `--${latin1Boundary}\r\nContent-Disposition: form-data; name="file"; filename="caf`,
          'ascii',
        ),
        Buffer.from([0xe9]),
        Buffer.from(
          `-native.txt"\r\nContent-Type: text/plain\r\n\r\nnative latin1\r\n--${latin1Boundary}--\r\n`,
          'ascii',
        ),
      ]);
      const latin1NameUpload = await request(server)
        .post('/api/attachments')
        .set('x-dev-user-id', requester.id)
        .set('Content-Type', `multipart/form-data; boundary=${latin1Boundary}`)
        .send(latin1Body)
        .expect(201);
      expect(latin1NameUpload.body.name).toBe('café-native.txt');

      const serviceUnicodeName = '原生-业务服务-é.txt';
      const serviceUpload = attachmentService.saveUploadedFile(requester.id, {
        originalname: serviceUnicodeName,
        mimetype: 'text/plain',
        size: Buffer.byteLength('service upload'),
        buffer: Buffer.from('service upload'),
      });
      expect(serviceUpload.name).toBe(serviceUnicodeName);
      attachmentService.deleteAttachment(requester.id, requester.role, serviceUpload.id);
      attachmentService.deleteAttachment(requester.id, requester.role, mixedNameUpload.body.id);
      attachmentService.deleteAttachment(requester.id, requester.role, latin1NameUpload.body.id);

      // 3. ?inline=true sets inline for .txt and attachment for .docx, both with X-Content-Type-Options: nosniff
      const inlineTxt = await request(server)
        .get(`/api/attachments/${txtUpload.body.id}?inline=true`)
        .set('x-dev-user-id', requester.id)
        .expect(200);
      expect(inlineTxt.headers['content-disposition']).toMatch(/^inline;/);
      expect(inlineTxt.headers['x-content-type-options']).toBe('nosniff');
      expect(inlineTxt.headers['content-type']).toMatch(/^text\/plain/);
      expect(inlineTxt.headers['cache-control']).toBe('private, no-store');
      expect(inlineTxt.headers['content-security-policy']).toContain('sandbox');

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
      await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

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
      const paged = await request(server).get('/api/attachments?scope=all&pageSize=1&page=2').set('x-dev-user-id', admin.id).expect(200);
      expect(paged.body.total).toBe(2);
      expect(paged.body.items).toHaveLength(1);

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
