import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  PAYLOAD_LIMITS,
  applyBodyParsers,
  assertSafePayloadStructure,
} from '../src/common/payload-limits.js';
import { createDatabase } from '../src/db/database.js';
import { UserService } from '../src/workbench/user.service.js';

function buildNestedObject(depth: number): Record<string, unknown> {
  let current: Record<string, unknown> = { leaf: 'ok' };
  for (let i = 1; i < depth; i += 1) {
    current = { next: current };
  }
  return current;
}

describe('Pre-Zod Payload Limits & Structural Guards (CVE-2023-54404 mitigation)', () => {
  it('allows normal nested approval/template payloads and rejects excessive depth, array length, object keys, and node count', () => {
    expect(() =>
      assertSafePayloadStructure({
        templateId: 'tpl_1',
        formData: {
          reason: '差旅报销',
          items: [
            { city: '上海', amount: 1200 },
            { city: '北京', amount: 2400 },
          ],
        },
        selectedApprovers: { stage_1: ['u_mgr'] },
      }),
    ).not.toThrow();

    expect(() =>
      assertSafePayloadStructure(buildNestedObject(PAYLOAD_LIMITS.maxDepth + 1)),
    ).toThrow(BadRequestException);

    expect(() =>
      assertSafePayloadStructure({
        items: new Array(PAYLOAD_LIMITS.maxArrayLength + 1).fill('x'),
      }),
    ).toThrow(BadRequestException);

    const wideObject: Record<string, number> = {};
    for (let i = 0; i <= PAYLOAD_LIMITS.maxObjectKeys; i += 1) {
      wideObject[`k_${i}`] = i;
    }
    expect(() => assertSafePayloadStructure(wideObject)).toThrow(BadRequestException);

    const manyNodes: Record<string, number[]> = {};
    for (let i = 0; i < 15; i += 1) {
      manyNodes[`bucket_${i}`] = new Array(400).fill(i);
    }
    expect(() => assertSafePayloadStructure(manyNodes)).toThrow(BadRequestException);
  });

  it('enforces 256kb body size limit (413) and structural limits (400) before Zod validation over HTTP', async () => {
    const prevDevAuth = process.env.OA_DEV_AUTH;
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

    const users = moduleRef.get(UserService);
    const reqUser = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: '1001',
      displayName: '李四（员工）',
      role: 'member',
    });

    const app = moduleRef.createNestApplication({ bodyParser: false });
    applyBodyParsers(app);
    await app.init();

    try {
      const server = app.getHttpServer();

      // 1. Oversized JSON payload (> 256kb) -> 413 Payload Too Large
      const hugeRes = await request(server)
        .post('/api/approvals')
        .set('x-dev-user-id', reqUser.id)
        .send({ templateId: 'tpl_1', formData: { big: 'a'.repeat(300 * 1024) } });
      expect(hugeRes.status).toBe(413);

      // 2. Deeply nested JSON (> 20 levels) -> 400 before Zod runs
      const deepRes = await request(server)
        .post('/api/approvals')
        .set('x-dev-user-id', reqUser.id)
        .send({ templateId: 'tpl_1', formData: buildNestedObject(25) });
      expect(deepRes.status).toBe(400);
      expect(JSON.stringify(deepRes.body)).toContain('请求体嵌套深度超过限制');

      // 3. Too many keys in formData (> 200 keys) -> 400 before Zod runs
      const wideFormData: Record<string, string> = {};
      for (let i = 0; i <= PAYLOAD_LIMITS.maxObjectKeys; i += 1) {
        wideFormData[`field_${i}`] = 'v';
      }
      const wideRes = await request(server)
        .post('/api/approvals')
        .set('x-dev-user-id', reqUser.id)
        .send({ templateId: 'tpl_1', formData: wideFormData });
      expect(wideRes.status).toBe(400);
      expect(JSON.stringify(wideRes.body)).toContain('请求体对象键数量超过限制');

      // 4. Oversized array (> 500 items) -> 400 before Zod runs
      const bigArrayRes = await request(server)
        .post('/api/approvals')
        .set('x-dev-user-id', reqUser.id)
        .send({
          templateId: 'tpl_1',
          formData: { rows: new Array(PAYLOAD_LIMITS.maxArrayLength + 1).fill(1) },
        });
      expect(bigArrayRes.status).toBe(400);
      expect(JSON.stringify(bigArrayRes.body)).toContain('请求体数组长度超过限制');

      // 5. Normal payload passes structural middleware & Zod (reaches authz/domain layer, 403/404)
      const normalRes = await request(server)
        .post('/api/approvals')
        .set('x-dev-user-id', reqUser.id)
        .send({
          templateId: 'tpl_nonexistent',
          idempotencyKey: 'payload-limit-normal-check',
          formData: { reason: '正常请求体' },
        });
      expect([403, 404]).toContain(normalRes.status);
    } finally {
      await app.close();
      if (prevDevAuth === undefined) {
        delete process.env.OA_DEV_AUTH;
      } else {
        process.env.OA_DEV_AUTH = prevDevAuth;
      }
    }
  });
});
