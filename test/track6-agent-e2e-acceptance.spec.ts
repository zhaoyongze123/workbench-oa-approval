import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TemplateService } from '../src/approval/template.service.js';
import { AttachmentService } from '../src/attachment/attachment.service.js';
import { createDatabase } from '../src/db/database.js';
import { attachments, notifications } from '../src/db/schema.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { UserService } from '../src/workbench/user.service.js';

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

describe('Track-6: Full-Platform Web + Agent + Rules + Attachments + Settings Acceptance', () => {
  let oidcServer: http.Server;
  let oidcUrl: string;
  let privateKeyPem: string;
  let jwk: Record<string, unknown>;
  const kid = 'wb-track6-key';
  const audience = 'oa-approval-api';
  const applicationId = '101';

  function signJwt(typ: string, payload: Record<string, unknown>, ttl = 25): string {
    const header = { alg: 'RS256', typ, kid };
    const now = Math.floor(Date.now() / 1000);
    const fullPayload = {
      iss: oidcUrl,
      iat: now,
      exp: now + ttl,
      jti: randomUUID(),
      ...payload,
    };
    const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(fullPayload))}`;
    const signer = createSign('RSA-SHA256');
    signer.update(signingInput);
    const sig = signer.sign(privateKeyPem);
    return `${signingInput}.${base64Url(sig)}`;
  }

  function signActionToken(
    workbenchUserId: string,
    action: string,
    method: string,
    scope: string,
  ): string {
    return signJwt('wb-gateway-actor+jwt', {
      aud: audience,
      sub: workbenchUserId,
      client_id: 'workbench-client-1',
      application_id: applicationId,
      app_code: 'workbench-agent',
      identity_mode: 'user_delegated',
      action,
      method,
      scope,
      name: workbenchUserId,
    });
  }

  beforeAll(async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const exported = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
    jwk = { ...exported, kid, use: 'sig', alg: 'RS256' };

    oidcServer = http.createServer((req, res) => {
      if (req.url === '/.well-known/openid-configuration') {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            issuer: oidcUrl,
            jwks_uri: `${oidcUrl}/.well-known/jwks.json`,
          }),
        );
        return;
      }
      if (req.url === '/.well-known/jwks.json') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ keys: [jwk] }));
        return;
      }
      res.statusCode = 404;
      res.end();
    });

    await new Promise<void>((resolve) => {
      oidcServer.listen(0, '127.0.0.1', () => {
        const addr = oidcServer.address() as AddressInfo;
        oidcUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => oidcServer.close(() => resolve()));
  });

  it('verifies cross-module Agent launch, linkage rules, attachment linking, actionPermissions, comment notification, and settings allowWithdraw guard', async () => {
    const dbCtx = createDatabase(':memory:');
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          workbench: {
            url: oidcUrl,
            audience,
            allowInsecureLocalhost: true,
          },
          applicationId,
          dbContext: dbCtx,
        }),
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    try {
      const users = moduleRef.get(UserService);
      const templates = moduleRef.get(TemplateService);
      const attachmentService = moduleRef.get(AttachmentService);
      const settings = moduleRef.get(SettingsService);

      const admin = users.upsertLocalUser({
        id: 'u_admin',
        workbenchUserId: '1000',
        displayName: '系统管理员',
        role: 'admin',
      });
      const requester = users.upsertLocalUser({
        id: 'u_req',
        workbenchUserId: '1001',
        displayName: '发起人',
        role: 'member',
      });
      const approver = users.upsertLocalUser({
        id: 'u_app',
        workbenchUserId: '1002',
        displayName: '审批人',
        role: 'member',
      });

      const tpl = templates.saveDraft(admin.role, {
        code: 'track6_cross_module',
        name: '全链路验收模板',
        formSchema: {
          type: 'object',
          required: ['title', 'amount'],
          properties: {
            title: { type: 'string', title: '标题' },
            amount: { type: 'number', title: '金额' },
            needFinance: { type: 'string', title: '需要财务复核' },
            files: { type: 'array', title: '附件', items: { type: 'object' } },
          },
          'x-oa': {
            rules: [
              {
                id: 'r_finance',
                name: '高额标记',
                enabled: true,
                condition: {
                  combinator: 'and',
                  rules: [{ field: 'amount', operator: 'gte', value: 5000 }],
                },
                actions: [
                  { type: 'setValue', targetFields: ['needFinance'], value: 'yes' },
                ],
              },
            ],
          },
        },
        uiSchema: {},
        flowDefinition: {
          schemaVersion: 2,
          nodes: [
            { id: 'start_1', kind: 'start', data: { title: '发起' } },
            {
              id: 'stage_1',
              kind: 'approval',
              data: {
                title: '主管审批',
                assigneeType: 'users',
                assigneeIds: [approver.id],
                mode: 'any',
                timeoutHours: 6,
                returnPolicy: 'return_to_previous',
                actionPermissions: {
                  approve: true,
                  reject: true,
                  transfer: false,
                  comment: true,
                },
              },
            },
            {
              id: 'stage_2',
              kind: 'approval',
              data: {
                title: '管理员复核',
                assigneeType: 'users',
                assigneeIds: [admin.id],
                mode: 'any',
                returnPolicy: 'return_to_previous',
                actionPermissions: {
                  approve: true,
                  reject: true,
                  transfer: false,
                  comment: true,
                },
              },
            },
            { id: 'end_1', kind: 'end', data: { title: '结束' } },
          ],
        },
      });
      await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

      const server = app.getHttpServer();

      // 1. Upload attachment
      const uploadedFile = attachmentService.saveUploadedFile(requester.id, {
        originalname: 'contract.csv',
        mimetype: 'text/csv',
        size: 14,
        buffer: Buffer.from('contract,10000'),
      });

      // 2. Agent creates approval -> linkage rule executes & attachment links
      const createToken = signActionToken(
        requester.workbenchUserId,
        'oa.approval.create',
        'POST',
        'oa:write',
      );
      const createdRes = await request(server)
        .post('/api/actions/approvals')
        .set('x-workbench-gateway-actor', createToken)
        .send({
          templateId: tpl.id,
          formData: {
            title: 'Agent 跨模块验收单',
            amount: 8000,
            files: [uploadedFile],
          },
        })
        .expect(201);

      const instanceId = createdRes.body.instance.id as string;
      const taskId = createdRes.body.tasks[0].id as string;
      expect(createdRes.body.instance.formData.needFinance).toBe('yes');
      expect(createdRes.body.tasks[0].dueAt).toBeTruthy();

      const linkedAttach = dbCtx.db
        .select()
        .from(attachments)
        .where(eq(attachments.id, uploadedFile.id))
        .get();
      expect(linkedAttach?.instanceId).toBe(instanceId);

      // 3. Agent transfer blocked when actionPermissions.transfer === false
      const transferToken = signActionToken(
        approver.workbenchUserId,
        'oa.approval.transfer',
        'POST',
        'oa:write',
      );
      await request(server)
        .post(`/api/actions/approvals/${instanceId}/transfer`)
        .set('x-workbench-gateway-actor', transferToken)
        .send({ taskId, targetUserId: admin.id })
        .expect(403);

      // 4. Agent comments -> approver receives comment notification
      const commentToken = signActionToken(
        requester.workbenchUserId,
        'oa.approval.comment',
        'POST',
        'oa:write',
      );
      await request(server)
        .post(`/api/actions/approvals/${instanceId}/comments`)
        .set('x-workbench-gateway-actor', commentToken)
        .send({ content: 'Agent 协同备注' })
        .expect(201);

      const commentNotifs = dbCtx.db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, approver.id),
            eq(notifications.type, 'comment'),
          ),
        )
        .all();
      expect(commentNotifs).toHaveLength(1);

      // 4b. Agent 执行类动作：催办、退回（版本 + 重开范围确认）与批量同意
      const created2 = await request(server)
        .post('/api/actions/approvals')
        .set('x-workbench-gateway-actor', createToken)
        .send({
          templateId: tpl.id,
          formData: { title: 'Agent 执行能力验收', amount: 8000 },
        })
        .expect(201);
      const instance2Id = created2.body.instance.id as string;
      const task2Id = created2.body.tasks[0].id as string;

      const remindToken = signActionToken(
        requester.workbenchUserId,
        'oa.approval.remind',
        'POST',
        'oa:write',
      );
      await request(server)
        .post(`/api/actions/approvals/${instance2Id}/remind`)
        .set('x-workbench-gateway-actor', remindToken)
        .expect(201);
      const reminderNotifs = dbCtx.db
        .select()
        .from(notifications)
        .where(
          and(eq(notifications.userId, approver.id), eq(notifications.type, 'reminder')),
        )
        .all();
      expect(reminderNotifs).toHaveLength(1);

      const decideToken = signActionToken(
        approver.workbenchUserId,
        'oa.approval.decide',
        'POST',
        'oa:write',
      );
      await request(server)
        .post(`/api/actions/approvals/${instance2Id}/decide`)
        .set('x-workbench-gateway-actor', decideToken)
        .send({ taskId: task2Id, decision: 'approved', comment: '一级同意' })
        .expect(201);

      const detailToken = signActionToken(
        admin.workbenchUserId,
        'oa.approval.get',
        'GET',
        'oa:read',
      );
      const detailRes = await request(server)
        .get(`/api/actions/approvals/${instance2Id}`)
        .set('x-workbench-gateway-actor', detailToken)
        .expect(200);
      const currentTask = (detailRes.body.tasks as Array<{ id: string; status: string }>).find(
        (task) => task.status === 'pending',
      )!;
      const returnCandidate = detailRes.body.returnCandidates[0] as {
        reopenedStages: Array<{ stageId: string }>;
      };
      const reopenedStageIds = returnCandidate.reopenedStages.map(
        (stage) => stage.stageId,
      );
      const returnToken = signActionToken(
        admin.workbenchUserId,
        'oa.approval.return',
        'POST',
        'oa:write',
      );
      await request(server)
        .post(`/api/actions/approvals/${instance2Id}/return`)
        .set('x-workbench-gateway-actor', returnToken)
        .send({
          taskId: currentTask.id,
          expectedLockVersion: detailRes.body.instance.lockVersion + 1,
          expectedReopenedStageIds: reopenedStageIds,
          comment: '范围已过期',
        })
        .expect(409);
      const returned = await request(server)
        .post(`/api/actions/approvals/${instance2Id}/return`)
        .set('x-workbench-gateway-actor', returnToken)
        .send({
          taskId: currentTask.id,
          expectedLockVersion: detailRes.body.instance.lockVersion,
          expectedReopenedStageIds: reopenedStageIds,
          comment: '退回补充材料',
        })
        .expect(201);
      expect(returned.body.instance.status).toBe('pending');

      const created3 = await request(server)
        .post('/api/actions/approvals')
        .set('x-workbench-gateway-actor', createToken)
        .send({
          templateId: tpl.id,
          formData: { title: 'Agent 批量同意验收', amount: 8000 },
        })
        .expect(201);
      const batchToken = signActionToken(
        approver.workbenchUserId,
        'oa.approval.batch-approve',
        'POST',
        'oa:write',
      );
      const batchResult = await request(server)
        .post('/api/actions/approvals/batch-approve')
        .set('x-workbench-gateway-actor', batchToken)
        .send({
          items: [
            {
              instanceId: created3.body.instance.id as string,
              taskId: created3.body.tasks[0].id as string,
            },
          ],
          comment: '批量同意',
        })
        .expect(201);
      expect(batchResult.body.results[0].ok).toBe(true);

      // 5. Settings allowWithdraw=false blocks Agent withdraw; restoring true allows it
      settings.updateCategory(admin.id, 'approval', { allowWithdraw: false });
      const withdrawToken = signActionToken(
        requester.workbenchUserId,
        'oa.approval.withdraw',
        'POST',
        'oa:write',
      );
      await request(server)
        .post(`/api/actions/approvals/${instanceId}/withdraw`)
        .set('x-workbench-gateway-actor', withdrawToken)
        .send({ reason: '测试撤回拦截' })
        .expect(403);

      settings.updateCategory(admin.id, 'approval', { allowWithdraw: true });
      const withdrawn = await request(server)
        .post(`/api/actions/approvals/${instanceId}/withdraw`)
        .set('x-workbench-gateway-actor', withdrawToken)
        .send({ reason: '确认撤回' })
        .expect(201);
      expect(withdrawn.body.instance.status).toBe('withdrawn');
    } finally {
      await app.close();
    }
  });
});
