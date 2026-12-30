import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Ajv } from 'ajv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateManifest, validateContractManifest } from '../scripts/build-app-zip.mjs';
import { AppModule } from '../src/app.module.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { UserAdminService } from '../src/users/user-admin.service.js';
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
    claims: Record<string, unknown> = {},
    ttl = 25,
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
        ...claims,
      },
      ttl,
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

  it('denies every registered delegated Action before business side effects on bad identity, scope, audience, expiry and inactive accounts', async () => {
    const dbCtx = createDatabase(':memory:');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register({ workbench: { url: oidcUrl, audience, allowInsecureLocalhost: true }, applicationId, dbContext: dbCtx })],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    try {
      const users = moduleRef.get(UserService);
      const registry = moduleRef.get(WorkbenchRegistry);
      const member = users.upsertLocalUser({ id: 'matrix-member', workbenchUserId: '9901', displayName: 'Matrix member', role: 'member' });
      const admin = users.upsertLocalUser({ id: 'matrix-admin', workbenchUserId: '9902', displayName: 'Matrix admin', role: 'admin' });
      const disabled = users.upsertLocalUser({ id: 'matrix-disabled', workbenchUserId: '9903', displayName: 'Matrix disabled', role: 'admin' });
      dbCtx.sqlite.prepare('UPDATE users SET is_active=0 WHERE id=?').run(disabled.id);
      const platformDisabled = users.upsertLocalUser({ id: 'matrix-platform-disabled', workbenchUserId: '9904', displayName: 'Matrix platform disabled', role: 'admin' });
      dbCtx.sqlite.prepare('UPDATE users SET platform_active=0 WHERE id=?').run(platformDisabled.id);
      const snapshot = () => dbCtx.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
        .map(row => {
          const name = (row as { name: string }).name;
          if (!/^[a-zA-Z0-9_]+$/.test(name)) throw new Error('Unexpected table name');
          return [name, dbCtx.sqlite.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()];
        });
      const before = snapshot();
      const apis = registry.getManifest().apis.filter(api => api.id !== 'users.sync');
      expect(apis.length).toBeGreaterThan(30);
      for (const api of apis) {
        const route = api.path.replace(/\{[^}]+\}/g, 'matrix-missing-id');
        const method = api.method.toLowerCase() as 'get' | 'post';
        const scope = api.scopes[0];
        const invoke = (token?: string) => {
          const req = request(app.getHttpServer())[method](route);
          if (token) req.set('x-workbench-gateway-actor', token);
          if (method === 'post') req.send(api.id === 'oa.preferences.update'
            ? { expectedDigest: '0'.repeat(64), patch: { defaultWorkbench: 'todo' } } : {});
          return req;
        };
        const probes: Array<[string, string | undefined, number]> = [
          ['unsigned', undefined, 401],
          ['wrong scope', signActionToken(admin.workbenchUserId, api.id, api.method, 'matrix:invalid'), 403],
          ['wrong audience', signActionToken(admin.workbenchUserId, api.id, api.method, scope, 'user_delegated', { aud: 'wrong' }), 401],
          ['expired', signActionToken(admin.workbenchUserId, api.id, api.method, scope, 'user_delegated', {}, -600), 401],
          ['application identity', signActionToken(applicationId, api.id, api.method, scope, 'application'), 403],
          ['local disabled', signActionToken(disabled.workbenchUserId, api.id, api.method, scope), 403],
          ['platform disabled', signActionToken(platformDisabled.workbenchUserId, api.id, api.method, scope), 403],
        ];
        if (/^oa:(analytics|audit|settings|system|org:admin):/.test(scope) ||
            /^oa:template:(design|publish)$/.test(scope) || api.id === 'oa.template.versions') {
          probes.push(['member with admin scope', signActionToken(member.workbenchUserId, api.id, api.method, scope), 403]);
        }
        for (const [label, token, status] of probes) {
          const res = await invoke(token);
          expect(res.status, api.id + ' / ' + label).toBe(status);
        }
      }
      expect(snapshot()).toEqual(before);
    } finally {
      await app.close();
      dbCtx.sqlite.close();
    }
  }, 60000);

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
    const validatedManifest = validateContractManifest(contract);
    const registeredBusinessActions = registry
      .getManifest()
      .apis.filter((api) => api.id !== 'users.sync')
      .map((api) => api.id)
      .sort();
    const contractActions = Object.values(contract.paths)
      .flatMap((methods) => Object.values(methods))
      .filter((operation) => operation['x-workbench-action'] !== 'users.sync')
      .map((operation) => operation['x-workbench-action'])
      .sort();
    expect(validatedManifest.actions.map((action) => action.key).sort()).toEqual(
      registeredBusinessActions,
    );
    expect(manifest.actions.map((action) => action.key).sort()).toEqual(contractActions);
    const totalContractOperations = Object.values(contract.paths)
      .flatMap((methods) => Object.keys(methods))
      .filter((method) =>
        ['get', 'post', 'put', 'patch', 'delete'].includes(method),
      ).length;
    expect(totalContractOperations).toBe(registeredBusinessActions.length + 1);

    const legacyActions = [
      ['oa.template.list', 'GET', '/api/actions/approvals/templates', 'oa:read'],
      ['oa.approval.list', 'GET', '/api/actions/approvals', 'oa:read'],
      ['oa.approval.get', 'GET', '/api/actions/approvals/{id}', 'oa:read'],
      ['oa.approval.create', 'POST', '/api/actions/approvals', 'oa:write'],
      ['oa.approval.decide', 'POST', '/api/actions/approvals/{id}/decide', 'oa:write'],
      [
        'oa.approval.transfer',
        'POST',
        '/api/actions/approvals/{id}/transfer',
        'oa:write',
      ],
      [
        'oa.approval.withdraw',
        'POST',
        '/api/actions/approvals/{id}/withdraw',
        'oa:write',
      ],
      ['oa.approval.comment', 'POST', '/api/actions/approvals/{id}/comments', 'oa:write'],
    ] as const;
    for (const [id, method, route, scope] of legacyActions) {
      const action = manifest.actions.find((item) => item.key === id);
      const operation = contract.paths[route]?.[method.toLowerCase()];
      expect(action).toMatchObject({
        key: id,
        method,
        identityMode: 'user_delegated',
        requiredScopes: [scope],
      });
      expect(operation).toMatchObject({
        'x-workbench-action': id,
        'x-workbench-required-scopes': [scope],
        'x-workbench-identity-modes': ['user_delegated'],
      });
    }
    expect(contract['x-workbench-scopes'].map((s) => s.code).sort()).toEqual([
      'oa:analytics:read',
      'oa:audit:read',
      'oa:org:admin:read',
      'oa:org:admin:role',
      'oa:org:admin:status',
      'oa:org:admin:write',
      'oa:org:read',
      'oa:read',
      'oa:settings:read',
      'oa:settings:write',
      'oa:system:read',
      'oa:template:design',
      'oa:template:publish',
      'oa:template:read',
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
        stages: [
          { id: 'stage_mgr', name: '主管审批', mode: 'any', assigneeIds: [mgr.id] },
        ],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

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

    // 本地签名协议测试，不代表真实 Workbench OAuth/网关已联通。
    for (const [claims, ttl, expected] of [
      [{ aud: 'other-api' }, 25, 401],
      [{ iss: 'https://wrong-issuer.invalid' }, 25, 401],
      [{}, -600, 401],
      [{ action: 'oa.approval.create' }, 25, 401],
      [{ method: 'POST' }, 25, 401],
    ] as const) {
      await request(server)
        .get('/api/actions/approvals')
        .set(
          'x-workbench-gateway-actor',
          signActionToken(
            '1002',
            'oa.approval.list',
            'GET',
            'oa:read',
            'user_delegated',
            claims,
            ttl,
          ),
        )
        .expect(expected);
    }
    await request(server)
      .get('/api/actions/approvals')
      .set(
        'x-workbench-gateway-actor',
        signActionToken(
          applicationId,
          'oa.approval.list',
          'GET',
          'oa:read',
          'application',
        ),
      )
      .expect(403);
    await request(server)
      .get('/api/me')
      .set('x-workbench-user-assertion', signBrowserToken('1001', '李四'))
      .set('x-workbench-user-id', '1002')
      .set('x-workbench-identity-mode', 'user')
      .expect(401);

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

    // 本人上下文只消费真实会话/偏好服务；不接受可替换执行者的参数。
    const contextRequest = (userId: string, scope = 'oa:read') =>
      request(server)
        .get('/api/actions/personal/context')
        .set(
          'x-workbench-gateway-actor',
          signActionToken(userId, 'oa.context.get', 'GET', scope),
        );
    await request(server).get('/api/actions/personal/context').expect(401);
    await contextRequest('1001', 'oa:write').expect(403);
    await request(server)
      .get('/api/actions/personal/context')
      .set(
        'x-workbench-gateway-actor',
        signActionToken(applicationId, 'oa.context.get', 'GET', 'oa:read', 'application'),
      )
      .expect(403);
    await contextRequest('1001').query({ userId: '1002' }).expect(400);
    const myContext = await contextRequest('1001').expect(200);
    expect(myContext.headers['cache-control']).toBe('no-store, private');
    expect(myContext.body.user).toEqual(session.body.user);
    expect(myContext.body.user).not.toHaveProperty('avatarUrl');
    const contextResponseSchema =
      contract.paths['/api/actions/personal/context'].get.responses['200'].content[
        'application/json'
      ].schema;
    const validateContext = new Ajv({ strict: false }).compile(contextResponseSchema);
    expect(validateContext(myContext.body), JSON.stringify(validateContext.errors)).toBe(
      true,
    );
    const customPreferences = {
      notifications: { task: false, result: true, cc: false, reminder: true },
      commonComments: ['本人意见'],
      defaultWorkbench: 'initiated',
      favoriteTemplateIds: [tpl.id],
    };
    await request(server)
      .put('/api/me/preferences')
      .set('If-Match', '"' + myContext.body.preferencesDigest + '"')
      .set('x-workbench-user-assertion', empJwt)
      .set('x-workbench-user-id', '1001')
      .set('x-workbench-identity-mode', 'user')
      .send(customPreferences)
      .expect(200);
    expect((await contextRequest('1001').expect(200)).body.preferences).toEqual(
      customPreferences,
    );
    const preferencesRequest = (userId: string, scope = 'oa:write') =>
      request(server)
        .post('/api/actions/personal/preferences/update')
        .set('x-workbench-gateway-actor', signActionToken(userId, 'oa.preferences.update', 'POST', scope));
    const beforePatch = (await contextRequest('1001').expect(200)).body.preferencesDigest as string;
    const patchInput = { expectedDigest: beforePatch, patch: { notifications: { reminder: false } } };
    await request(server).post('/api/actions/personal/preferences/update').send(patchInput).expect(401);
    await preferencesRequest('1001', 'oa:read').send(patchInput).expect(403);
    await preferencesRequest('1001').send({ ...patchInput, userId: '1002' }).expect(400);
    await preferencesRequest('1001').send({ ...patchInput, patch: {} }).expect(400);
    await preferencesRequest('1001').send({ ...patchInput, patch: { favoriteTemplateIds: ['unknown-template'] } }).expect(403);
    await preferencesRequest('1002').send(patchInput).expect(409);
    const patched = await preferencesRequest('1001').send(patchInput).expect(200);
    expect(patched.body.preferences).toEqual({
      ...customPreferences,
      notifications: { ...customPreferences.notifications, reminder: false },
    });
    await preferencesRequest('1001').send(patchInput).expect(409);
    expect((await contextRequest('1001').expect(200)).body.preferences).toEqual(patched.body.preferences);
    const webPatch = (method: 'patch' | 'put') => request(server)[method]('/api/me/preferences')
      .set('x-workbench-user-assertion', empJwt)
      .set('x-workbench-user-id', '1001')
      .set('x-workbench-identity-mode', 'user');
    await webPatch('put').send(customPreferences).expect(428);
    await webPatch('put').set('If-Match', '"' + beforePatch + '"').send(customPreferences).expect(409);
    await webPatch('patch').send({ expectedDigest: beforePatch, patch: { defaultWorkbench: 'all' } }).expect(409);
    const webSaved = await webPatch('patch').send({ expectedDigest: patched.body.preferencesDigest, patch: { defaultWorkbench: 'all' } }).expect(200);
    expect(webSaved.body.preferences.notifications.reminder).toBe(false);
    expect(webSaved.body.preferences.favoriteTemplateIds).toEqual(customPreferences.favoriteTemplateIds);
    await preferencesRequest('1001').send({ expectedDigest: patched.body.preferencesDigest, patch: { defaultWorkbench: 'todo' } }).expect(409);
    expect((await contextRequest('1001').expect(200)).body.preferences).toEqual(webSaved.body.preferences);
    const otherContext = await contextRequest('1002').expect(200);
    expect(otherContext.body.user.workbenchUserId).toBe('1002');
    expect(otherContext.body.preferences.commonComments).not.toContain('本人意见');
    dbCtx.sqlite.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(mgr.id);
    try {
      await contextRequest('1002').expect(403);
      await preferencesRequest('1002').send(patchInput).expect(403);
    } finally {
      dbCtx.sqlite.prepare('UPDATE users SET is_active = 1 WHERE id = ?').run(mgr.id);
    }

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

    const retry = await request(server)
      .post('/api/actions/approvals')
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1001', 'oa.approval.create', 'POST', 'oa:write'),
      )
      .send({
        templateId: tpl.id,
        formData: { title: '机票报销', amount: 1500 },
        idempotencyKey: 'web-idem-1',
      })
      .expect(201);
    expect(retry.body.instance.id).toBe(createRes.body.instance.id);
    await request(server)
      .post('/api/actions/approvals')
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1001', 'oa.approval.create', 'POST', 'oa:write'),
      )
      .send({
        templateId: tpl.id,
        formData: { title: '不同内容', amount: 1 },
        idempotencyKey: 'web-idem-1',
      })
      .expect(409);
    await request(server)
      .post('/api/actions/approvals')
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1001', 'oa.approval.create', 'POST', 'oa:write'),
      )
      .send({
        templateId: tpl.id,
        formData: { title: '机票报销', amount: 1500 },
        selectedApprovers: { stage_mgr: ['u_mgr'] },
        idempotencyKey: 'web-idem-1',
      })
      .expect(409);
    userSvc.ensureByWorkbenchId('1004', '隔离用户');
    await request(server)
      .get(`/api/actions/approvals/${createRes.body.instance.id}`)
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1004', 'oa.approval.get', 'GET', 'oa:read'),
      )
      .expect(403);

    const validator = new Ajv({ strict: false });
    const detailResponseSchema =
      contract.paths['/api/actions/approvals'].post.responses['201'].content[
        'application/json'
      ].schema;
    const validateDetail = validator.compile(detailResponseSchema);
    expect(validateDetail(createRes.body), JSON.stringify(validateDetail.errors)).toBe(
      true,
    );
    const analyticsQuery = (wb: string, scope = 'oa:analytics:read') => request(server)
      .post('/api/actions/analytics/query')
      .set('x-workbench-gateway-actor', signActionToken(wb, 'oa.analytics.query', 'POST', scope));
    const statsRange = {
      from: new Date(Date.now() - 86400000).toISOString(),
      to: new Date(Date.now() + 86400000).toISOString(),
      templateId: tpl.id,
    };
    await analyticsQuery('1001').send(statsRange).expect(403);
    await analyticsQuery('1000', 'oa:read').send(statsRange).expect(403);
    await analyticsQuery('1000').send({ ...statsRange, from: '2000-01-01T00:00:00.000Z' }).expect(400);
    const stats = await analyticsQuery('1000').send(statsRange).expect(200);
    expect(stats.body.overview.total).toBe(1);
    expect(stats.body.period.cohort).toBe('instance_created_at');

    const systemGet = (wb: string, endpoint: string, id: string, scope: string) => request(server)
      .get('/api/actions/system/' + endpoint)
      .set('x-workbench-gateway-actor', signActionToken(wb, id, 'GET', scope));
    const systemUpdate = (wb: string, scope = 'oa:settings:write') => request(server)
      .post('/api/actions/system/settings/update')
      .set('x-workbench-gateway-actor', signActionToken(wb, 'oa.settings.update', 'POST', scope));
    await systemGet('1001', 'settings', 'oa.settings.get', 'oa:settings:read').expect(403);
    await systemGet('1000', 'settings', 'oa.settings.get', 'oa:read').expect(403);
    const config = await systemGet('1000', 'settings', 'oa.settings.get', 'oa:settings:read').expect(200);
    expect(config.body.settings.general.appName).toBeDefined();
    await systemUpdate('1000').send({ mode: 'plan', category: 'security', patch: { auditRetentionDays: 7 } }).expect(400);
    await systemUpdate('1001').send({ mode: 'plan', category: 'general', patch: { appName: 'Agent确认测试' } }).expect(403);
    const plan = await systemUpdate('1000').send({ mode: 'plan', category: 'general', patch: { appName: 'Agent确认测试' } }).expect(200);
    const change = { mode: 'confirm', category: 'general', patch: plan.body.patch, expectedDigest: plan.body.expectedDigest, confirmedChangeDigest: plan.body.changeDigest };
    await systemUpdate('1000').send({ ...change, patch: { appName: '被篡改' } }).expect(409);
    const confirmed = await systemUpdate('1000').send(change).expect(200);
    expect(confirmed.body.settings.general.appName).toBe('Agent确认测试');
    await systemUpdate('1000').send(change).expect(409);
    const status = await systemGet('1000', 'status', 'oa.system.status', 'oa:system:read').expect(200);
    expect(status.body.platformConnectivity).toBe('not_checked');
    expect(status.body).not.toHaveProperty('workbench');

    const accountSearch = (wb: string, scope = 'oa:org:admin:read') => request(server)
      .post('/api/actions/account-admin/search')
      .set('x-workbench-gateway-actor', signActionToken(wb, 'oa.admin.user.search', 'POST', scope));
    await accountSearch('1001').send({}).expect(403);
    await accountSearch('1000', 'oa:org:read').send({}).expect(403);
    const accounts = await accountSearch('1000').send({ limit: 1 }).expect(200);
    expect(accounts.body.items).toHaveLength(1);
    expect(accounts.body.items[0]).not.toHaveProperty('email');

    const section = await request(server).post('/api/actions/approvals/read')
      .set('x-workbench-gateway-actor', signActionToken('1001', 'oa.approval.read', 'POST', 'oa:read'))
      .send({ instanceId: createRes.body.instance.id, section: 'summary' }).expect(200);
    expect(section.body.items).toHaveLength(1);
    expect(section.body).not.toHaveProperty('auditLogs');
    const instanceId = createRes.body.instance.id as string;
    expect('bpmnStateJson' in createRes.body.instance).toBe(false);

    const attachmentSearch = (wb: string, scope = 'oa:read') => request(server)
      .post('/api/actions/approvals/attachments/search')
      .set('x-workbench-gateway-actor', signActionToken(wb, 'oa.attachment.search', 'POST', scope));
    await attachmentSearch('1001', 'oa:write').send({}).expect(403);
    await attachmentSearch('1001').send({ userId: '1002' }).expect(400);
    expect((await attachmentSearch('1001').send({ instanceId: createRes.body.instance.id }).expect(200)).body.total).toBe(0);

    const notificationSearch = (wb: string, scope = 'oa:read') => request(server)
      .post('/api/actions/approvals/notifications/search')
      .set('x-workbench-gateway-actor', signActionToken(wb, 'oa.notification.search', 'POST', scope));
    const notificationMark = (wb: string, scope = 'oa:write') => request(server)
      .post('/api/actions/approvals/notifications/mark-read')
      .set('x-workbench-gateway-actor', signActionToken(wb, 'oa.notification.mark-read', 'POST', scope));
    const memberMessages = await notificationSearch('1002').send({ unreadOnly: true }).expect(200);
    const messageId = memberMessages.body.items[0].id as string;
    expect(memberMessages.body.items[0]).not.toHaveProperty('userId');
    expect((await notificationSearch('1004').send({}).expect(200)).body.total).toBe(0);
    await notificationSearch('1002', 'oa:write').send({}).expect(403);
    await notificationMark('1002', 'oa:read').send({ ids: [messageId] }).expect(403);
    await notificationMark('1004').send({ ids: [messageId] }).expect(404);
    await notificationMark('1002').send({ all: true, ids: [messageId] }).expect(400);
    expect((await notificationMark('1002').send({ ids: [messageId] }).expect(200)).body.updatedCount).toBe(1);
    expect((await notificationMark('1002').send({ ids: [messageId] }).expect(200)).body.updatedCount).toBe(0);

    const predicted = await request(server).post('/api/actions/approvals/preview')
      .set('x-workbench-gateway-actor', signActionToken('1001', 'oa.approval.preview', 'POST', 'oa:read'))
      .send({ templateId: tpl.id, formData: { title: '预测', amount: 1500 } }).expect(200);
    expect(predicted.body.assumption).toBe('all_approved');
    expect(predicted.body.stages).toBeDefined();

    const listRes = await request(server)
      .get('/api/actions/approvals?scope=todo')
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1002', 'oa.approval.list', 'GET', 'oa:read'),
      )
      .expect(200);
    const listResponseSchema =
      contract.paths['/api/actions/approvals'].get.responses['200'].content[
        'application/json'
      ].schema;
    const validateList = validator.compile(listResponseSchema);
    expect(validateList(listRes.body), JSON.stringify(validateList.errors)).toBe(true);
    expect(listRes.body.items).toHaveLength(1);
    const bodyPriorityRes = await request(server)
      .post('/api/actions/approvals')
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1001', 'oa.approval.create', 'POST', 'oa:write'),
      )
      .set('idempotency-key', 'header-key-1')
      .send({
        templateId: tpl.id,
        formData: { title: '正文幂等键优先', amount: 880 },
        idempotencyKey: 'body-key-priority',
      })
      .expect(201);
    const bodyPriorityRetry = await request(server)
      .post('/api/actions/approvals')
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1001', 'oa.approval.create', 'POST', 'oa:write'),
      )
      .set('idempotency-key', 'header-key-2')
      .send({
        templateId: tpl.id,
        formData: { title: '正文幂等键优先', amount: 880 },
        idempotencyKey: 'body-key-priority',
      })
      .expect(201);
    expect(bodyPriorityRetry.body.instance.id).toBe(bodyPriorityRes.body.instance.id);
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

    await contextRequest('1001').expect(403);

    await app.close();
    dbCtx.sqlite.close();
  });

  it('exposes an authenticated, member-scoped workbench summary with a structured response contract', async () => {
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
    try {
      await app.init();
      const server = app.getHttpServer();
      const userSvc = moduleRef.get(UserService);
      const userAdmin = moduleRef.get(UserAdminService);
      const templates = moduleRef.get(TemplateService);
      const registry = moduleRef.get(WorkbenchRegistry);
      const admin = userSvc.upsertLocalUser({
        id: 'summary_admin',
        workbenchUserId: '9100',
        displayName: 'Summary Admin',
        role: 'admin',
      });
      const requester = userSvc.upsertLocalUser({
        id: 'summary_requester',
        workbenchUserId: '9101',
        displayName: 'Summary Requester',
      });
      const approver = userSvc.upsertLocalUser({
        id: 'summary_approver',
        workbenchUserId: '9102',
        displayName: 'Summary Approver',
      });
      userSvc.upsertLocalUser({
        id: 'summary_other',
        workbenchUserId: '9103',
        displayName: 'Other Member',
      });

      const template = templates.saveDraft(admin.role, {
        code: 'workbench_summary_test',
        name: '摘要测试审批',
        formSchema: { type: 'object', properties: { title: { type: 'string' } } },
        flowDefinition: {
          stages: [
            {
              id: 'summary_approval',
              name: '负责人审批',
              mode: 'any',
              assigneeIds: [approver.id],
            },
          ],
        },
      });
      await templates.publishTemplate(admin.role, template.id, template.lockVersion);

      const created = await request(server)
        .post('/api/actions/approvals')
        .set(
          'x-workbench-gateway-actor',
          signActionToken('9101', 'oa.approval.create', 'POST', 'oa:write'),
        )
        .send({
          templateId: template.id,
          formData: { title: '摘要隔离用例' },
          idempotencyKey: 'workbench-summary-test',
        })
        .expect(201);

      const requesterSummary = await request(server)
        .get('/api/actions/approvals/summary')
        .set(
          'x-workbench-gateway-actor',
          signActionToken('9101', 'oa.workbench.summary', 'GET', 'oa:read'),
        )
        .expect(200);
      expect(requesterSummary.headers['cache-control']).toBe('no-store, private');
      expect(requesterSummary.body).toEqual({
        todo: 0,
        done: 0,
        initiated: 1,
        cc: 0,
        unreadNotifications: 0,
      });
      const webRequesterSummary = await request(server)
        .get('/api/approvals/summary')
        .set('x-workbench-user-assertion', signBrowserToken('9101', 'Summary Requester'))
        .set('x-workbench-user-id', '9101')
        .set('x-workbench-identity-mode', 'user')
        .expect(200);
      expect(webRequesterSummary.body).toEqual(requesterSummary.body);

      const approverSummary = await request(server)
        .get('/api/actions/approvals/summary')
        .set(
          'x-workbench-gateway-actor',
          signActionToken('9102', 'oa.workbench.summary', 'GET', 'oa:read'),
        )
        .expect(200);
      expect(approverSummary.body.todo).toBe(1);
      expect(approverSummary.body.initiated).toBe(0);
      expect(approverSummary.body.unreadNotifications).toBe(1);

      const otherSummary = await request(server)
        .get('/api/actions/approvals/summary')
        .set(
          'x-workbench-gateway-actor',
          signActionToken('9103', 'oa.workbench.summary', 'GET', 'oa:read'),
        )
        .expect(200);
      expect(otherSummary.body).toEqual({
        todo: 0,
        done: 0,
        initiated: 0,
        cc: 0,
        unreadNotifications: 0,
      });

      await request(server)
        .get('/api/actions/approvals/summary?userId=9101')
        .set(
          'x-workbench-gateway-actor',
          signActionToken('9103', 'oa.workbench.summary', 'GET', 'oa:read'),
        )
        .expect(400);
      await request(server)
        .get('/api/actions/approvals/summary')
        .set(
          'x-workbench-gateway-actor',
          signActionToken('9102', 'oa.workbench.summary', 'GET', 'oa:write'),
        )
        .expect(403);
      await request(server)
        .get('/api/actions/approvals/summary')
        .set(
          'x-workbench-gateway-actor',
          signActionToken(
            applicationId,
            'oa.workbench.summary',
            'GET',
            'oa:read',
            'application',
          ),
        )
        .expect(403);

      const contract = buildOaOpenApiContract(registry);
      const responseSchema =
        contract.paths['/api/actions/approvals/summary'].get.responses['200'].content[
          'application/json'
        ].schema;
      const validateSummary = new Ajv({ strict: false }).compile(responseSchema);
      expect(
        validateSummary(approverSummary.body),
        JSON.stringify(validateSummary.errors),
      ).toBe(true);
      expect(contract.paths['/api/actions/approvals/summary'].get.operationId).toBe(
        'oa.workbench.summary',
      );
      expect(created.body.instance.requesterId).toBe(requester.id);

      userAdmin.updateUserStatus(admin.id, requester.id, false);
      await request(server)
        .get('/api/actions/approvals/summary')
        .set(
          'x-workbench-gateway-actor',
          signActionToken('9101', 'oa.workbench.summary', 'GET', 'oa:read'),
        )
        .expect(403);
    } finally {
      await app.close();
      dbCtx.sqlite.close();
    }
  });
  it('executes Agent design → Web read/edit → precise Agent patch → simulation → bound publish with isolation and CAS', async () => {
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
    try {
      await app.init();
      const userSvc = moduleRef.get(UserService);
      const admin = userSvc.upsertLocalUser({
        id: 'design-admin',
        workbenchUserId: '9900',
        displayName: '设计管理员',
        role: 'admin',
      });
      const member = userSvc.upsertLocalUser({
        id: 'design-member',
        workbenchUserId: '9901',
        displayName: '审批人',
      });
      const server = app.getHttpServer();
      const call = (
        id: string,
        path: string,
        body: unknown,
        scope = 'oa:template:design',
        wb = '9900',
      ) =>
        request(server)
          .post(`/api/actions/template-design/${path}`)
          .set('x-workbench-gateway-actor', signActionToken(wb, id, 'POST', scope))
          .send(body);
      const definition = {
        code: 'agent-roundtrip',
        name: '采购申请',
        description: '真实链路验证',
        category: '采购',
        formSchema: {
          type: 'object',
          required: ['amount'],
          properties: {
            amount: { type: 'number', title: '采购金额', minimum: 0, default: 5000 },
            reason: { type: 'string', title: '申请事由', maxLength: 300 },
            lines: {
              type: 'array',
              title: '采购明细',
              items: {
                type: 'object',
                required: ['qty'],
                properties: { qty: { type: 'integer', title: '数量', minimum: 1 } },
              },
            },
          },
        },
        uiSchema: {
          'ui:order': ['amount', 'reason', 'lines'],
          amount: { 'ui:options': { decimalPrecision: 2 } },
        },
        flowDefinition: {
          schemaVersion: 2,
          nodes: [
            { id: 'start_1', kind: 'start', data: { title: '发起' } },
            {
              id: 'approve_1',
              kind: 'approval',
              data: {
                title: '采购审批',
                assigneeType: 'users',
                assigneeIds: [member.id],
                mode: 'all',
                emptyApproverPolicy: 'admin',
                duplicatePolicy: 'keep',
              },
            },
            { id: 'end_1', kind: 'end', data: { title: '结束' } },
          ],
        },
      };
      expect(
        (
          await call(
            'oa.template.save-draft',
            'save-draft',
            { definition },
            'oa:template:design',
            '9901',
          )
        ).status,
      ).toBe(403);
      expect(
        (await call('oa.template.save-draft', 'save-draft', { definition }, 'oa:write'))
          .status,
      ).toBe(403);
      const unknown = structuredClone(definition) as typeof definition & {
        flowDefinition: { extra?: string };
      };
      unknown.flowDefinition.extra = 'must-not-drop';
      expect(
        (await call('oa.template.save-draft', 'save-draft', { definition: unknown }))
          .status,
      ).toBe(400);
      const saved = await call('oa.template.save-draft', 'save-draft', { definition });
      expect(saved.status, saved.text).toBe(200);
      let selector = {
        templateId: saved.body.templateId,
        expectedLockVersion: saved.body.lockVersion,
      };
      const read = await request(server)
        .get('/api/admin/templates')
        .set('x-workbench-user-assertion', signBrowserToken('9900', '设计管理员'))
        .set('x-workbench-user-id', '9900')
        .set('x-workbench-identity-mode', 'user');
      expect(read.status, read.text).toBe(200);
      expect(
        read.body.templates.find(
          (item: { id: string }) => item.id === selector.templateId,
        ).formSchema.properties.lines.items.properties.qty.type,
      ).toBe('integer');
      const templates = moduleRef.get(TemplateService);
      const web = templates.saveDraft(admin.role, {
        ...definition,
        name: '采购申请（Web更新）',
        templateId: selector.templateId,
        expectedLockVersion: selector.expectedLockVersion,
      });
      const stale = await call('oa.template.patch', 'patch', {
        ...selector,
        operations: [
          { op: 'replace', path: '/formSchema/properties/amount/default', value: 8000 },
        ],
      });
      expect(stale.status).toBe(409);
      selector = {
        templateId: selector.templateId,
        expectedLockVersion: web.lockVersion,
      };
      const patched = await call('oa.template.patch', 'patch', {
        ...selector,
        operations: [
          { op: 'test', path: '/name', value: '采购申请（Web更新）' },
          { op: 'replace', path: '/formSchema/properties/amount/default', value: 8000 },
        ],
      });
      expect(patched.status, patched.text).toBe(200);
      expect(templates.getTemplateById(selector.templateId).formSchema).toEqual({
        ...definition.formSchema,
        properties: {
          ...definition.formSchema.properties,
          amount: { ...definition.formSchema.properties.amount, default: 8000 },
        },
      });
      selector.expectedLockVersion = patched.body.lockVersion;
      const invalid = await call('oa.template.patch', 'patch', {
        ...selector,
        operations: [
          { op: 'replace', path: '/name', value: '不会写入' },
          {
            op: 'replace',
            path: '/flowDefinition/nodes/1/data/assigneeIds',
            value: ['missing-user'],
          },
        ],
      });
      expect(invalid.status, invalid.text).toBe(400);
      expect(templates.getTemplateById(selector.templateId).name).toBe(
        '采购申请（Web更新）',
      );
      const changesBefore = (
        dbCtx.sqlite.prepare('select total_changes() as n').get() as { n: number }
      ).n;
      const simulation = await call('oa.template.simulate', 'simulate', {
        ...selector,
        scenarios: [
          {
            key: 'purchase-8000',
            requesterId: admin.id,
            formData: { amount: 8000, lines: [{ qty: 2 }] },
          },
        ],
      });
      expect(simulation.status, simulation.text).toBe(200);
      expect(simulation.body.cases[0].status).toBe('completed');
      expect(
        (dbCtx.sqlite.prepare('select total_changes() as n').get() as { n: number }).n,
      ).toBe(changesBefore);
      const validation = await call('oa.template.validate', 'validate', selector);
      expect(validation.status, validation.text).toBe(200);
      expect(validation.body.canPublish).toBe(true);
      const publishBody = {
        ...selector,
        definitionDigest: validation.body.definitionDigest,
        confirmedChangeDigest: validation.body.publishConfirmationDigest,
      };
      expect(
        (await call('oa.template.publish', 'publish', publishBody, 'oa:template:design'))
          .status,
      ).toBe(403);
      const published = await call(
        'oa.template.publish',
        'publish',
        publishBody,
        'oa:template:publish',
      );
      expect(published.status, published.text).toBe(200);
      expect(published.body.versionNo).toBe(1);
      expect(
        (await call('oa.template.publish', 'publish', publishBody, 'oa:template:publish'))
          .status,
      ).toBe(409);
      const version = templates.getVersionById(published.body.versionId);
      expect(JSON.parse(version.designSnapshotJson!).flowDefinition.nodes[1].id).toBe(
        'approve_1',
      );
      expect(
        dbCtx.db
          .select()
          .from((await import('../src/db/schema.js')).approvalInstances)
          .all(),
      ).toHaveLength(0);
      const created = await request(server)
        .post('/api/actions/approvals')
        .set(
          'x-workbench-gateway-actor',
          signActionToken('9900', 'oa.approval.create', 'POST', 'oa:write'),
        )
        .send({
          templateId: selector.templateId,
          formData: { amount: 8000, lines: [{ qty: 2 }] },
          idempotencyKey: 'design-executable',
        });
      expect(created.status, created.text).toBe(201);
      expect(
        created.body.tasks.some(
          (task: { assigneeId: string }) => task.assigneeId === member.id,
        ),
      ).toBe(true);
    } finally {
      await app.close();
      dbCtx.sqlite.close();
    }
  });
});
