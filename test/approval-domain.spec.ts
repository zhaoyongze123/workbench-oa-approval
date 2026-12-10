import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { seedDefaultTemplates } from '../src/seed/seed-templates.js';
import { UserService } from '../src/workbench/user.service.js';
import { BpmnWorkflowAdapter } from '../src/workflow/bpmn-workflow.adapter.js';
import { isDevAuthEnabled } from '../src/workbench/browser-identity.guard.js';

const FORM_SCHEMA = {
  type: 'object',
  required: ['title', 'amount'],
  properties: {
    title: { type: 'string', minLength: 1 },
    amount: { type: 'number', minimum: 0 },
  },
};

function createTestUsers(users: UserService) {
  const admin = users.upsertLocalUser({
    id: 'u_admin',
    workbenchUserId: '1000',
    displayName: 'Admin',
    role: 'admin',
  });
  const reqUser = users.upsertLocalUser({
    id: 'u_req',
    workbenchUserId: '1001',
    displayName: '申请人',
  });
  const a1 = users.upsertLocalUser({
    id: 'u_a1',
    workbenchUserId: '1002',
    displayName: '审批人A',
  });
  const a2 = users.upsertLocalUser({
    id: 'u_a2',
    workbenchUserId: '1003',
    displayName: '审批人B',
  });
  const c1 = users.upsertLocalUser({
    id: 'u_c1',
    workbenchUserId: '1004',
    displayName: '被转交人C',
  });
  const d1 = users.upsertLocalUser({
    id: 'u_d1',
    workbenchUserId: '1005',
    displayName: '被转交人D',
  });
  return { admin, reqUser, a1, a2, c1, d1 };
}

describe('Approval Domain Hardening & Disk SQLite Persistence', () => {
  it('P0-1 regression: countersign + chained transfer completes without getting stuck', async () => {
    const dbCtx = createDatabase(':memory:');
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          workbench: { url: 'http://127.0.0.1:9999', audience: 'oa', allowInsecureLocalhost: true },
          applicationId: '101',
          dbContext: dbCtx,
        }),
      ],
    }).compile();

    const { admin, reqUser, a1, a2, c1, d1 } = createTestUsers(
      moduleRef.get(UserService),
    );
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);

    const tpl = templates.saveDraft(admin.role, {
      code: 'countersign_transfer',
      name: '会签转交测试',
      formSchema: FORM_SCHEMA,
      flowDefinition: {
        stages: [
          {
            id: 'stage_all',
            name: '双人会签',
            mode: 'all',
            assigneeIds: [a1.id, a2.id],
          },
        ],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

    const created = await approvals.createInstance(reqUser.id, {
      templateId: tpl.id,
      formData: { title: '合同用印', amount: 1000 },
    });

    const tA1 = created.tasks.find((t) => t.assigneeId === a1.id)!;
    const tA2 = created.tasks.find((t) => t.assigneeId === a2.id)!;

    // A1 -> C1 -> D1 (chained transfer)
    const tx1 = approvals.transferTask(a1.id, {
      instanceId: created.instance.id,
      taskId: tA1.id,
      targetUserId: c1.id,
    });
    const tx2 = approvals.transferTask(c1.id, {
      instanceId: created.instance.id,
      taskId: tx1.newTaskId,
      targetUserId: d1.id,
    });

    // B (a2) approves first -> stays pending waiting for D1
    const afterB = await approvals.decideTask(a2.id, {
      instanceId: created.instance.id,
      taskId: tA2.id,
      decision: 'approved',
    });
    expect(afterB.instance.status).toBe('pending');

    // D1 approves -> countersign completes!
    const afterD1 = await approvals.decideTask(d1.id, {
      instanceId: created.instance.id,
      taskId: tx2.newTaskId,
      decision: 'approved',
    });
    expect(afterD1.instance.status).toBe('approved');
    expect(afterD1.instance.currentStageId).toBeNull();
    // Ensure bpmnStateJson is never leaked in DTO
    expect('bpmnStateJson' in afterD1.instance).toBe(false);

    await moduleRef.close();
    dbCtx.sqlite.close();
  });

  it('P0-2 & P1-6: rejection reaches BPMN end_rejected, idempotency, pagination, withdraw, comment & template validation', async () => {
    const dbCtx = createDatabase(':memory:');
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          workbench: { url: 'http://127.0.0.1:9999', audience: 'oa', allowInsecureLocalhost: true },
          applicationId: '101',
          dbContext: dbCtx,
        }),
      ],
    }).compile();

    const { admin, reqUser, a1, a2 } = createTestUsers(moduleRef.get(UserService));
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);

    // Template validation: missing assignee rejected at publish
    const badTpl = templates.saveDraft(admin.role, {
      code: 'bad_assignee',
      name: '无效审批人',
      formSchema: FORM_SCHEMA,
      flowDefinition: {
        stages: [{ id: 's1', name: 'S1', mode: 'any', assigneeIds: ['non_existent'] }],
      },
    });
    await expect(templates.publishTemplate(admin.role, badTpl.id, badTpl.lockVersion)).rejects.toThrow(
      /审批人不存在/,
    );

    const seeded = await seedDefaultTemplates(templates, admin.role, a1.id, a2.id);

    // Idempotent creation
    const first = await approvals.createInstance(reqUser.id, {
      templateId: seeded.expense.id,
      formData: { title: '报销A', amount: 8000, category: '差旅费' },
      idempotencyKey: 'idem-001',
    });
    const second = await approvals.createInstance(reqUser.id, {
      templateId: seeded.expense.id,
      formData: { title: '报销A', amount: 8000, category: '差旅费' },
      idempotencyKey: 'idem-001',
    });
    expect(second.instance.id).toBe(first.instance.id);

    // Add comment & mark notification read
    const commented = approvals.addComment(reqUser.id, first.instance.id, '加急处理');
    expect(commented.comments).toHaveLength(1);
    expect(commented.comments[0].content).toBe('加急处理');

    const a1Notifs = approvals.listNotifications(a1.id, true);
    expect(a1Notifs).toHaveLength(2);
    for (const n of a1Notifs) {
      approvals.markNotificationRead(a1.id, n.id);
    }
    expect(approvals.listNotifications(a1.id, true)).toHaveLength(0);

    // Reject at stage 1 -> instance rejected & DB BPMN state is ended (no waiting tasks)
    const rejected = await approvals.decideTask(a1.id, {
      instanceId: first.instance.id,
      taskId: first.tasks[0].id,
      decision: 'rejected',
      comment: '发票缺失',
    });
    expect(rejected.instance.status).toBe('rejected');
    expect(rejected.instance.currentStageId).toBeNull();

    // Create second & withdraw
    const toWithdraw = await approvals.createInstance(reqUser.id, {
      templateId: seeded.general.id,
      formData: { subject: '测试撤回', details: '误提交' },
    });
    const withdrawn = approvals.withdrawInstance(reqUser.id, toWithdraw.instance.id);
    expect(withdrawn.instance.status).toBe('withdrawn');

    // Pagination & scope filter
    const page1 = approvals.listInstances(reqUser.id, {
      scope: 'initiated',
      limit: 1,
      offset: 0,
    });
    expect(page1.total).toBe(2);
    expect(page1.items).toHaveLength(1);
    expect('bpmnStateJson' in page1.items[0]).toBe(false);

    await moduleRef.close();
    dbCtx.sqlite.close();
  });

  it('Real disk SQLite persistence: process restart recovery & multi-connection CAS concurrency', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-disk-'));
    const dbFile = path.join(tmpDir, 'oa.sqlite');

    try {
      // Boot 1: create & pause instance on disk SQLite
      const db1 = createDatabase(dbFile);
      const mod1 = await Test.createTestingModule({
        imports: [
          AppModule.register({
            workbench: { url: 'http://127.0.0.1:9999', audience: 'oa', allowInsecureLocalhost: true },
            applicationId: '101',
            dbContext: db1,
          }),
        ],
      }).compile();

      const { admin, reqUser, a1, a2 } = createTestUsers(mod1.get(UserService));
      const templates1 = mod1.get(TemplateService);
      const approvals1 = mod1.get(ApprovalService);

      const tpl = templates1.saveDraft(admin.role, {
        code: 'disk_tpl',
        name: '磁盘持久化测试',
        formSchema: FORM_SCHEMA,
        flowDefinition: {
          stages: [
            { id: 'stage_1', name: '一审', mode: 'any', assigneeIds: [a1.id, a2.id] },
          ],
        },
      });
      await templates1.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

      const created = await approvals1.createInstance(reqUser.id, {
        templateId: tpl.id,
        formData: { title: '磁盘测试', amount: 100 },
      });
      const t1 = created.tasks.find((t) => t.assigneeId === a1.id)!;
      const t2 = created.tasks.find((t) => t.assigneeId === a2.id)!;

      // Shut down Boot 1 completely
      await mod1.close();
      db1.sqlite.close();

      // Boot 2 & Boot 3: two separate disk SQLite connections racing to approve the same instance
      const db2 = createDatabase(dbFile);
      const db3 = createDatabase(dbFile);
      const mod2 = await Test.createTestingModule({
        imports: [
          AppModule.register({
            workbench: { url: 'http://127.0.0.1:9999', audience: 'oa', allowInsecureLocalhost: true },
            applicationId: '101',
            dbContext: db2,
          }),
        ],
      }).compile();
      const mod3 = await Test.createTestingModule({
        imports: [
          AppModule.register({
            workbench: { url: 'http://127.0.0.1:9999', audience: 'oa', allowInsecureLocalhost: true },
            applicationId: '101',
            dbContext: db3,
          }),
        ],
      }).compile();

      const appSvc2 = mod2.get(ApprovalService);
      const appSvc3 = mod3.get(ApprovalService);

      const race = await Promise.allSettled([
        appSvc2.decideTask(a1.id, {
          instanceId: created.instance.id,
          taskId: t1.id,
          decision: 'approved',
        }),
        appSvc3.decideTask(a2.id, {
          instanceId: created.instance.id,
          taskId: t2.id,
          decision: 'approved',
        }),
      ]);

      expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(race.filter((r) => r.status === 'rejected')).toHaveLength(1);

      const verified = appSvc2.getInstance(reqUser.id, created.instance.id);
      expect(verified.instance.status).toBe('approved');
      expect(verified.instance.lockVersion).toBe(1);

      await mod2.close();
      await mod3.close();
      db2.sqlite.close();
      db3.sqlite.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Milestone 2 fixes: template publish CAS 409, draft isolation, withdraw BPMN termination & idempotency payload mismatch 409', async () => {
    const dbCtx = createDatabase(':memory:');
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          workbench: { url: 'http://127.0.0.1:9999', audience: 'oa', allowInsecureLocalhost: true },
          applicationId: '101',
          dbContext: dbCtx,
        }),
      ],
    }).compile();

    const { admin, reqUser, a1, a2 } = createTestUsers(moduleRef.get(UserService));
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);
    const bpmn = moduleRef.get(BpmnWorkflowAdapter);

    // 1) Concurrent template publish CAS protection
    const tpl = templates.saveDraft(admin.role, {
      code: 'cas_pub',
      name: '并发发布测试',
      formSchema: FORM_SCHEMA,
      flowDefinition: {
        stages: [{ id: 's1', name: '一审', mode: 'any', assigneeIds: [a1.id] }],
      },
    });
    const staleLockVersion = tpl.lockVersion;
    const v1 = await templates.publishTemplate(admin.role, tpl.id, staleLockVersion);
    expect(v1.versionNo).toBe(1);
    await expect(
      templates.publishTemplate(admin.role, tpl.id, staleLockVersion),
    ).rejects.toThrow(/并发发布/);

    // 2) Draft isolation: edit draft without publishing -> requesters still see v1
    templates.saveDraft(admin.role, {
      templateId: tpl.id,
      expectedLockVersion: templates.getTemplateById(tpl.id).lockVersion,
      code: 'cas_pub',
      name: '未发布草稿名称',
      formSchema: {
        type: 'object',
        required: ['title', 'amount', 'newSecretField'],
        properties: {
          title: { type: 'string' },
          amount: { type: 'number' },
          newSecretField: { type: 'string' },
        },
      },
      flowDefinition: {
        stages: [{ id: 's1', name: '一审', mode: 'any', assigneeIds: [a2.id] }],
      },
    });

    const publishedForUser = templates.listPublishedTemplates();
    expect(publishedForUser).toHaveLength(1);
    expect(publishedForUser[0].versionNo).toBe(1);
    expect(
      (publishedForUser[0].formSchema.properties as Record<string, unknown>)
        .newSecretField,
    ).toBeUndefined();

    // 3) Idempotency payload mismatch -> 409 Conflict
    const inst1 = await approvals.createInstance(reqUser.id, {
      templateId: tpl.id,
      formData: { title: '报销1', amount: 100 },
      idempotencyKey: 'k-check-1',
    });
    await expect(
      approvals.createInstance(reqUser.id, {
        templateId: tpl.id,
        formData: { title: '报销2-不同载荷', amount: 999 },
        idempotencyKey: 'k-check-1',
      }),
    ).rejects.toThrow(/不同的审批请求内容/);

    // 4) Withdraw terminates BPMN snapshot so stale snapshot cannot be signaled
    approvals.withdrawInstance(reqUser.id, inst1.instance.id);
    const rawRow = dbCtx.sqlite
      .prepare('SELECT bpmn_state_json FROM approval_instances WHERE id = ?')
      .get(inst1.instance.id) as { bpmn_state_json: string };
    expect(JSON.parse(rawRow.bpmn_state_json).terminated).toBe(true);
    await expect(
      bpmn.signalStage(rawRow.bpmn_state_json, 's1', { approved: true }),
    ).rejects.toThrow(/terminated BPMN snapshot/);

    await moduleRef.close();
    dbCtx.sqlite.close();
  });

  it('Production guard, bootstrap admin, manager/role approver rules & server-side search', async () => {
    // 1) NODE_ENV=production forces dev auth off even if OA_DEV_AUTH=true
    const origEnv = process.env.NODE_ENV;
    const origDev = process.env.OA_DEV_AUTH;
    const origAdmins = process.env.OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS;
    try {
      process.env.NODE_ENV = 'production';
      process.env.OA_DEV_AUTH = 'true';
      expect(isDevAuthEnabled()).toBe(false);
    } finally {
      process.env.NODE_ENV = origEnv;
      process.env.OA_DEV_AUTH = origDev;
    }

    const dbCtx = createDatabase(':memory:');
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          workbench: { url: 'http://127.0.0.1:9999', audience: 'oa', allowInsecureLocalhost: true },
          applicationId: '101',
          dbContext: dbCtx,
        }),
      ],
    }).compile();

    const users = moduleRef.get(UserService);
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);

    try {
      process.env.OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS = '9001';
      const bootstrapAdmin = users.ensureByWorkbenchId('9001', 'SuperAdmin');
      expect(bootstrapAdmin.role).toBe('admin');
    } finally {
      process.env.OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS = origAdmins;
    }

    const mgr = users.upsertLocalUser({
      id: 'u_mgr',
      workbenchUserId: '1002',
      displayName: '直属主管',
      role: 'finance_reviewer',
    });
    const fin2 = users.upsertLocalUser({
      id: 'u_fin2',
      workbenchUserId: '1003',
      displayName: '财务2',
      role: 'finance_reviewer',
    });
    const empWithMgr = users.upsertLocalUser({
      id: 'u_emp_mgr',
      workbenchUserId: '1004',
      displayName: '有主管员工',
      managerId: mgr.id,
    });
    const empNoMgr = users.upsertLocalUser({
      id: 'u_emp_nomgr',
      workbenchUserId: '1005',
      displayName: '无主管员工',
    });

    const mgrAndRoleTpl = templates.saveDraft('admin', {
      code: 'mgr_role_tpl',
      name: '主管+角色会签',
      formSchema: FORM_SCHEMA,
      flowDefinition: {
        stages: [
          {
            id: 'stage_mgr',
            name: '直属主管',
            mode: 'any',
            assigneeType: 'manager',
            assigneeIds: [],
          },
          {
            id: 'stage_role',
            name: '财务会签',
            mode: 'all',
            assigneeType: 'role',
            assigneeIds: [],
            assigneeRole: 'finance_reviewer',
          },
        ],
      },
    });
    await templates.publishTemplate(
      'admin',
      mgrAndRoleTpl.id,
      mgrAndRoleTpl.lockVersion,
    );

    // Missing manager -> rejected with clear error
    await expect(
      approvals.createInstance(empNoMgr.id, {
        templateId: mgrAndRoleTpl.id,
        formData: { title: '无主管测试', amount: 100 },
      }),
    ).rejects.toThrow(/未配置直属主管/);

    // With manager -> routes to mgr -> advances to 2-member role countersign (mgr + fin2)
    const inst = await approvals.createInstance(empWithMgr.id, {
      templateId: mgrAndRoleTpl.id,
      formData: { title: '服务器采购-关键词XYZ', amount: 2000 },
    });
    expect(inst.tasks).toHaveLength(1);
    expect(inst.tasks[0].assigneeId).toBe(mgr.id);

    const afterMgr = await approvals.decideTask(mgr.id, {
      instanceId: inst.instance.id,
      taskId: inst.tasks[0].id,
      decision: 'approved',
    });
    const roleTasks = afterMgr.tasks.filter((t) => t.stageId === 'stage_role');
    expect(roleTasks).toHaveLength(2);
    expect(roleTasks.map((t) => t.assigneeId).sort()).toEqual([fin2.id, mgr.id].sort());

    // Server-side search across DB
    await approvals.createInstance(empWithMgr.id, {
      templateId: mgrAndRoleTpl.id,
      formData: { title: '其他单据', amount: 100 },
    });
    const searched = approvals.listInstances(empWithMgr.id, {
      scope: 'initiated',
      search: '关键词XYZ',
      limit: 10,
      offset: 0,
    });
    expect(searched.total).toBe(1);
    expect(searched.items[0].id).toBe(inst.instance.id);

    await moduleRef.close();
    dbCtx.sqlite.close();
  });
});
