import 'reflect-metadata';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test, expect } from '@playwright/test';
import { NestFactory } from '@nestjs/core';
import express from 'express';
// 验收实际Node构建产物，避免测试转换器掩盖模块导入及装饰器元数据问题。
import { AppModule } from '../dist/app.module.js';
import { createDatabase } from '../dist/db/database.js';
import { UserService } from '../dist/workbench/user.service.js';

test('Agent设计在真实Studio渲染并经Web编辑后保留子表、联动和流程配置', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-agent-browser-'));
  const db = createDatabase(path.join(directory, 'acceptance.sqlite'));
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = {
    ...publicKey.export({ format: 'jwk' }),
    kid: 'local-browser',
    alg: 'RS256',
    use: 'sig',
  };
  let issuer = '';
  const oidc = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/.well-known/openid-configuration')
      return res.end(
        JSON.stringify({ issuer, jwks_uri: issuer + '/.well-known/jwks.json' }),
      );
    if (req.url === '/.well-known/jwks.json')
      return res.end(JSON.stringify({ keys: [jwk] }));
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((resolve) => oidc.listen(0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${(oidc.address() as AddressInfo).port}`;
  const sign = (typ: string, claims: object) => {
    const b = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const input =
      b({ alg: 'RS256', typ, kid: jwk.kid }) +
      '.' +
      b({ iss: issuer, iat: now, exp: now + 30, jti: randomUUID(), ...claims });
    return (
      input +
      '.' +
      createSign('RSA-SHA256').update(input).sign(privateKey).toString('base64url')
    );
  };
  const app = await NestFactory.create(
    AppModule.register({
      applicationId: '101',
      dbContext: db,
      workbench: {
        url: issuer,
        audience: 'oa-browser-local',
        allowInsecureLocalhost: true,
      },
    }),
    { logger: false },
  );
  const server = app.getHttpAdapter().getInstance();
  const staticPath = path.join(directory, 'frontend');
  fs.symlinkSync(path.resolve('frontend/dist'), staticPath, 'dir');
  server.use(express.static(staticPath));
  server.get(
    /^(?!\/api\/|\/integration\/).*/,
    (_req: express.Request, res: express.Response) =>
      res.sendFile(path.join(staticPath, 'index.html')),
  );
  try {
    const users = app.get(UserService);
    users.upsertLocalUser({
      id: 'browser-admin',
      workbenchUserId: '9900',
      displayName: '浏览器验收管理员',
      role: 'admin',
    });
    users.upsertLocalUser({
      id: 'browser-reviewer',
      workbenchUserId: '9901',
      displayName: '采购负责人',
    });
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const action = async (
      id: string,
      route: string,
      data: unknown,
      scope = 'oa:template:design',
    ) => {
      const token = sign('wb-gateway-actor+jwt', {
        aud: 'oa-browser-local',
        sub: '9900',
        client_id: 'local-browser',
        application_id: '101',
        app_code: 'workbench-agent',
        identity_mode: 'user_delegated',
        action: id,
        method: 'POST',
        scope,
      });
      const response = await page.request.post(base + route, {
        headers: { 'x-workbench-gateway-actor': token },
        data,
      });
      expect(response.ok(), await response.text()).toBeTruthy();
      return response.json();
    };
    const definition = {
      code: 'browser-purchase',
      name: 'Agent采购申请',
      description: '双向编辑验收',
      category: '采购',
      formSchema: {
        type: 'object',
        required: ['amount'],
        properties: {
          amount: {
            type: 'number',
            title: '采购金额',
            minimum: 0,
            default: 5000,
            'x-oa': { controlType: 'currency' },
          },
          reason: {
            type: 'string',
            title: '申请事由',
            'x-oa': { controlType: 'textarea' },
          },
          lines: {
            type: 'array',
            title: '采购明细',
            'x-oa': { controlType: 'subtable' },
            items: {
              type: 'object',
              required: ['qty'],
              properties: {
                item: { type: 'string', title: '物料' },
                qty: { type: 'integer', title: '数量', minimum: 1 },
              },
            },
          },
          extra: { type: 'string', title: '补充说明' },
        },
        'x-oa': {
          rules: [
            {
              id: 'rule-extra',
              name: '高额补充材料',
              enabled: true,
              condition: {
                combinator: 'and',
                rules: [{ field: 'amount', operator: 'gt', value: 5000 }],
              },
              actions: [{ type: 'require', targetFields: ['extra'] }],
              hiddenValuePolicy: 'preserve',
            },
          ],
        },
      },
      uiSchema: {
        'ui:order': ['amount', 'reason', 'lines', 'extra'],
        amount: { 'ui:options': { colSpan: 12, decimalPrecision: 2 } },
        reason: { 'ui:widget': 'textarea', 'ui:options': { colSpan: 24 } },
        lines: { 'ui:options': { colSpan: 24 } },
      },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_1', kind: 'start', data: { title: '发起采购' } },
          {
            id: 'approve_1',
            kind: 'approval',
            data: {
              title: '采购负责人审批',
              assigneeType: 'users',
              assigneeIds: ['browser-reviewer'],
              mode: 'all',
              emptyApproverPolicy: 'admin',
              duplicatePolicy: 'keep',
              timeoutHours: 24,
            },
          },
          { id: 'end_1', kind: 'end', data: { title: '结束' } },
        ],
      },
    };
    let saved = await action(
      'oa.template.save-draft',
      '/api/actions/template-design/save-draft',
      { definition },
    );
    const browserHeaders = {
      'x-workbench-user-assertion': sign('wb-gateway-user+jwt', {
        aud: 'urn:workbench:gateway:101',
        sub: '9900',
        name: '浏览器验收管理员',
        purpose: 'workbench_gateway_user',
      }),
      'x-workbench-user-id': '9900',
      'x-workbench-identity-mode': 'user',
    };
    await page.setExtraHTTPHeaders(browserHeaders);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base + `/templates/${saved.templateId}/studio`);
    await expect(page.getByText('控件库')).toBeVisible();
    await expect(page.getByText('采购明细').first()).toBeVisible();
    await page.getByRole('tab', { name: '3. 高级设置' }).click();
    await page.getByTestId('tpl-name-input').fill('Web继续编辑采购');
    const saveResponse = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        new URL(res.url()).pathname === '/api/templates',
    );
    await page.getByTestId('save-draft-btn').click();
    expect((await saveResponse).ok()).toBeTruthy();
    const all = await page.request.get(base + '/api/admin/templates', {
      headers: browserHeaders,
    });
    expect(all.ok(), await all.text()).toBeTruthy();
    const current = (await all.json()).templates.find(
      (item: { id: string }) => item.id === saved.templateId,
    );
    expect(current.name).toBe('Web继续编辑采购');
    expect(current.formSchema.properties.lines.items.properties.qty).toMatchObject({
      type: 'integer',
      minimum: 1,
    });
    expect(current.formSchema['x-oa'].rules).toEqual(definition.formSchema['x-oa'].rules);
    expect(current.flowConfig.nodes[1].id).toBe('approve_1');
    saved = await action('oa.template.patch', '/api/actions/template-design/patch', {
      templateId: saved.templateId,
      expectedLockVersion: current.lockVersion,
      operations: [
        { op: 'replace', path: '/formSchema/properties/amount/default', value: 8000 },
      ],
    });
    await page.reload();
    await page.getByRole('tab', { name: '1. 表单设计' }).click();
    await expect(page.getByText('采购金额').first()).toBeVisible();
    const screenshotDir = path.resolve('test-results/screenshots');
    fs.mkdirSync(screenshotDir, { recursive: true });
    await page.screenshot({
      path: path.join(screenshotDir, 'agent-template-studio-desktop.png'),
      fullPage: true,
    });
    await page.getByRole('button',{name:'真实预览',exact:true}).click();
    await expect(page.locator('#root_amount')).toHaveValue('8000');
    await page.getByRole('button',{name:'添加明细',exact:true}).click();
    await expect(page.locator('#root_lines_0_qty')).toBeVisible();
    await page.screenshot({path:path.join(screenshotDir,'agent-template-runtime-preview.png'),fullPage:true});
    await page.getByRole('button',{name:'设计画布',exact:true}).click();
    await page.getByRole('tab', { name: '2. 流程设计' }).click();
    await expect(page.getByText('采购负责人审批').first()).toBeVisible();
    await page.screenshot({
      path: path.join(screenshotDir, 'agent-template-workflow-desktop.png'),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.getByRole('tab', { name: '1. 表单设计' }).click();
    await expect(page.getByRole('tab',{name:'1. 表单设计'})).toHaveAttribute('aria-selected','true');
    const previewButton=page.getByRole('button',{name:'真实预览',exact:true});
    await expect(previewButton).toBeVisible();
    const buttonBounds=await previewButton.boundingBox();
    const canvasBounds=await page.locator('main').last().boundingBox();
    expect(buttonBounds!.x+buttonBounds!.width).toBeLessThanOrEqual(canvasBounds!.x+canvasBounds!.width);
    await expect(page.getByTestId('save-draft-btn')).toBeVisible();
    await page.screenshot({
      path: path.join(screenshotDir, 'agent-template-studio-compact.png'),
      fullPage: true,
    });
    expect(errors).toEqual([]);
  } finally {
    await page.goto('about:blank');
    await app.close();
    db.sqlite.close();
    await new Promise<void>((resolve) => oidc.close(() => resolve()));
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
