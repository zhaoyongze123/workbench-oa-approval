import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WorkbenchModule, WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TemplateQueryService } from '../src/approval/template-query.service.js';
import { DB_CONTEXT } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import {
  approvalTemplates,
  approvalTemplateVersions,
  departments,
  userGroupMembers,
  userGroups,
} from '../src/db/schema.js';
import { ZodExceptionFilter } from '../src/common/zod-exception.filter.js';
import { DirectoryService } from '../src/users/directory.service.js';
import { DiscoveryActionsController } from '../src/workbench/action-discovery.controller.js';
import { discoveryActionDefinitions } from '../src/workbench/discovery-action-definitions.js';
import { buildActionPaths } from '../src/workbench/action-definition.js';
import { UserService } from '../src/workbench/user.service.js';

const audience = 'oa-discovery-test-api';
const applicationId = '101';
const kid = 'discovery-test-key';

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

describe('Discovery Action SDK routes and access isolation', () => {
  let oidcServer: http.Server;
  let oidcUrl: string;
  let privateKeyPem: string;
  let jwk: Record<string, unknown>;

  function signActionToken(
    userId: string,
    action: string,
    method: string,
    scope: string,
    identityMode: 'user_delegated' | 'application' = 'user_delegated',
  ) {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', typ: 'wb-gateway-actor+jwt', kid };
    const payload = {
      iss: oidcUrl,
      aud: audience,
      iat: now,
      exp: now + 30,
      jti: randomUUID(),
      sub: userId,
      client_id: 'discovery-test-client',
      application_id: applicationId,
      app_code: 'workbench-agent',
      identity_mode: identityMode,
      action,
      method,
      scope,
      name: userId,
    };
    const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
    const signer = createSign('RSA-SHA256');
    signer.update(signingInput);
    return `${signingInput}.${base64Url(signer.sign(privateKeyPem))}`;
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
        const address = oidcServer.address() as AddressInfo;
        oidcUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (oidcServer)
      await new Promise<void>((resolve) => oidcServer.close(() => resolve()));
  });

  it('registers three user-delegated Actions and enforces scopes, identity, inputs and template partitions', async () => {
    const dbCtx = createDatabase(':memory:');
    const moduleRef = await Test.createTestingModule({
      imports: [
        DiscoveryTestModule.register({
          dbCtx,
          workbench: {
            url: oidcUrl,
            audience,
            allowInsecureLocalhost: true,
            scopeNames: {
              'oa:org:read': '读取最小组织目录',
              'oa:template:read': '读取模板摘要与授权配置分区',
            },
          },
        }),
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    const server = app.getHttpServer();
    const userService = moduleRef.get(UserService);
    const registry = moduleRef.get(WorkbenchRegistry);
    const manifest = registry.getManifest();
    expect(manifest.apis).toEqual(
      expect.arrayContaining([
        {
          id: 'oa.directory.search',
          method: 'POST',
          path: '/api/actions/directory/search',
          scopes: ['oa:org:read'],
          identities: ['user_delegated'],
        },
        {
          id: 'oa.template.search',
          method: 'GET',
          path: '/api/actions/templates',
          scopes: ['oa:template:read'],
          identities: ['user_delegated'],
        },
        {
          id: 'oa.template.get',
          method: 'POST',
          path: '/api/actions/templates/read',
          scopes: ['oa:template:read'],
          identities: ['user_delegated'],
        },
      ]),
    );
    const paths = buildActionPaths(registry, discoveryActionDefinitions).paths;
    expect(paths['/api/actions/directory/search']?.post).toBeDefined();
    expect(paths['/api/actions/templates']?.get).toBeDefined();
    expect(paths['/api/actions/templates/read']?.post).toBeDefined();

    userService.upsertLocalUser({
      id: 'u_member',
      workbenchUserId: '1001',
      displayName: '成员',
      role: 'member',
    });
    userService.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: '1000',
      displayName: '管理员',
      role: 'admin',
    });
    userService.upsertLocalUser({
      id: 'u_other',
      workbenchUserId: '1002',
      displayName: '成员同名',
    });
    dbCtx.db
      .insert(departments)
      .values({
        id: 'dept-product',
        name: '产品部',
        parentId: null,
        headUserId: 'u_member',
        createdAt: '1',
        updatedAt: '1',
      })
      .run();
    dbCtx.db
      .insert(userGroups)
      .values({
        id: 'group-review',
        name: '审批组',
        description: '不应随候选返回',
        createdAt: '1',
        updatedAt: '1',
      })
      .run();
    dbCtx.db
      .insert(userGroupMembers)
      .values({
        id: 'gm-member',
        groupId: 'group-review',
        userId: 'u_member',
        addedAt: '1',
      })
      .run();
    insertTemplate(dbCtx, 'tpl-open', '公开模板', 'published', 1, { mode: 'all' });
    insertTemplate(dbCtx, 'tpl-draft', '草稿模板', 'draft', 0, { mode: 'all' });

    const directoryToken = signActionToken(
      '1001',
      'oa.directory.search',
      'POST',
      'oa:org:read',
    );
    await request(server).post('/api/actions/directory/search').expect(401);
    const wrongScope = await request(server)
      .post('/api/actions/directory/search')
      .set(
        'x-workbench-gateway-actor',
        signActionToken('1001', 'oa.directory.search', 'POST', 'oa:read'),
      )
      .send({ queries: [{ kind: 'person', query: '成' }] });
    expect(wrongScope.status).toBe(403);
    const directoryResponse = await request(server)
      .post('/api/actions/directory/search')
      .set('x-workbench-gateway-actor', directoryToken)
      .send({
        queries: [
          { kind: 'person', query: '成' },
          { kind: 'department', id: 'dept-product' },
          { kind: 'user_group', query: '审批' },
        ],
      })
      .expect(200);
    expect(
      directoryResponse.body.results[0].items.map((item: { id: string }) => item.id),
    ).toEqual(['u_member', 'u_other']);
    expect(directoryResponse.body.results[0].items[0]).not.toHaveProperty('email');
    expect(directoryResponse.body.results[0].items[0]).not.toHaveProperty(
      'workbenchUserId',
    );
    expect(directoryResponse.body.results[2].items[0]).not.toHaveProperty('description');
    await request(server)
      .post('/api/actions/directory/search')
      .set('x-workbench-gateway-actor', directoryToken)
      .send({ actorUserId: 'u_other', queries: [{ kind: 'person', query: '成员' }] })
      .expect(400);
    await request(server)
      .post('/api/actions/directory/search')
      .set(
        'x-workbench-gateway-actor',
        signActionToken(
          '101',
          'oa.directory.search',
          'POST',
          'oa:org:read',
          'application',
        ),
      )
      .send({ queries: [{ kind: 'person', query: '成' }] })
      .expect(403);

    const templateToken = signActionToken(
      '1001',
      'oa.template.search',
      'GET',
      'oa:template:read',
    );
    const available = await request(server)
      .get('/api/actions/templates')
      .set('x-workbench-gateway-actor', templateToken)
      .expect(200);
    expect(available.body.items.map((item: { id: string }) => item.id)).toEqual([
      'tpl-open',
    ]);
    expect(available.body.items[0]).not.toHaveProperty('formSchema');
    await request(server)
      .get('/api/actions/templates?userId=u_admin')
      .set('x-workbench-gateway-actor', templateToken)
      .expect(400);
    await request(server)
      .get('/api/actions/templates?mode=admin&status=draft')
      .set('x-workbench-gateway-actor', templateToken)
      .expect(403);
    await request(server)
      .get('/api/actions/templates?limit=0')
      .set('x-workbench-gateway-actor', templateToken)
      .expect(400);

    const readTemplate = (actorId: string, body: Record<string, unknown>) =>
      request(server)
        .post('/api/actions/templates/read')
        .set(
          'x-workbench-gateway-actor',
          signActionToken(actorId, 'oa.template.get', 'POST', 'oa:template:read'),
        )
        .send(body);
    const publicView = await readTemplate('1001', {
      templateId: 'tpl-open',
      view: 'published',
      sections: ['metadata', 'form', 'ui'],
    }).expect(200);
    expect(publicView.body.sections).toHaveProperty('form');
    expect(publicView.body.sections).not.toHaveProperty('flow');
    expect(JSON.stringify(publicView.body)).not.toContain('bpmnXml');
    expect(JSON.stringify(publicView.body)).not.toContain('secret-user');
    await readTemplate('1001', {
      templateId: 'tpl-draft',
      view: 'draft',
      sections: ['metadata'],
    }).expect(403);
    await readTemplate('1001', {
      templateId: 'tpl-open',
      view: 'published',
      sections: ['flow'],
    }).expect(403);

    const adminToken = signActionToken(
      '1000',
      'oa.template.search',
      'GET',
      'oa:template:read',
    );
    const drafts = await request(server)
      .get('/api/actions/templates?mode=admin&status=draft')
      .set('x-workbench-gateway-actor', adminToken)
      .expect(200);
    expect(drafts.body.items.map((item: { id: string }) => item.id)).toEqual([
      'tpl-draft',
    ]);
    const adminRead = await readTemplate('1000', {
      templateId: 'tpl-draft',
      view: 'draft',
      sections: ['metadata', 'form', 'ui', 'flow'],
    }).expect(200);
    expect(adminRead.body.sections).toHaveProperty('flow');

    dbCtx.sqlite
      .prepare('UPDATE users SET platform_active = 0 WHERE id = ?')
      .run('u_member');
    await request(server)
      .get('/api/actions/templates')
      .set('x-workbench-gateway-actor', templateToken)
      .expect(403);

    await app.close();
    dbCtx.sqlite.close();
  });
});

@Module({})
class DiscoveryTestModule {
  static register(input: {
    dbCtx: ReturnType<typeof createDatabase>;
    workbench: Parameters<typeof WorkbenchModule.forRoot>[0];
  }) {
    return {
      module: DiscoveryTestModule,
      imports: [WorkbenchModule.forRoot(input.workbench)],
      controllers: [DiscoveryActionsController],
      providers: [
        { provide: DB_CONTEXT, useValue: input.dbCtx },
        { provide: APP_FILTER, useClass: ZodExceptionFilter },
        UserService,
        DirectoryService,
        TemplateQueryService,
      ],
    };
  }
}

function insertTemplate(
  dbCtx: ReturnType<typeof createDatabase>,
  id: string,
  name: string,
  status: 'draft' | 'published',
  enabled: number,
  launchPolicy: unknown,
) {
  dbCtx.db
    .insert(approvalTemplates)
    .values({
      id,
      code: `code-${id}`,
      name,
      description: `${name}说明`,
      category: '测试',
      enabled,
      launchPolicyJson: JSON.stringify(launchPolicy),
      status,
      draftFormSchemaJson: JSON.stringify({
        type: 'object',
        properties: { title: { type: 'string' } },
      }),
      draftUiSchemaJson: JSON.stringify({}),
      draftFlowConfigJson: JSON.stringify({ stages: [], draftName: `${name}草稿` }),
      latestVersionNo: status === 'published' ? 1 : 0,
      lockVersion: 0,
      createdAt: '1',
      updatedAt: '1',
    })
    .run();
  if (status === 'published') {
    dbCtx.db
      .insert(approvalTemplateVersions)
      .values({
        id: `version-${id}`,
        templateId: id,
        versionNo: 1,
        formSchemaJson: JSON.stringify({
          type: 'object',
          properties: { title: { type: 'string' } },
        }),
        uiSchemaJson: JSON.stringify({}),
        flowSchemaVersion: 1,
        flowRulesJson: JSON.stringify({ stage_1: { assigneeIds: ['secret-user'] } }),
        bpmnXml: '<definitions>must not be in action response</definitions>',
        publishedAt: '2',
      })
      .run();
  }
}
