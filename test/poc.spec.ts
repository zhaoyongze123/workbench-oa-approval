import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  registerUserSync,
  WorkbenchClient,
} from '@basilos-ai/workbench-sdk';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import {
  DB_CONTEXT,
  TemplateService,
} from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { UserService } from '../src/workbench/user.service.js';
import {
  BpmnWorkflowAdapter,
  evaluateSafeFeel,
} from '../src/workflow/bpmn-workflow.adapter.js';

const SINGLE_STAGE_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Def_Single" targetNamespace="http://oa.local/bpmn">
  <process id="proc_single" isExecutable="true">
    <startEvent id="start" />
    <sequenceFlow id="f1" sourceRef="start" targetRef="stage_mgr" />
    <userTask id="stage_mgr" name="主管审批" />
    <sequenceFlow id="f2" sourceRef="stage_mgr" targetRef="end" />
    <endEvent id="end" />
  </process>
</definitions>`;

const CONDITIONAL_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="Def_Cond" targetNamespace="http://oa.local/bpmn">
  <process id="proc_cond" isExecutable="true">
    <startEvent id="start" />
    <sequenceFlow id="f1" sourceRef="start" targetRef="stage_mgr" />
    <userTask id="stage_mgr" name="主管审批" />
    <sequenceFlow id="f2" sourceRef="stage_mgr" targetRef="gw_amount" />
    <exclusiveGateway id="gw_amount" default="flow_low" />
    <sequenceFlow id="flow_high" sourceRef="gw_amount" targetRef="stage_vp">
      <conditionExpression xsi:type="tFormalExpression">= approved = true and form.amount >= 5000</conditionExpression>
    </sequenceFlow>
    <sequenceFlow id="flow_low" sourceRef="gw_amount" targetRef="end" />
    <userTask id="stage_vp" name="副总审批" />
    <sequenceFlow id="f3" sourceRef="stage_vp" targetRef="end" />
    <endEvent id="end" />
  </process>
</definitions>`;

const TWO_STAGE_FIXED_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Def_Two" targetNamespace="http://oa.local/bpmn">
  <process id="proc_two" isExecutable="true">
    <startEvent id="start" />
    <sequenceFlow id="f1" sourceRef="start" targetRef="stage_mgr" />
    <userTask id="stage_mgr" name="主管审批" />
    <sequenceFlow id="f2" sourceRef="stage_mgr" targetRef="stage_fin" />
    <userTask id="stage_fin" name="财务审批" />
    <sequenceFlow id="f3" sourceRef="stage_fin" targetRef="end" />
    <endEvent id="end" />
  </process>
</definitions>`;

const FORM_SCHEMA = {
  type: 'object',
  required: ['title', 'amount'],
  properties: {
    title: { type: 'string', minLength: 1 },
    amount: { type: 'number', minimum: 0 },
  },
};

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

describe('OA Approval PoC - All 9 P0 Verifications', () => {
  let oidcServer: http.Server;
  let oidcUrl: string;
  let privateKeyPem: string;
  let jwk: Record<string, unknown>;
  const kid = 'poc-key-1';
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
    const exportedJwk = publicKey.export({ format: 'jwk' });
    jwk = { ...exportedJwk, kid, alg: 'RS256', use: 'sig' };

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

  it('P0-1: BPMN start, pause, persist to SQLite, recover & resume to completion', async () => {
    const dbCtx = createDatabase(':memory:');
    const adapter = new BpmnWorkflowAdapter();

    const started = await adapter.startProcess(SINGLE_STAGE_BPMN, {
      form: { title: '请假一天', amount: 0 },
    });
    expect(started.status).toBe('waiting');
    expect(started.waitingStageId).toBe('stage_mgr');

    // Simulate process restart: serialize to SQLite, read back, and recover
    dbCtx.sqlite
      .prepare('CREATE TABLE IF NOT EXISTS kv_test (id TEXT PRIMARY KEY, state TEXT)')
      .run();
    dbCtx.sqlite
      .prepare('INSERT INTO kv_test (id, state) VALUES (?, ?)')
      .run('p1', started.stateJson);

    const savedState = (
      dbCtx.sqlite.prepare('SELECT state FROM kv_test WHERE id = ?').get('p1') as {
        state: string;
      }
    ).state;

    const freshAdapter = new BpmnWorkflowAdapter();
    const completed = await freshAdapter.signalStage(savedState, 'stage_mgr', {
      approved: true,
    });
    expect(completed.status).toBe('completed');
    expect(completed.waitingStageId).toBeNull();
    dbCtx.sqlite.close();
  });

  it('P0-2: FEEL conditional branching & rejection of unsafe JS / scriptTask', async () => {
    const adapter = new BpmnWorkflowAdapter();

    // High amount >= 5000 -> goes to stage_vp
    const s1 = await adapter.startProcess(CONDITIONAL_BPMN, {
      form: { title: '服务器采购', amount: 8000 },
    });
    expect(s1.waitingStageId).toBe('stage_mgr');
    const s2 = await adapter.signalStage(s1.stateJson, 'stage_mgr', {
      approved: true,
      form: { title: '服务器采购', amount: 8000 },
    });
    expect(s2.status).toBe('waiting');
    expect(s2.waitingStageId).toBe('stage_vp');

    // Low amount < 5000 -> completes directly
    const l1 = await adapter.startProcess(CONDITIONAL_BPMN, {
      form: { title: '办公用品', amount: 300 },
    });
    const l2 = await adapter.signalStage(l1.stateJson, 'stage_mgr', {
      approved: true,
      form: { title: '办公用品', amount: 300 },
    });
    expect(l2.status).toBe('completed');

    // Unsafe FEEL / JS rejection
    expect(() =>
      evaluateSafeFeel('process.exit(1)', { form: { amount: 100 } }),
    ).toThrow(/Unsafe expression/);
    expect(() =>
      evaluateSafeFeel('globalThis.constructor', { form: { amount: 100 } }),
    ).toThrow(/Unsafe expression/);

    // Unsafe <scriptTask> BPMN rejection
    const unsafeBpmn = `<?xml version="1.0" encoding="UTF-8"?>
      <definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Bad">
        <process id="p" isExecutable="true">
          <startEvent id="s" />
          <scriptTask id="st" scriptFormat="javascript"><script>process.exit(1)</script></scriptTask>
          <endEvent id="e" />
        </process>
      </definitions>`;
    await expect(adapter.startProcess(unsafeBpmn, {})).rejects.toThrow(
      /Unsafe BPMN definition/,
    );
  });

  it('P0-3: Countersign (会签), Or-sign (或签), Reject (驳回), and Transfer (转交)', async () => {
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

    const users = moduleRef.get(UserService);
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: 'wb_admin',
      displayName: '管理员',
      role: 'admin',
    });
    const reqUser = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: 'wb_req',
      displayName: '申请人',
    });
    const approver1 = users.upsertLocalUser({
      id: 'u_a1',
      workbenchUserId: 'wb_a1',
      displayName: '审批人1',
    });
    const approver2 = users.upsertLocalUser({
      id: 'u_a2',
      workbenchUserId: 'wb_a2',
      displayName: '审批人2',
    });
    const transferee = users.upsertLocalUser({
      id: 'u_a3',
      workbenchUserId: 'wb_a3',
      displayName: '被转交人',
    });

    // 1) Countersign (会签: mode='all')
    const tplAll = templates.saveDraft(admin.role, {
      code: 'countersign_tpl',
      name: '会签模板',
      formSchema: FORM_SCHEMA,
      flowRules: {
        stage_mgr: { mode: 'all', assigneeIds: [approver1.id, approver2.id] },
      },
      bpmnXml: SINGLE_STAGE_BPMN,
    });
    templates.publishTemplate(admin.role, tplAll.id);

    const instAll = await approvals.createInstance(reqUser.id, {
      templateId: tplAll.id,
      formData: { title: '会签测试', amount: 1000 },
    });
    expect(instAll.tasks).toHaveLength(2);

    const t1 = instAll.tasks.find((t) => t.assigneeId === approver1.id)!;
    const t2 = instAll.tasks.find((t) => t.assigneeId === approver2.id)!;

    // 1st approver approves -> instance stays pending
    const afterFirst = await approvals.decideTask(approver1.id, {
      instanceId: instAll.instance.id,
      taskId: t1.id,
      decision: 'approved',
    });
    expect(afterFirst.instance.status).toBe('pending');

    // 2nd approver approves -> instance completes
    const afterSecond = await approvals.decideTask(approver2.id, {
      instanceId: instAll.instance.id,
      taskId: t2.id,
      decision: 'approved',
    });
    expect(afterSecond.instance.status).toBe('approved');

    // 2) Countersign reject -> immediately rejects & cancels sibling
    const instRej = await approvals.createInstance(reqUser.id, {
      templateId: tplAll.id,
      formData: { title: '会签驳回', amount: 1000 },
    });
    const rejT1 = instRej.tasks.find((t) => t.assigneeId === approver1.id)!;
    const afterRej = await approvals.decideTask(approver1.id, {
      instanceId: instRej.instance.id,
      taskId: rejT1.id,
      decision: 'rejected',
      comment: '预算不足',
    });
    expect(afterRej.instance.status).toBe('rejected');
    expect(afterRej.tasks.every((t) => t.status !== 'pending')).toBe(true);

    // 3) Or-sign (或签: mode='any') + Transfer
    const tplAny = templates.saveDraft(admin.role, {
      code: 'orsign_tpl',
      name: '或签模板',
      formSchema: FORM_SCHEMA,
      flowRules: {
        stage_mgr: { mode: 'any', assigneeIds: [approver1.id, approver2.id] },
      },
      bpmnXml: SINGLE_STAGE_BPMN,
    });
    templates.publishTemplate(admin.role, tplAny.id);

    const instAny = await approvals.createInstance(reqUser.id, {
      templateId: tplAny.id,
      formData: { title: '或签转交测试', amount: 500 },
    });
    const anyT1 = instAny.tasks.find((t) => t.assigneeId === approver1.id)!;

    // Transfer approver1's task to transferee
    const transferred = approvals.transferTask(approver1.id, {
      instanceId: instAny.instance.id,
      taskId: anyT1.id,
      targetUserId: transferee.id,
    });

    // Original approver1 can no longer decide
    await expect(
      approvals.decideTask(approver1.id, {
        instanceId: instAny.instance.id,
        taskId: anyT1.id,
        decision: 'approved',
      }),
    ).rejects.toThrow();

    // Transferee approves -> advances & cancels approver2's sibling task
    const afterTransferApprove = await approvals.decideTask(transferee.id, {
      instanceId: instAny.instance.id,
      taskId: transferred.newTaskId,
      decision: 'approved',
    });
    expect(afterTransferApprove.instance.status).toBe('approved');
    const a2Task = afterTransferApprove.tasks.find(
      (t) => t.assigneeId === approver2.id,
    )!;
    expect(a2Task.status).toBe('canceled');

    await moduleRef.close();
    dbCtx.sqlite.close();
  });

  it('P0-4 & P0-5: Concurrency CAS conflict protection & DB rollback consistency', async () => {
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

    const users = moduleRef.get(UserService);
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: 'wb_admin',
      displayName: 'Admin',
      role: 'admin',
    });
    const reqUser = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: 'wb_req',
      displayName: 'Req',
    });
    const a1 = users.upsertLocalUser({
      id: 'u_a1',
      workbenchUserId: 'wb_a1',
      displayName: 'A1',
    });
    const a2 = users.upsertLocalUser({
      id: 'u_a2',
      workbenchUserId: 'wb_a2',
      displayName: 'A2',
    });

    const tpl = templates.saveDraft(admin.role, {
      code: 'cas_tpl',
      name: '并发测试模板',
      formSchema: FORM_SCHEMA,
      flowRules: {
        stage_mgr: { mode: 'any', assigneeIds: [a1.id, a2.id] },
      },
      bpmnXml: SINGLE_STAGE_BPMN,
    });
    templates.publishTemplate(admin.role, tpl.id);

    // P0-5: Simulated failure inside synchronous transaction -> full rollback
    const instRollback = await approvals.createInstance(reqUser.id, {
      templateId: tpl.id,
      formData: { title: '回滚测试', amount: 200 },
    });
    const rt1 = instRollback.tasks.find((t) => t.assigneeId === a1.id)!;

    await expect(
      approvals.decideTask(a1.id, {
        instanceId: instRollback.instance.id,
        taskId: rt1.id,
        decision: 'approved',
        injectFailureBeforeNotify: true,
      }),
    ).rejects.toThrow(/Simulated DB write failure/);

    // Verify instance, tasks, notifications, auditLogs all rolled back
    const afterFail = approvals.getInstance(reqUser.id, instRollback.instance.id);
    expect(afterFail.instance.status).toBe('pending');
    expect(afterFail.instance.lockVersion).toBe(0);
    expect(afterFail.tasks.every((t) => t.status === 'pending')).toBe(true);
    expect(afterFail.auditLogs).toHaveLength(1); // Only instance_created
    expect(approvals.listNotifications(reqUser.id)).toHaveLength(0);

    // P0-4: Concurrent decisions on same instance -> one succeeds, one fails
    const results = await Promise.allSettled([
      approvals.decideTask(a1.id, {
        instanceId: instRollback.instance.id,
        taskId: rt1.id,
        decision: 'approved',
      }),
      approvals.decideTask(a2.id, {
        instanceId: instRollback.instance.id,
        taskId: instRollback.tasks.find((t) => t.assigneeId === a2.id)!.id,
        decision: 'approved',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const finalState = approvals.getInstance(reqUser.id, instRollback.instance.id);
    expect(finalState.instance.status).toBe('approved');
    expect(finalState.instance.lockVersion).toBe(1);

    await moduleRef.close();
    dbCtx.sqlite.close();
  });

  it('P0-6 & P0-7: Template version isolation & atomic notifications + audit logs', async () => {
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

    const users = moduleRef.get(UserService);
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: 'wb_admin',
      displayName: 'Admin',
      role: 'admin',
    });
    const reqUser = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: 'wb_req',
      displayName: 'Req',
    });
    const mgr = users.upsertLocalUser({
      id: 'u_mgr',
      workbenchUserId: 'wb_mgr',
      displayName: 'Mgr',
    });
    const fin = users.upsertLocalUser({
      id: 'u_fin',
      workbenchUserId: 'wb_fin',
      displayName: 'Fin',
    });

    // Publish v1: 1-stage (mgr only)
    const tpl = templates.saveDraft(admin.role, {
      code: 'leave_tpl',
      name: '请假',
      formSchema: FORM_SCHEMA,
      flowRules: { stage_mgr: { mode: 'any', assigneeIds: [mgr.id] } },
      bpmnXml: SINGLE_STAGE_BPMN,
    });
    const v1 = templates.publishTemplate(admin.role, tpl.id);
    expect(v1.versionNo).toBe(1);

    // Instance A starts under v1
    const instA = await approvals.createInstance(reqUser.id, {
      templateId: tpl.id,
      formData: { title: 'A按v1', amount: 0 },
    });

    // Update draft & publish v2: 2-stage (mgr -> fin)
    templates.saveDraft(admin.role, {
      code: 'leave_tpl',
      name: '请假',
      formSchema: FORM_SCHEMA,
      flowRules: {
        stage_mgr: { mode: 'any', assigneeIds: [mgr.id] },
        stage_fin: { mode: 'any', assigneeIds: [fin.id] },
      },
      bpmnXml: TWO_STAGE_FIXED_BPMN,
    });
    const v2 = templates.publishTemplate(admin.role, tpl.id);
    expect(v2.versionNo).toBe(2);

    // Instance B starts under v2
    const instB = await approvals.createInstance(reqUser.id, {
      templateId: tpl.id,
      formData: { title: 'B按v2', amount: 0 },
    });

    // Mgr approves A -> A completes (v1)
    const aAfter = await approvals.decideTask(mgr.id, {
      instanceId: instA.instance.id,
      taskId: instA.tasks[0].id,
      decision: 'approved',
    });
    expect(aAfter.instance.status).toBe('approved');
    expect(aAfter.instance.templateVersionId).toBe(v1.id);

    // Mgr approves B -> B moves to stage_fin (v2)
    const bAfter = await approvals.decideTask(mgr.id, {
      instanceId: instB.instance.id,
      taskId: instB.tasks[0].id,
      decision: 'approved',
    });
    expect(bAfter.instance.status).toBe('pending');
    expect(bAfter.instance.currentStageId).toBe('stage_fin');
    expect(bAfter.instance.templateVersionId).toBe(v2.id);

    // P0-7: Verify atomic notifications & audit logs
    expect(approvals.listNotifications(mgr.id).length).toBeGreaterThanOrEqual(2);
    expect(approvals.listNotifications(fin.id)).toHaveLength(1);
    expect(approvals.listNotifications(reqUser.id)).toHaveLength(1);
    expect(aAfter.auditLogs.map((l) => l.action)).toEqual([
      'instance_created',
      'task_approved',
    ]);

    await moduleRef.close();
    dbCtx.sqlite.close();
  });

  it('P0-8 & P0-9: Workbench users.sync, gateway auth (401/403), Web & Agent sharing ApprovalService', async () => {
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
    const sdk = moduleRef.get(WorkbenchClient);
    const userSvc = moduleRef.get(UserService);
    const templates = moduleRef.get(TemplateService);

    await app.init();
    const server = app.getHttpServer();

    // Seed admin + template + approver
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
      code: 'expense_tpl',
      name: '费用报销',
      formSchema: FORM_SCHEMA,
      flowRules: { stage_mgr: { mode: 'any', assigneeIds: [mgr.id] } },
      bpmnXml: SINGLE_STAGE_BPMN,
    });
    templates.publishTemplate(admin.role, tpl.id);

    // P0-8a: users.sync with version=2, then stale version=1 (ignored)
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
        version: '2',
        profile: { displayName: '李四-v2', email: 'lisi@example.com' },
      })
      .expect(204);

    await request(server)
      .put('/integration/users/1001')
      .set('x-workbench-gateway-actor', syncToken)
      .send({
        active: true,
        version: '1',
        profile: { displayName: '李四-旧版', email: 'old@example.com' },
      })
      .expect(204);

    const syncedUser = userSvc.getByWorkbenchId('1001');
    expect(syncedUser?.displayName).toBe('李四-v2');
    expect(syncedUser?.syncVersion).toBe(2);

    // P0-8b: Anonymous -> 401; Missing scope -> 403
    await request(server).get('/api/approvals').expect(401);
    await request(server).get('/api/actions/approvals').expect(401);

    const wrongScopeToken = signActionToken(
      '1002',
      'oa.approval.list',
      'GET',
      'wrong:scope',
    );
    await request(server)
      .get('/api/actions/approvals')
      .set('x-workbench-gateway-actor', wrongScopeToken)
      .expect(403);

    // P0-9: Web creates approval -> Agent lists & approves -> Web sees approved & gateway channel
    const empBrowserJwt = signBrowserToken('1001', '李四-v2');
    const createRes = await request(server)
      .post('/api/approvals')
      .set('x-workbench-user-assertion', empBrowserJwt)
      .set('x-workbench-user-id', '1001')
      .set('x-workbench-identity-mode', 'user')
      .send({
        templateId: tpl.id,
        formData: { title: '差旅报销', amount: 1200 },
      })
      .expect(201);

    const instanceId = createRes.body.instance.id as string;
    expect(createRes.body.instance.status).toBe('pending');

    const mgrListToken = signActionToken(
      '1002',
      'oa.approval.list',
      'GET',
      'oa:read',
    );
    const listRes = await request(server)
      .get('/api/actions/approvals')
      .set('x-workbench-gateway-actor', mgrListToken)
      .expect(200);
    expect(listRes.body.todoTasks).toHaveLength(1);
    const taskId = listRes.body.todoTasks[0].id as string;

    const mgrDecideToken = signActionToken(
      '1002',
      'oa.approval.decide',
      'POST',
      'oa:write',
    );
    const decideRes = await request(server)
      .post(`/api/actions/approvals/${instanceId}/decide`)
      .set('x-workbench-gateway-actor', mgrDecideToken)
      .send({ taskId, decision: 'approved', comment: 'Agent代批通过' })
      .expect(201);
    expect(decideRes.body.instance.status).toBe('approved');

    // Web reads back final state & gateway audit channel
    const webDetailRes = await request(server)
      .get(`/api/approvals/${instanceId}`)
      .set('x-workbench-user-assertion', empBrowserJwt)
      .set('x-workbench-user-id', '1001')
      .set('x-workbench-identity-mode', 'user')
      .expect(200);
    expect(webDetailRes.body.instance.status).toBe('approved');
    const actions = webDetailRes.body.auditLogs.map(
      (l: { channel: string; action: string }) => `${l.channel}:${l.action}`,
    );
    expect(actions).toEqual(['web:instance_created', 'gateway:task_approved']);

    await app.close();
    dbCtx.sqlite.close();
  });
});
