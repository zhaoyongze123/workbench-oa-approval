import request from 'supertest';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { UserService } from '../src/workbench/user.service.js';

describe('Template draft caller-version CAS', () => {
  afterEach(() => {
    delete process.env.OA_DEV_AUTH;
  });

  it('keeps Web saves and restores conditional, rejects stale and legacy writes without partial changes', async () => {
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
      const admin = users.upsertLocalUser({
        id: 'u_template_admin',
        workbenchUserId: 'wb_template_admin',
        displayName: '模板管理员',
        role: 'admin',
      });
      const approver = users.upsertLocalUser({
        id: 'u_template_approver',
        workbenchUserId: 'wb_template_approver',
        displayName: '审批人',
        role: 'member',
      });
      const server = app.getHttpServer();
      const formSchema = {
        type: 'object',
        properties: { subject: { type: 'string', title: '申请主题' } },
      };
      const flowDefinition = {
        stages: [
          {
            id: 'stage_1',
            name: '审批',
            mode: 'any',
            assigneeIds: [approver.id],
          },
        ],
      };

      const created = await request(server)
        .post('/api/templates')
        .set('x-dev-user-id', admin.id)
        .send({
          code: 'template_cas_web',
          name: '初始名称',
          formSchema,
          flowDefinition,
        })
        .expect(201);
      const templateId = created.body.id as string;
      expect(created.body.lockVersion).toBe(0);

      const normalSave = await request(server)
        .post('/api/templates')
        .set('x-dev-user-id', admin.id)
        .send({
          templateId,
          expectedLockVersion: 0,
          code: 'template_cas_web',
          name: '正常保存',
          formSchema,
          flowDefinition,
        })
        .expect(201);
      expect(normalSave.body.lockVersion).toBe(1);

      const concurrentBody = {
        templateId,
        expectedLockVersion: 1,
        code: 'template_cas_web',
        name: '并发胜出版本',
        formSchema,
        flowDefinition,
      };
      const concurrent = await Promise.all([
        request(server)
          .post('/api/templates')
          .set('x-dev-user-id', admin.id)
          .send(concurrentBody),
        request(server)
          .post('/api/templates')
          .set('x-dev-user-id', admin.id)
          .send(concurrentBody),
      ]);
      expect(concurrent.map((response) => response.status).sort()).toEqual([201, 409]);
      const afterConcurrent = templates.getTemplateById(templateId);
      expect(afterConcurrent.lockVersion).toBe(2);
      expect(afterConcurrent.name).toBe('并发胜出版本');

      await request(server)
        .post('/api/templates')
        .set('x-dev-user-id', admin.id)
        .send({
          templateId,
          expectedLockVersion: 3,
          code: 'template_cas_web',
          name: '未来版本不得写入',
          formSchema,
          flowDefinition,
        })
        .expect(409);
      expect(templates.getTemplateById(templateId)).toMatchObject({
        lockVersion: 2,
        name: '并发胜出版本',
      });

      await request(server)
        .post('/api/templates')
        .set('x-dev-user-id', admin.id)
        .send({
          expectedLockVersion: 2,
          code: 'template_cas_web',
          name: '缺少模板 ID',
          formSchema,
          flowDefinition,
        })
        .expect(400);

      // 旧客户端仍可创建新 code；省略 CAS 时不能更新已存在模板。
      await request(server)
        .post('/api/templates')
        .set('x-dev-user-id', admin.id)
        .send({
          code: 'template_cas_web',
          name: '旧客户端覆盖尝试',
          formSchema: {
            type: 'object',
            properties: { corrupted: { type: 'string' } },
          },
          flowDefinition,
        })
        .expect(409);
      expect(templates.getTemplateById(templateId)).toMatchObject({
        lockVersion: 2,
        name: '并发胜出版本',
      });

      // Caller ID 与 code 不匹配时在写入前冲突，不能误改另一个模板。
      await request(server)
        .post('/api/templates')
        .set('x-dev-user-id', admin.id)
        .send({
          templateId,
          expectedLockVersion: 2,
          code: 'some_other_template',
          name: '错误 code 不得写入',
          formSchema: {
            type: 'object',
            properties: { corrupted: { type: 'string' } },
          },
          flowDefinition,
        })
        .expect(409);
      expect(templates.getTemplateById(templateId)).toMatchObject({
        lockVersion: 2,
        name: '并发胜出版本',
      });
      expect(
        (templates.getTemplateById(templateId).formSchema.properties as object).subject,
      ).toBeDefined();

      await request(server)
        .post(`/api/templates/${templateId}/publish`)
        .set('x-dev-user-id', admin.id)
        .expect(400);
      await request(server)
        .post(`/api/templates/${templateId}/publish`)
        .set('x-dev-user-id', admin.id)
        .send({ expectedLockVersion: 1 })
        .expect(409);
      expect(templates.listTemplateVersions(admin.role, templateId)).toHaveLength(0);
      expect(templates.getTemplateById(templateId)).toMatchObject({
        lockVersion: 2,
        latestVersionNo: 0,
        status: 'draft',
      });

      const publishedResponse = await request(server)
        .post(`/api/templates/${templateId}/publish`)
        .set('x-dev-user-id', admin.id)
        .send({ expectedLockVersion: 2 })
        .expect(201);
      expect(publishedResponse.body.templateLockVersion).toBe(3);
      const published = templates.getTemplateById(templateId);
      const [version] = templates.listTemplateVersions(admin.role, templateId);
      expect(version).toBeDefined();

      await request(server)
        .post(`/api/admin/templates/${templateId}/versions/${version.id}/restore`)
        .set('x-dev-user-id', admin.id)
        .send({ expectedLockVersion: published.lockVersion + 1 })
        .expect(409);
      await request(server)
        .post(`/api/admin/templates/${templateId}/versions/${version.id}/restore`)
        .set('x-dev-user-id', admin.id)
        .send({ expectedLockVersion: published.lockVersion - 1 })
        .expect(409);
      expect(templates.getTemplateById(templateId).lockVersion).toBe(
        published.lockVersion,
      );

      const restored = await request(server)
        .post(`/api/admin/templates/${templateId}/versions/${version.id}/restore`)
        .set('x-dev-user-id', admin.id)
        .send({ expectedLockVersion: published.lockVersion })
        .expect(201);
      expect(restored.body.lockVersion).toBe(published.lockVersion + 1);
    } finally {
      await app.close();
      dbCtx.sqlite.close();
    }
  });
});
