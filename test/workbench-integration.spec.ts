import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateManifest } from '../scripts/build-app-zip.mjs';
import { AppModule } from '../src/app.module.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { buildOaOpenApiContract } from '../src/workbench/contract.js';
import { UserService } from '../src/workbench/user.service.js';

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

describe('Workbench Integration, Zod 400 Filter & OpenAPI Contract', () => {
  let oidcServer: http.Server;
  let oidcUrl: string;
  let privateKeyPem: string;
  let jwk: Record<string, unknown>;
  const kid = 'wb-int-key';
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

  function signBrowserToken(workbenchUserId: string, name: string): string {
    return signJwt(
      'wb-gateway-user+jwt',
      {
        aud: `urn:workbench:gateway:${applicationId}`,
        sub: workbenchUserId,
        name,
        preferred_username: `user_${workbenchUserId}`,
        purpose: 'workbench_gateway_user',
      },
      30,
    );
  }

  function signActionToken(
    workbenchUserId: string,
    action: string,
    method: string,
    scope: string,
    identityMode: 'user_delegated' | 'application' = 'user_delegated',
  ): string {
    return signJwt(
      'wb-gateway-actor+jwt',
      {
        aud: audience,
        sub: workbenchUserId,
        client_id: 'workbench-client-1',
        application_id: applicationId,
        app_code: 'workbench-agent',
        identity_mode: identityMode,
        action,
        method,
        scope,
        name: workbenchUserId,
      },
      25,
    );
  }

  beforeAll(async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };

    oidcServer = http.createServer((req, res) => {
      if (req.url === '/.well-known/openid-configuration') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            issuer: oidcUrl,
            jwks_uri: `${oidcUrl}/.well-known/jwks.json`,
          }),
        );
        return;
      }
      if (req.url === '/.well-known/jwks.json') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: [jwk] }));
        return;
      }
      res.writeHead(404);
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

  it('verifies users.sync, 401/403, Zod 400, OpenAPI contract & manifest alignment, and Web+Agent E2E', async () => {
    const dbCtx = createDatabase(':memory:');
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          workbench: { url: oidcUrl, audience, allowInsecureLocalhost: true },
          applicationId,
          dbContext: dbCtx,
        }),
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();
    const server = app.getHttpServer();

    const userSvc = moduleRef.get(UserService);
    const templates = moduleRef.get(TemplateService);
    const registry = moduleRef.get(WorkbenchRegistry);

    // Contract & manifest consistency
    const contract = buildOaOpenApiContract(registry);
    const manifest = validateManifest();
    expect(Object.keys(contract.paths)).toHaveLength(8);
    expect(manifest.actions).toHaveLength(8);
    expect(contract['x-workbench-scopes'].map((s) => s.code).sort()).toEqual([
      'oa:read',
      'oa:write',
      'users.sync',
    ]);
    expect(registry.getManifest().apis).toContainEqual(
      expect.objectContaining({
        id: 'users.sync',
        method: 'PUT',
        path: '/integration/users/{workbenchUserId}',
        scopes: ['users.sync'],
        identities: ['application'],
      }),
    );

    const admin = userSvc.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: '1000',
      displayName: 'Admin',
      role: 'admin',
    });
    const mgr = userSvc.upsertLocalUser({
      id: 'u_mgr',
      workbenchUserId: '1002',
      displayName: '张经理',
    });

    const tpl = templates.saveDraft(admin.role, {
      code: 'expense_e2e',
      name: '费用报销',
      formSchema: {
        type: 'object',
        required: ['title', 'amount'],
        properties: {
          title: { type: 'string', minLength: 1 },
          amount: { type: 'number', minimum: 0 },
        },
      },
      flowDefinition: {
        stages: [{ id: 'stage_mgr', name: '主管审批', mode: 'any', assigneeIds: [mgr.id] }],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id);

    // users.sync
    const syncToken = signActionToken(
      applicationId,
      'users.sync',
      'PUT',
      'users.sync',
      'application',
    );
    await request(server)
      .put('/integration/users/1001')
      .set('x-workbench-gateway-actor', syncToken)
      .send({
        active: true,
        version: '3',
        profile: { displayName: '李四', email: 'lisi@example.com' },
      })
      .expect(204);

    await request(server)
      .put('/integration/users/1001')
      .set('x-workbench-gateway-actor', syncToken)
      .send({ active: true, version: {} })
      .expect(400);

    // 401 & 403
    await request(server).get('/api/approvals').expect(401);
    await request(server)
      .get('/api/actions/approvals')
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1002', 'oa.approval.list', 'GET', 'wrong:scope'),
      )
      .expect(403);

    // Zod 400 mapping on invalid body
    const empJwt = signBrowserToken('1001', '李四');
    const session = await request(server)
      .get('/api/me/session')
      .set('x-workbench-user-assertion', empJwt)
      .set('x-workbench-user-id', '1001')
      .set('x-workbench-identity-mode', 'user')
      .expect(200);
    expect(session.headers['cache-control']).toBe('no-store, private');
    expect(session.body.user.workbenchUserId).toBe('1001');
    expect(session.body.user.email).toBe('lisi@example.com');
    expect(session.body.user.managerDisplayName).toBeNull();
    expect(session.body.user.userGroupNames).toEqual([]);
    expect(session.body.devMode).toBe(false);
    expect(session.body.logoutUrl).toBe('/_wb/logout');

    const contextToken = (userId: string) =>
      signJwt('wb-user-context+jwt', {
        aud: audience,
        sub: userId,
        sid: `session-${userId}`,
      });
    await request(server)
      .get('/api/me/session')
      .set('x-workbench-user-assertion', empJwt)
      .set('x-workbench-request-context', contextToken('1002'))
      .expect(401);

    await request(server)
      .post('/api/admin/users/sync')
      .set('x-workbench-user-assertion', signBrowserToken('1000', '管理员'))
      .set('x-workbench-user-id', '1000')
      .set('x-workbench-identity-mode', 'user')
      .expect(501);
    const badRes = await request(server)
      .post('/api/approvals')
      .set('x-workbench-user-assertion', empJwt)
      .set('x-workbench-user-id', '1001')
      .set('x-workbench-identity-mode', 'user')
      .send({ templateId: '' })
      .expect(400);
    expect(badRes.body.errors).toBeDefined();

    // Web creates -> Agent lists, comments, approves -> Web reads detail (no bpmnStateJson)
    const createRes = await request(server)
      .post('/api/approvals')
      .set('x-workbench-user-assertion', empJwt)
      .set('x-workbench-user-id', '1001')
      .set('x-workbench-identity-mode', 'user')
      .set('idempotency-key', 'web-idem-1')
      .send({ templateId: tpl.id, formData: { title: '机票报销', amount: 1500 } })
      .expect(201);

    const instanceId = createRes.body.instance.id as string;
    expect('bpmnStateJson' in createRes.body.instance).toBe(false);

    const listRes = await request(server)
      .get('/api/actions/approvals?scope=todo')
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1002', 'oa.approval.list', 'GET', 'oa:read'),
      )
      .expect(200);
    expect(listRes.body.items).toHaveLength(1);
    const taskId = listRes.body.todoTasks[0].id as string;

    await request(server)
      .post(`/api/actions/approvals/${instanceId}/comments`)
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1002', 'oa.approval.comment', 'POST', 'oa:write'),
      )
      .send({ content: '金额无误' })
      .expect(201);

    const decideRes = await request(server)
      .post(`/api/actions/approvals/${instanceId}/decide`)
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1002', 'oa.approval.decide', 'POST', 'oa:write'),
      )
      .send({ taskId, decision: 'approved', comment: '同意' })
      .expect(201);
    expect(decideRes.body.instance.status).toBe('approved');
    expect(decideRes.body.comments).toHaveLength(1);

    await request(server)
      .put('/integration/users/1001')
      .set('x-workbench-gateway-actor', syncToken)
      .send({ active: false, version: '4' })
      .expect(204);
    await request(server)
      .get('/api/approvals')
      .set('x-workbench-user-assertion', empJwt)
      .set('x-workbench-user-id', '1001')
      .set('x-workbench-identity-mode', 'user')
      .expect(403);

    await app.close();
    dbCtx.sqlite.close();
  });
});
