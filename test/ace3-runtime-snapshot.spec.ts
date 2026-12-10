import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { ApproverResolver } from '../src/approval/approver-resolver.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import {
  approvalTemplateVersions,
  approvalTemplates,
  users,
} from '../src/db/schema.js';
import { UserService } from '../src/workbench/user.service.js';

const contexts: Array<ReturnType<typeof createDatabase>> = [];
const moduleRefs: Array<{ close: () => Promise<void> }> = [];

function createModule() {
  const dbCtx = createDatabase(':memory:');
  contexts.push(dbCtx);
  return Test.createTestingModule({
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
  })
    .compile()
    .then((moduleRef) => {
      moduleRefs.push(moduleRef);
      return { dbCtx, moduleRef };
    });
}

afterEach(async () => {
  await Promise.all(moduleRefs.splice(0).map((moduleRef) => moduleRef.close()));
  contexts.splice(0).forEach((dbCtx) => dbCtx.sqlite.close());
});

describe('ACE-3 runtime checkpoints and published design snapshots', () => {
  it('restores full design snapshots, preserves effective launch policy, and requires explicit legacy form-only restore', async () => {
    const { dbCtx, moduleRef } = await createModule();
    const usersService = moduleRef.get(UserService);
    const templates = moduleRef.get(TemplateService);
    const admin = usersService.upsertLocalUser({
      id: 'snapshot_admin',
      workbenchUserId: 'snapshot-wb-admin',
      displayName: '模板管理员',
      role: 'admin',
    });
    const approver = usersService.upsertLocalUser({
      id: 'snapshot_approver',
      workbenchUserId: 'snapshot-wb-approver',
      displayName: '审批人',
    });
    const flow = (stageId: string) => ({
      schemaVersion: 2 as const,
      nodes: [
        { id: 'start_1', kind: 'start' as const, data: { title: '发起' } },
        {
          id: stageId,
          kind: 'approval' as const,
          data: {
            title: '审批节点',
            assigneeType: 'users' as const,
            assigneeIds: [approver.id],
            mode: 'any' as const,
          },
        },
        { id: 'end_1', kind: 'end' as const, data: { title: '结束' } },
      ],
    });

    const original = templates.saveDraft(admin.role, {
      code: 'snapshot_template',
      name: '采购申请',
      description: '原始说明',
      category: '采购',
      formSchema: {
        type: 'object',
        properties: { title: { type: 'string' }, amount: { type: 'number' } },
      },
      uiSchema: { amount: { 'ui:widget': 'updown' } },
      flowDefinition: flow('stage_original'),
    });
    await templates.publishTemplate(admin.role, original.id, original.lockVersion);
    const originalVersion = templates.listTemplateVersions(admin.role, original.id)[0]!;

    templates.setLaunchPolicy(admin.role, original.id, {
      mode: 'restricted',
      allowedUserIds: [approver.id],
    });
    const currentDraft = templates.getTemplateById(original.id);
    const changed = templates.saveDraft(admin.role, {
      templateId: original.id,
      expectedLockVersion: currentDraft.lockVersion,
      code: original.code,
      name: '差旅申请',
      description: '当前说明',
      category: '差旅',
      formSchema: {
        type: 'object',
        properties: { destination: { type: 'string' } },
      },
      uiSchema: { destination: { 'ui:placeholder': '请输入目的地' } },
      flowDefinition: flow('stage_changed'),
    });

    const fullRestored = templates.restoreVersionToDraft(
      admin.role,
      original.id,
      originalVersion.id,
      changed.lockVersion,
      'full',
    );
    expect(fullRestored.name).toBe('采购申请');
    expect(fullRestored.description).toBe('原始说明');
    expect(fullRestored.category).toBe('采购');
    expect(fullRestored.formSchema).toHaveProperty('properties.amount');
    expect(fullRestored.flowConfig).toMatchObject({
      schemaVersion: 2,
      nodes: expect.arrayContaining([expect.objectContaining({ id: 'stage_original' })]),
    });
    expect(fullRestored.launchPolicy).toEqual({
      mode: 'restricted',
      allowedUserIds: [approver.id],
      allowedGroupIds: [],
    });
    expect(fullRestored.effectiveLaunchPolicyPreserved).toBe(true);

    const currentAfterFullRestore = templates.getTemplateById(original.id);
    templates.saveDraft(admin.role, {
      templateId: original.id,
      expectedLockVersion: currentAfterFullRestore.lockVersion,
      code: original.code,
      name: '当前名称',
      description: '当前流程保留',
      category: '当前分类',
      formSchema: {
        type: 'object',
        properties: { current: { type: 'boolean' } },
      },
      uiSchema: {},
      flowDefinition: flow('stage_keep'),
    });
    dbCtx.db
      .update(approvalTemplateVersions)
      .set({ designSnapshotJson: null })
      .where(eq(approvalTemplateVersions.id, originalVersion.id))
      .run();

    const currentBeforePartial = templates.getTemplateById(original.id);
    expect(() =>
      templates.restoreVersionToDraft(
        admin.role,
        original.id,
        originalVersion.id,
        currentBeforePartial.lockVersion,
      ),
    ).toThrow(/没有完整流程设计快照/);
    const partial = templates.restoreVersionToDraft(
      admin.role,
      original.id,
      originalVersion.id,
      currentBeforePartial.lockVersion,
      'form-only',
    );
    expect(partial.restoredMode).toBe('form-only');
    expect(partial.name).toBe('当前名称');
    expect(partial.formSchema).toHaveProperty('properties.amount');
    expect(partial.flowConfig).toMatchObject({
      nodes: expect.arrayContaining([expect.objectContaining({ id: 'stage_keep' })]),
    });
  });

  it('runs more than twenty explicitly configured auto-pass nodes and reports complete preview status', async () => {
    const { moduleRef } = await createModule();
    const usersService = moduleRef.get(UserService);
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);
    const admin = usersService.upsertLocalUser({
      id: 'budget_admin',
      workbenchUserId: 'budget-wb-admin',
      displayName: '管理员',
      role: 'admin',
    });
    const requester = usersService.upsertLocalUser({
      id: 'budget_requester',
      workbenchUserId: 'budget-wb-requester',
      displayName: '发起人',
    });
    const approvalNodes = Array.from({ length: 24 }, (_, index) => ({
      id: `stage_${index + 1}`,
      kind: 'approval' as const,
      data: {
        title: `自动节点${index + 1}`,
        assigneeType: 'users' as const,
        assigneeIds: [],
        mode: 'any' as const,
        emptyApproverPolicy: 'auto_pass' as const,
      },
    }));
    const template = templates.saveDraft(admin.role, {
      code: 'budget_auto_pass',
      name: '长自动流程',
      formSchema: { type: 'object', properties: { title: { type: 'string' } } },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_1', kind: 'start', data: { title: '发起' } },
          ...approvalNodes,
          { id: 'end_1', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, template.id, template.lockVersion);

    const preview = await approvals.previewFlow(requester.id, {
      templateId: template.id,
      formData: { title: '预算' },
    });
    expect(preview.status).toBe('complete');
    expect(preview.truncated).toBe(false);
    expect(preview.stages).toHaveLength(24);

    const created = await approvals.createInstance(requester.id, {
      templateId: template.id,
      formData: { title: '预算' },
    });
    expect(created.instance.status).toBe('approved');
    expect(created.auditLogs.filter((log) => log.action === 'stage_auto_passed')).toHaveLength(24);
  });

  it('rejects implicit auto-pass when all OA and Workbench admins are inactive', async () => {
    const { dbCtx, moduleRef } = await createModule();
    const usersService = moduleRef.get(UserService);
    const resolver = moduleRef.get(ApproverResolver);
    const admin = usersService.upsertLocalUser({
      id: 'fallback_admin',
      workbenchUserId: 'fallback-wb-admin',
      displayName: '管理员',
      role: 'admin',
    });
    const requester = usersService.upsertLocalUser({
      id: 'fallback_requester',
      workbenchUserId: 'fallback-wb-requester',
      displayName: '发起人',
    });
    const rule = {
      nodeId: 'stage_fallback',
      assigneeType: 'manager' as const,
      assigneeIds: [],
      emptyApproverPolicy: 'admin' as const,
      duplicatePolicy: 'keep' as const,
    };
    expect(
      resolver.resolveStageApprovers({
        rule,
        requesterId: requester.id,
        formData: {},
        priorApprovedUserIds: new Set(),
      }).assigneeIds,
    ).toEqual([admin.id]);
    dbCtx.db
      .update(users)
      .set({ isActive: 0, platformActive: 0 })
      .where(eq(users.id, admin.id))
      .run();
    expect(() =>
      resolver.resolveStageApprovers({
        rule,
        requesterId: requester.id,
        formData: {},
        priorApprovedUserIds: new Set(),
      }),
    ).toThrow(/没有有效的管理员兜底人/);
    expect(
      resolver.resolveStageApprovers({
        ...{
          rule: { ...rule, emptyApproverPolicy: 'auto_pass' as const },
          requesterId: requester.id,
          formData: {},
          priorApprovedUserIds: new Set<string>(),
        },
      }).autoPassedReason,
    ).toBe('empty_approver_auto_pass');
  });

  it('applies migration 0009 to an existing 0000-0008 database without losing rows', () => {
    const repoRoot = process.cwd();
    const migrationsRoot = path.join(repoRoot, 'drizzle');
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-ace3-migration-'));
    const oldMigrations = path.join(tempRoot, 'migrations');
    fs.mkdirSync(path.join(oldMigrations, 'meta'), { recursive: true });
    const journal = JSON.parse(
      fs.readFileSync(path.join(migrationsRoot, 'meta/_journal.json'), 'utf8'),
    ) as { entries: Array<{ idx: number; tag: string }>; [key: string]: unknown };
    const oldEntries = journal.entries.filter((entry) => entry.idx < 9);
    for (const entry of oldEntries) {
      fs.copyFileSync(
        path.join(migrationsRoot, `${entry.tag}.sql`),
        path.join(oldMigrations, `${entry.tag}.sql`),
      );
    }
    fs.writeFileSync(
      path.join(oldMigrations, 'meta/_journal.json'),
      JSON.stringify({ ...journal, entries: oldEntries }, null, 2),
    );

    const dbFile = path.join(tempRoot, 'existing.sqlite');
    const legacy = createDatabase(dbFile, oldMigrations);
    const now = new Date().toISOString();
    legacy.sqlite
      .prepare(
        `INSERT INTO users (id, workbench_user_id, display_name, updated_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run('legacy_user', 'legacy-wb-user', '保留用户', now);
    legacy.sqlite
      .prepare(
        `INSERT INTO approval_templates
         (id, code, name, draft_form_schema_json, draft_flow_config_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('legacy_template', 'legacy_template', '保留模板', '{}', '{}', now, now);
    legacy.sqlite
      .prepare(
        `INSERT INTO approval_template_versions
         (id, template_id, version_no, form_schema_json, ui_schema_json, flow_rules_json,
          flow_schema_version, bpmn_xml, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('legacy_version', 'legacy_template', 1, '{}', '{}', '{}', 1, '<definitions />', now);
    legacy.sqlite.close();

    const upgraded = createDatabase(dbFile);
    try {
      expect(
        upgraded.db.select().from(users).where(eq(users.id, 'legacy_user')).get()
          ?.displayName,
      ).toBe('保留用户');
      expect(
        upgraded.db
          .select()
          .from(approvalTemplates)
          .where(eq(approvalTemplates.id, 'legacy_template'))
          .get()?.name,
      ).toBe('保留模板');
      expect(
        upgraded.db
          .select()
          .from(approvalTemplateVersions)
          .where(eq(approvalTemplateVersions.id, 'legacy_version'))
          .get()?.designSnapshotJson,
      ).toBeNull();
      const indexNames = upgraded.sqlite
        .prepare("PRAGMA index_list('users')")
        .all()
        .map((row) => (row as { name: string }).name);
      expect(indexNames).toContain('idx_users_department_active_display_id');
      expect(indexNames).toContain('idx_users_manager_active_display_id');
      expect(
        upgraded.sqlite
          .prepare("PRAGMA index_list('approval_templates')")
          .all()
          .map((row) => (row as { name: string }).name),
      ).toContain('idx_templates_status_enabled_name_id');
      expect(
        upgraded.sqlite
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='approval_workflow_checkpoints'")
          .get(),
      ).toBeTruthy();
    } finally {
      upgraded.sqlite.close();
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
