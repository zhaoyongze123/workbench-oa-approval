import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { FieldPermissionService } from '../src/approval/field-permission.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import {
  analyzeFormRules,
  buildEffectiveFormSchema,
  evaluateConditionGroup,
  evaluateFormRules,
  type OaFormRule,
} from '../src/shared/form-rules/index.js';
import { UserService } from '../src/workbench/user.service.js';

function makeBaseSchema(
  rules: OaFormRule[] = [],
  formulas: Array<{ targetKey: string; feel: string }> = [],
): Record<string, unknown> {
  return {
    type: 'object',
    required: ['category', 'staticReqField'],
    properties: {
      category: { type: 'string', enum: ['travel', 'office', 'urgent'] },
      amount: { type: 'number' },
      qty: { type: 'number' },
      total: { type: 'number' },
      staticReqField: { type: 'string', minLength: 1 },
      reason: { type: 'string' },
      note: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
      items: { type: 'array', items: { type: 'object' } },
      itemSum: { type: 'number' },
    },
    'x-oa': {
      formulas,
      rules,
    },
  };
}

describe('Shared Form Rules Engine (Pure TS)', () => {
  it('evaluates all 13 typed operators and nested AND/OR groups', () => {
    const data = {
      str: '出差报销单',
      num: 150,
      date: '2026-12-10',
      emptyStr: '   ',
      tags: ['加急', '财务'],
      emptyArr: [],
    };

    expect(
      evaluateConditionGroup(
        {
          combinator: 'and',
          rules: [
            { field: 'str', operator: 'contains', value: '报销' },
            { field: 'str', operator: 'notContains', value: '请假' },
            { field: 'num', operator: 'gt', value: 100 },
            { field: 'num', operator: 'gte', value: 150 },
            { field: 'num', operator: 'lt', value: 200 },
            { field: 'num', operator: 'lte', value: 150 },
            { field: 'num', operator: 'between', value: [100, 200] },
            { field: 'date', operator: 'gte', value: '2026-12-01' },
            { field: 'emptyStr', operator: 'isEmpty' },
            { field: 'str', operator: 'isNotEmpty' },
            { field: 'emptyArr', operator: 'isEmpty' },
            {
              combinator: 'or',
              rules: [
                { field: 'num', operator: 'eq', value: 999 },
                { field: 'tags', operator: 'in', value: ['加急', '普通'] },
              ],
            },
            { field: 'tags', operator: 'notIn', value: ['已归档'] },
            { field: 'str', operator: 'neq', value: '其他' },
          ],
        },
        data,
      ),
    ).toBe(true);
  });

  it('distinguishes state rules (hit/miss recovery) and deterministic conflicts (hide > show, require > optional, readonly > editable)', () => {
    const rules: OaFormRule[] = [
      {
        id: 'r_show',
        name: 'show reason on travel',
        enabled: true,
        condition: {
          combinator: 'and',
          rules: [{ field: 'category', operator: 'eq', value: 'travel' }],
        },
        actions: [{ type: 'show', targetFields: ['reason', 'note'] }],
      },
      {
        id: 'r_hide_conflict',
        name: 'hide reason when amount >= 5000',
        enabled: true,
        condition: {
          combinator: 'and',
          rules: [{ field: 'amount', operator: 'gte', value: 5000 }],
        },
        actions: [{ type: 'hide', targetFields: ['reason'] }],
      },
      {
        id: 'r_req',
        name: 'require note',
        enabled: true,
        condition: {
          combinator: 'and',
          rules: [{ field: 'category', operator: 'eq', value: 'travel' }],
        },
        actions: [
          { type: 'require', targetFields: ['note'] },
          { type: 'readonly', targetFields: ['note'] },
        ],
      },
      {
        id: 'r_opt_ed',
        name: 'optional + editable note',
        enabled: true,
        condition: {
          combinator: 'and',
          rules: [{ field: 'category', operator: 'eq', value: 'travel' }],
        },
        actions: [
          { type: 'optional', targetFields: ['note'] },
          { type: 'editable', targetFields: ['note'] },
        ],
      },
    ];

    const schema = makeBaseSchema(rules);

    // Hit both show and hide on reason -> hide wins; require > optional & readonly > editable on note
    const res1 = evaluateFormRules(schema, {
      category: 'travel',
      amount: 6000,
    });
    expect(res1.hiddenKeys.has('reason')).toBe(true);
    expect(res1.hiddenKeys.has('note')).toBe(false);
    expect(res1.dynamicRequiredKeys.has('note')).toBe(true);
    expect(res1.dynamicReadonlyKeys.has('note')).toBe(true);
    expect(res1.conflicts.length).toBeGreaterThanOrEqual(3);

    // Condition misses/recovers (category -> office): show rule misses so note & reason hide and recover required/readonly
    const res2 = evaluateFormRules(schema, {
      category: 'office',
      amount: 100,
    });
    expect(res2.hiddenKeys.has('reason')).toBe(true);
    expect(res2.hiddenKeys.has('note')).toBe(true);
    expect(res2.dynamicRequiredKeys.has('note')).toBe(false);
    expect(res2.dynamicReadonlyKeys.has('note')).toBe(false);
  });

  it('executes data-action rules and formulas in topological dependency order without stale reads', () => {
    const rules: OaFormRule[] = [
      // Deliberately put dependent rule BEFORE producer formula/rule
      {
        id: 'r_after_total',
        name: 'require reason when total > 100',
        enabled: true,
        condition: {
          combinator: 'and',
          rules: [{ field: 'total', operator: 'gt', value: 100 }],
        },
        actions: [{ type: 'require', targetFields: ['reason'] }],
      },
      {
        id: 'r_set_qty',
        name: 'urgent sets qty to 5',
        enabled: true,
        condition: {
          combinator: 'and',
          rules: [{ field: 'category', operator: 'eq', value: 'urgent' }],
        },
        actions: [{ type: 'setValue', targetFields: ['qty'], value: 5 }],
      },
    ];
    const formulas = [
      { targetKey: 'total', feel: 'amount * qty' },
      { targetKey: 'itemSum', feel: 'sum(items.price)' },
    ];

    const schema = makeBaseSchema(rules, formulas);
    const res = evaluateFormRules(schema, {
      category: 'urgent',
      amount: 30,
      qty: 1, // stale input, should be overwritten by r_set_qty -> 5 BEFORE total = 30 * 5 = 150!
      items: [{ price: 12.5 }, { price: 7.5 }],
    });

    expect(res.nextData.qty).toBe(5);
    expect(res.nextData.total).toBe(150);
    expect(res.nextData.itemSum).toBe(20);
    expect(res.dynamicRequiredKeys.has('reason')).toBe(true);
  });

  it('supports preserve, clearOnSubmit, and clearOnHide policies + legacy linkage preserve compatibility', () => {
    const rules: OaFormRule[] = [
      {
        id: 'r_preserve',
        name: 'preserve',
        enabled: true,
        hiddenValuePolicy: 'preserve',
        condition: { combinator: 'and', rules: [{ field: 'category', operator: 'eq', value: 'travel' }] },
        actions: [{ type: 'show', targetFields: ['reason'] }],
      },
      {
        id: 'r_submit',
        name: 'clear on submit',
        enabled: true,
        hiddenValuePolicy: 'clearOnSubmit',
        condition: { combinator: 'and', rules: [{ field: 'category', operator: 'eq', value: 'travel' }] },
        actions: [{ type: 'show', targetFields: ['note'] }],
      },
      {
        id: 'r_hide',
        name: 'clear on hide',
        enabled: true,
        hiddenValuePolicy: 'clearOnHide',
        condition: { combinator: 'and', rules: [{ field: 'category', operator: 'eq', value: 'travel' }] },
        actions: [{ type: 'show', targetFields: ['staticReqField'] }],
      },
    ];
    const schema = makeBaseSchema(rules);
    const input = {
      category: 'office',
      reason: 'keep-me',
      note: 'clear-on-submit',
      staticReqField: 'clear-immediately',
    };

    const editing = evaluateFormRules(schema, input, { phase: 'editing' });
    expect(editing.nextData.reason).toBe('keep-me');
    expect(editing.nextData.note).toBe('clear-on-submit');
    expect(editing.nextData.staticReqField).toBeUndefined();

    const submit = evaluateFormRules(schema, input, { phase: 'submit' });
    expect(submit.nextData.reason).toBe('keep-me');
    expect(submit.nextData.note).toBeUndefined();
    expect(submit.nextData.staticReqField).toBeUndefined();

    // Hidden staticReqField must be removed from effectiveSchema.required
    const effective = buildEffectiveFormSchema(schema, submit);
    expect((effective.required as string[]).includes('staticReqField')).toBe(false);

    // Legacy x-oa.linkage defaults to preserve
    const legacySchema = {
      type: 'object',
      required: ['category', 'reason'],
      properties: {
        category: { type: 'string' },
        reason: { type: 'string' },
      },
      'x-oa': {
        linkage: {
          reason: {
            whenField: 'category',
            op: 'eq',
            value: 'travel',
            action: 'show',
          },
        },
      },
    };
    const legacySubmit = evaluateFormRules(
      legacySchema,
      { category: 'office', reason: 'legacy-value' },
      { phase: 'submit' },
    );
    expect(legacySubmit.hiddenKeys.has('reason')).toBe(true);
    expect(legacySubmit.nextData.reason).toBe('legacy-value');
  });

  it('detects circular dependencies and missing field references', () => {
    const schema = makeBaseSchema([
      {
        id: 'r1',
        name: 'A->B',
        enabled: true,
        condition: { combinator: 'and', rules: [{ field: 'reason', operator: 'isNotEmpty' }] },
        actions: [{ type: 'show', targetFields: ['note'] }],
      },
      {
        id: 'r2',
        name: 'B->A + missing',
        enabled: true,
        condition: { combinator: 'and', rules: [{ field: 'note', operator: 'isNotEmpty' }] },
        actions: [{ type: 'require', targetFields: ['reason', 'ghostField'] }],
      },
    ]);
    const analysis = analyzeFormRules(schema);
    expect(analysis.cycles.length).toBeGreaterThan(0);
    expect(analysis.missingRefs.some((r) => r.fieldKey === 'ghostField')).toBe(true);
  });
});

describe('Authoritative Backend Rule Execution & Publish Guardrails', () => {
  it('enforces dynamic schema validation on createInstance, blocks circular publish, and respects stage fieldPermissions', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-rules-test-'));
    const dbPath = path.join(tmpDir, 'test.sqlite');
    const dbCtx = createDatabase(dbPath);
    const mod = await Test.createTestingModule({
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

    const users = mod.get(UserService);
    const templates = mod.get(TemplateService);
    const approvals = mod.get(ApprovalService);
    const perms = mod.get(FieldPermissionService);

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: '100',
      displayName: 'Admin',
      role: 'admin',
    });
    const req = users.upsertLocalUser({
      id: 'u_req',
      workbenchUserId: '101',
      displayName: 'Req',
      role: 'member',
    });
    const approver = users.upsertLocalUser({
      id: 'u_app',
      workbenchUserId: '102',
      displayName: 'Approver',
      role: 'member',
    });

    const schemaWithRules = makeBaseSchema([
      {
        id: 'r_hide_static_req',
        name: 'hide staticReqField when office',
        enabled: true,
        hiddenValuePolicy: 'clearOnSubmit',
        condition: {
          combinator: 'and',
          rules: [{ field: 'category', operator: 'eq', value: 'office' }],
        },
        actions: [{ type: 'hide', targetFields: ['staticReqField'] }],
      },
      {
        id: 'r_dyn_req',
        name: 'require reason when travel',
        enabled: true,
        condition: {
          combinator: 'and',
          rules: [{ field: 'category', operator: 'eq', value: 'travel' }],
        },
        actions: [{ type: 'require', targetFields: ['reason'] }],
      },
      {
        id: 'r_try_editable',
        name: 'rule tries editable on note',
        enabled: true,
        condition: {
          combinator: 'and',
          rules: [{ field: 'category', operator: 'eq', value: 'office' }],
        },
        actions: [{ type: 'editable', targetFields: ['note'] }],
      },
    ]);

    const tpl = templates.saveDraft(admin.role, {
      code: 'rules_auth_tpl',
      name: '联动权威校验模板',
      category: '通用',
      description: 'rules e2e',
      formSchema: schemaWithRules,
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
              mode: 'any',
              assigneeType: 'users',
              assigneeIds: [approver.id],
              fieldPermissions: {
                category: 'readonly',
                note: 'readonly',
                reason: 'editable',
              },
            },
          },
          { id: 'end_1', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

    // 1. Static required field hidden by rule -> allowed to omit AND dirty value stripped on submit!
    const created = await approvals.createInstance(req.id, {
      templateId: tpl.id,
      formData: {
        category: 'office',
        staticReqField: 'dirty-should-clear',
      },
    });
    expect(created.instance.formData.staticReqField).toBeUndefined();

    // 2. Dynamic required field missing -> rejected with 400!
    await expect(
      approvals.createInstance(req.id, {
        templateId: tpl.id,
        formData: {
          category: 'travel',
          staticReqField: 'ok',
        },
      }),
    ).rejects.toThrow(BadRequestException);

    // 3. Stage fieldPermissions cannot be bypassed even when dynamic rule says 'editable'
    const authEval = perms.evaluateAuthoritativeForm(
      schemaWithRules,
      { category: 'office', note: 'abc' },
      {
        phase: 'submit',
        stageFieldPermissions: { note: 'readonly' },
      },
    );
    expect(authEval.evalResult.dynamicEditableKeys.has('note')).toBe(false);
    expect(authEval.evalResult.dynamicReadonlyKeys.has('note')).toBe(true);

    const task = created.tasks.find((t) => t.status === 'pending')!;
    await expect(
      approvals.decideTask(approver.id, {
        instanceId: created.instance.id,
        taskId: task.id,
        decision: 'approved',
        formDataPatch: { note: 'bypass-attempt' },
      }),
    ).rejects.toThrow(ForbiddenException);

    // 4. Publishing circular rules is blocked
    const cyclicTpl = templates.saveDraft(admin.role, {
      code: 'rules_cycle_tpl',
      name: '循环规则模板',
      category: '通用',
      description: 'cycle',
      formSchema: makeBaseSchema([
        {
          id: 'c1',
          name: 'c1',
          enabled: true,
          condition: { combinator: 'and', rules: [{ field: 'reason', operator: 'isNotEmpty' }] },
          actions: [{ type: 'show', targetFields: ['note'] }],
        },
        {
          id: 'c2',
          name: 'c2',
          enabled: true,
          condition: { combinator: 'and', rules: [{ field: 'note', operator: 'isNotEmpty' }] },
          actions: [{ type: 'show', targetFields: ['reason'] }],
        },
      ]),
      uiSchema: {},
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_1', kind: 'start', data: { title: '发起' } },
          {
            id: 'stage_1',
            kind: 'approval',
            data: {
              title: '审批',
              mode: 'any',
              assigneeType: 'users',
              assigneeIds: [approver.id],
            },
          },
          { id: 'end_1', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await expect(
      templates.publishTemplate(admin.role, cyclicTpl.id, cyclicTpl.lockVersion),
    ).rejects.toThrow(BadRequestException);

    await mod.close();
    dbCtx.sqlite.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
