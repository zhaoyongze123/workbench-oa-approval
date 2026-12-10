import { ForbiddenException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { TemplateQueryService } from '../src/approval/template-query.service.js';
import {
  canLaunchWithPolicy,
  parseLaunchPolicyStrict,
} from '../src/approval/launch-policy.js';
import { createDatabase } from '../src/db/database.js';
import {
  approvalTemplates,
  approvalTemplateVersions,
  departments,
  userGroupMembers,
  userGroups,
  users,
} from '../src/db/schema.js';
import { DirectoryService } from '../src/users/directory.service.js';

describe('Agent resource query services', () => {
  it('searches people, departments and groups in bounded batches with stable pages and minimum fields', () => {
    const dbCtx = createDatabase(':memory:');
    insertUser(dbCtx, 'member', 'member', 'member', '已登录员工');
    insertUser(dbCtx, 'boss', 'boss', 'member', '有效主管');
    insertUser(dbCtx, 'disabled-boss', 'disabled-boss', 'member', '停用主管', 0);
    insertUser(dbCtx, 'same-a', 'same-a', 'member', '同名员工', 1, 'dept-a', 'boss');
    insertUser(
      dbCtx,
      'same-b',
      'same-b',
      'member',
      '同名员工',
      1,
      'dept-a',
      'disabled-boss',
    );
    insertUser(dbCtx, 'inactive', 'inactive', 'member', '同名员工', 0, 'dept-a');
    insertUser(
      dbCtx,
      'platform-inactive',
      'platform-inactive',
      'member',
      '同名员工',
      1,
      'dept-a',
    );
    dbCtx.db
      .update(users)
      .set({ platformActive: 0 })
      .where(eq(users.id, 'platform-inactive'))
      .run();
    for (let index = 0; index < 30; index += 1) {
      insertUser(
        dbCtx,
        `expanded-${index.toString().padStart(2, '0')}`,
        `expanded-${index}`,
        'member',
        `扩容员工 ${index.toString().padStart(2, '0')}`,
        1,
        'dept-a',
      );
    }
    dbCtx.db
      .insert(departments)
      .values([
        {
          id: 'dept-a',
          name: '研发部',
          parentId: null,
          headUserId: 'boss',
          createdAt: '1',
          updatedAt: '1',
        },
        {
          id: 'dept-b',
          name: '研发部门',
          parentId: 'dept-a',
          headUserId: 'disabled-boss',
          createdAt: '1',
          updatedAt: '1',
        },
      ])
      .run();
    dbCtx.db
      .insert(userGroups)
      .values([
        {
          id: 'group-a',
          name: '审批组',
          description: '内部描述不返回',
          createdAt: '1',
          updatedAt: '1',
        },
      ])
      .run();
    dbCtx.db
      .insert(userGroupMembers)
      .values([
        { id: 'gm-a', groupId: 'group-a', userId: 'same-a', addedAt: '1' },
        { id: 'gm-b', groupId: 'group-a', userId: 'same-b', addedAt: '1' },
      ])
      .run();

    const directory = new DirectoryService(dbCtx);
    const executed: string[] = [];
    const originalPrepare = dbCtx.sqlite.prepare.bind(dbCtx.sqlite);
    dbCtx.sqlite.prepare = ((sqlText: string) => {
      const statement = originalPrepare(sqlText);
      const originalAll = statement.all.bind(statement);
      const originalGet = statement.get.bind(statement);
      statement.all = (...args: unknown[]) => {
        executed.push(sqlText);
        return originalAll(...args);
      };
      statement.get = (...args: unknown[]) => {
        executed.push(sqlText);
        return originalGet(...args);
      };
      return statement;
    }) as typeof dbCtx.sqlite.prepare;
    let result: ReturnType<DirectoryService['search']>;
    try {
      result = directory.search({
        queries: [
          {
            kind: 'person',
            query: '同名',
            departmentId: 'dept-a',
            managerId: 'boss',
            groupId: 'group-a',
            limit: 1,
          },
          { kind: 'department', query: '研发', limit: 1 },
          { kind: 'user_group', query: '审批' },
        ],
      });
      expect(executed).toHaveLength(6); // 每类一条计数与一条分页读取，候选规模不增加 SQL 数。
    } finally {
      dbCtx.sqlite.prepare = originalPrepare;
    }

    expect(result.results[0]).toMatchObject({
      kind: 'person',
      items: [
        {
          id: 'same-a',
          name: '同名员工',
          departmentId: 'dept-a',
          departmentName: '研发部',
          managerId: 'boss',
        },
      ],
      total: 1,
      nextOffset: null,
    });
    expect(result.results[0].items[0]).not.toHaveProperty('email');
    expect(result.results[0].items[0]).not.toHaveProperty('workbenchUserId');
    expect(result.results[0].items[0]).not.toHaveProperty('role');
    expect(result.results[1]).toMatchObject({
      items: [{ id: 'dept-a', name: '研发部', headUserId: 'boss' }],
      total: 2,
      nextOffset: 1,
    });
    expect(result.results[2]).toMatchObject({
      items: [{ id: 'group-a', name: '审批组' }],
      total: 1,
      nextOffset: null,
    });
    expect(result.results[2].items[0]).not.toHaveProperty('description');

    const expanded = directory.search({
      queries: [{ kind: 'person', query: '扩容员工', limit: 5 }],
    });
    expect(expanded.results[0].items[0].id).toBe('expanded-00');
    expect(expanded.results[0]).toMatchObject({ total: 30, nextOffset: 5 });
    const inactiveCandidates = directory
      .search({
        queries: [{ kind: 'person', query: '同名', limit: 20 }],
      })
      .results[0].items.map((item) => item.id);
    expect(inactiveCandidates).not.toContain('inactive');
    expect(inactiveCandidates).not.toContain('platform-inactive');

    const secondPage = directory.search({
      queries: [
        { kind: 'person', query: '同名', departmentId: 'dept-a', limit: 1, offset: 1 },
      ],
    });
    expect(secondPage.results[0]).toMatchObject({
      items: [{ id: 'same-b', name: '同名员工', managerId: null }],
      total: 2,
      nextOffset: null,
    });

    expect(() =>
      directory.search({
        queries: Array.from({ length: 20 }, () => ({
          kind: 'person' as const,
          query: 'a',
          limit: 6,
        })),
      }),
    ).toThrow();
    dbCtx.sqlite.close();
  });

  it('keeps available-template ACL in SQL before pagination, splits sections and protects history', () => {
    const dbCtx = createDatabase(':memory:');
    insertUser(dbCtx, 'member', 'member', 'member', '成员');
    insertUser(dbCtx, 'admin', 'admin', 'admin', '管理员');
    insertUser(dbCtx, 'other', 'other', 'member', '其他成员');
    dbCtx.db
      .insert(userGroups)
      .values([
        {
          id: 'group-a',
          name: '审批组',
          description: '',
          createdAt: '1',
          updatedAt: '1',
        },
      ])
      .run();
    dbCtx.db
      .insert(userGroupMembers)
      .values([{ id: 'gm-member', groupId: 'group-a', userId: 'member', addedAt: '1' }])
      .run();

    insertTemplate(dbCtx, 'open', 'all', 'published', 1, 1, { mode: 'all' });
    insertTemplate(dbCtx, 'group-allowed', 'group', 'published', 1, 1, {
      mode: 'restricted',
      allowedGroupIds: ['group-a'],
    });
    insertTemplate(dbCtx, 'other-only', 'other', 'published', 1, 1, {
      mode: 'restricted',
      allowedUserIds: ['other'],
    });
    insertTemplate(
      dbCtx,
      'corrupt-policy',
      'corrupt',
      'published',
      1,
      1,
      null,
      '{broken',
    );
    insertTemplate(dbCtx, 'invalid-mode', 'invalid-mode', 'published', 1, 1, {
      mode: 'everyone',
    });
    insertTemplate(dbCtx, 'invalid-user-shape', 'invalid-user-shape', 'published', 1, 1, {
      mode: 'restricted',
      allowedUserIds: 'member',
    });
    insertTemplate(dbCtx, 'invalid-user-entry', 'invalid-user-entry', 'published', 1, 1, {
      mode: 'restricted',
      allowedUserIds: [12],
    });
    insertTemplate(
      dbCtx,
      'invalid-group-entry',
      'invalid-group-entry',
      'published',
      1,
      1,
      {
        mode: 'restricted',
        allowedGroupIds: [null],
      },
    );
    insertTemplate(dbCtx, 'disabled', 'disabled', 'published', 0, 1, { mode: 'all' });
    insertTemplate(dbCtx, 'draft', 'draft', 'draft', 1, 0, { mode: 'all' });
    for (let index = 0; index < 25; index += 1) {
      insertTemplate(
        dbCtx,
        `page-${index.toString().padStart(2, '0')}`,
        `分页模板 ${index.toString().padStart(2, '0')}`,
        'published',
        1,
        1,
        { mode: 'all' },
      );
    }

    const service = new TemplateQueryService(dbCtx);
    const available = service.search(
      { id: 'member', role: 'member' },
      { mode: 'available', query: '分页模板', limit: 7, offset: 0 },
    );
    expect(available.items).toHaveLength(7);
    expect(available.total).toBe(25);
    expect(available.nextOffset).toBe(7);
    expect(available.items[0].name).toBe('分页模板 00');
    expect(available.items[0]).not.toHaveProperty('formSchema');
    expect(available.items[0]).not.toHaveProperty('launchPolicy');

    const launchableIds = service
      .search({ id: 'member', role: 'member' }, { mode: 'available', limit: 100 })
      .items.map((item) => item.id);
    expect(launchableIds).toContain('open');
    expect(launchableIds).toContain('group-allowed');
    expect(launchableIds).not.toContain('other-only');
    expect(launchableIds).not.toContain('corrupt-policy');
    expect(launchableIds).not.toContain('invalid-mode');
    expect(launchableIds).not.toContain('invalid-user-shape');
    expect(launchableIds).not.toContain('invalid-user-entry');
    expect(launchableIds).not.toContain('invalid-group-entry');
    expect(launchableIds).not.toContain('disabled');

    expect(() =>
      service.search(
        { id: 'member', role: 'member' },
        { mode: 'admin', status: 'draft' },
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      service.get(
        { id: 'member', role: 'member' },
        { templateId: 'draft', view: 'draft', sections: ['metadata'] },
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      service.get(
        { id: 'member', role: 'member' },
        { templateId: 'open', view: 'published', sections: ['flow'] },
      ),
    ).toThrow(ForbiddenException);

    const memberView = service.get(
      { id: 'member', role: 'member' },
      { templateId: 'open', view: 'published', sections: ['metadata', 'form', 'ui'] },
    );
    expect(memberView.sections).toHaveProperty('form');
    expect(memberView.sections).toHaveProperty('ui');
    expect(memberView.sections).not.toHaveProperty('flow');
    expect(memberView.sections).not.toHaveProperty('launchPolicy');

    const adminDraft = service.get(
      { id: 'admin', role: 'admin' },
      {
        templateId: 'draft',
        view: 'draft',
        sections: ['metadata', 'form', 'ui', 'flow', 'launchPolicy'],
      },
    );
    expect(adminDraft.sections).toHaveProperty('flow');
    expect(adminDraft.sections).toHaveProperty('launchPolicy');
    const adminHistory = service.get(
      { id: 'admin', role: 'admin' },
      {
        templateId: 'open',
        view: 'version',
        versionId: 'version-open',
        sections: ['metadata', 'form', 'ui', 'flow'],
      },
    );
    expect(adminHistory.sections).toMatchObject({
      flow: { available: false, reason: 'legacy_snapshot_unavailable' },
      metadata: { metadataSource: 'current-template' },
      form: { available: true, source: 'legacy-version' },
      ui: { available: true, source: 'legacy-version' },
    });
    expect(JSON.stringify(adminHistory)).not.toContain('bpmnXml');
    expect(() =>
      service.get(
        { id: 'other', role: 'admin' },
        { templateId: 'open', view: 'published', sections: ['metadata'] },
      ),
    ).toThrow(ForbiddenException);
    dbCtx.sqlite.close();
  });

  it('uses a bounded SQL query count independent of returned template count and fails closed on invalid policy', () => {
    const dbCtx = createDatabase(':memory:');
    insertUser(dbCtx, 'member', 'member', 'member', '成员');
    for (let index = 0; index < 40; index += 1) {
      insertTemplate(dbCtx, `budget-${index}`, `预算模板 ${index}`, 'published', 1, 1, {
        mode: 'all',
      });
    }
    const executed: string[] = [];
    const originalPrepare = dbCtx.sqlite.prepare.bind(dbCtx.sqlite);
    dbCtx.sqlite.prepare = ((sqlText: string) => {
      const statement = originalPrepare(sqlText);
      const originalAll = statement.all.bind(statement);
      const originalGet = statement.get.bind(statement);
      statement.all = (...args: unknown[]) => {
        executed.push(sqlText);
        return originalAll(...args);
      };
      statement.get = (...args: unknown[]) => {
        executed.push(sqlText);
        return originalGet(...args);
      };
      return statement;
    }) as typeof dbCtx.sqlite.prepare;
    try {
      const result = new TemplateQueryService(dbCtx).search(
        { id: 'member', role: 'member' },
        { mode: 'available', limit: 20 },
      );
      expect(result.items).toHaveLength(20);
      expect(executed).toHaveLength(3); // Actor + permission-scoped count + joined page; no per-template reads.
      expect(executed.some((query) => query.includes('json_each'))).toBe(true);
    } finally {
      dbCtx.sqlite.prepare = originalPrepare;
    }

    const invalid = parseLaunchPolicyStrict('{bad json');
    expect(invalid).toBeNull();
    expect(parseLaunchPolicyStrict('')).toBeNull();
    expect(parseLaunchPolicyStrict('{"mode":"unknown"}')).toBeNull();
    expect(
      parseLaunchPolicyStrict('{"mode":"restricted","allowedUserIds":"member"}'),
    ).toBeNull();
    expect(
      parseLaunchPolicyStrict('{"mode":"restricted","allowedUserIds":[4]}'),
    ).toBeNull();
    expect(
      parseLaunchPolicyStrict('{"mode":"restricted","allowedGroupIds":[null]}'),
    ).toBeNull();
    expect(canLaunchWithPolicy(invalid, 'member', new Set())).toBe(false);
    const valid = parseLaunchPolicyStrict(
      '{"mode":"restricted","allowedGroupIds":["g"]}',
    );
    expect(canLaunchWithPolicy(valid, 'member', new Set(['g']))).toBe(true);
    dbCtx.sqlite.close();
  });
});

function insertUser(
  dbCtx: ReturnType<typeof createDatabase>,
  id: string,
  workbenchUserId: string,
  role: string,
  displayName: string,
  isActive = 1,
  departmentId: string | null = null,
  managerId: string | null = null,
) {
  dbCtx.db
    .insert(users)
    .values({
      id,
      workbenchUserId,
      displayName,
      email: `${id}@example.test`,
      department: '',
      departmentId,
      role,
      roleSource: 'member',
      isActive,
      platformActive: 1,
      managerId,
      syncVersion: 0,
      workbenchSyncVersion: '1',
      lastSyncedAt: null,
      updatedAt: '1',
    })
    .run();
}

function insertTemplate(
  dbCtx: ReturnType<typeof createDatabase>,
  id: string,
  name: string,
  status: 'draft' | 'published',
  enabled: number,
  latestVersionNo: number,
  policy: unknown,
  rawPolicy?: string,
) {
  const flow = JSON.stringify({
    stages: [],
    draftName: `${name}草稿`,
    draftDescription: '草稿描述',
    draftCategory: '测试',
  });
  dbCtx.db
    .insert(approvalTemplates)
    .values({
      id,
      code: `code-${id}`,
      name,
      description: `${name}说明`,
      category: '测试',
      enabled,
      launchPolicyJson: rawPolicy ?? JSON.stringify(policy),
      status,
      draftFormSchemaJson: JSON.stringify({
        type: 'object',
        properties: { title: { type: 'string' } },
      }),
      draftUiSchemaJson: JSON.stringify({ 'ui:order': ['title'] }),
      draftFlowConfigJson: flow,
      latestVersionNo,
      lockVersion: 3,
      createdAt: '1',
      updatedAt: '1',
    })
    .run();
  if (latestVersionNo > 0) {
    dbCtx.db
      .insert(approvalTemplateVersions)
      .values({
        id: `version-${id}`,
        templateId: id,
        versionNo: latestVersionNo,
        formSchemaJson: JSON.stringify({
          type: 'object',
          properties: { title: { type: 'string' } },
        }),
        uiSchemaJson: JSON.stringify({ 'ui:order': ['title'] }),
        flowSchemaVersion: 1,
        flowRulesJson: JSON.stringify({ stage_1: { assigneeIds: ['private-user'] } }),
        bpmnXml: '<definitions>private engine content</definitions>',
        publishedAt: '2',
      })
      .run();
  }
}
