import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeToFlowV2 } from '../src/studio/workflow/flowgram-adapter.ts';
import { validateWorkflowDesign } from '../src/studio/workflow/workflow-validator.ts';
import type { AdminTemplate } from '../src/lib/api.ts';

const LEAVE_FORM_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    leaveType: { type: 'string', title: '请假类型' },
    days: { type: 'number', title: '请假天数' },
    reason: { type: 'string', title: '请假事由' },
  },
};

test('normalizeToFlowV2 converts legacy V1 conditional stages into valid V2 condition_split branches', () => {
  const legacyLeaveFlow: AdminTemplate['flowConfig'] = {
    stages: [
      {
        id: 'stage_manager',
        name: '直属主管审批',
        mode: 'any',
        assigneeType: 'manager',
        assigneeIds: [],
      },
      {
        id: 'stage_hr',
        name: '人事复核',
        mode: 'any',
        assigneeType: 'users',
        assigneeIds: ['u-hr'],
        conditionFeel: 'form.days > 3',
      },
    ],
  };

  const v2 = normalizeToFlowV2(legacyLeaveFlow);
  assert.equal(v2.schemaVersion, 2);

  const condNode = v2.nodes.find((n) => n.kind === 'condition_split');
  assert.ok(condNode, 'expected a condition_split node for stage_hr');
  assert.equal(condNode.id, 'cond_stage_hr');
  assert.equal(condNode.branches?.length, 2);

  const [matchBranch, defaultBranch] = condNode.branches!;
  assert.equal(matchBranch.id, 'branch_stage_hr_match');
  assert.equal(matchBranch.kind, 'condition_branch');
  assert.equal(matchBranch.data.conditionFeel, 'form.days > 3');
  assert.equal(matchBranch.branches?.length, 1);
  assert.equal(matchBranch.branches![0].id, 'stage_hr');
  assert.equal(matchBranch.branches![0].data.conditionFeel, undefined);

  assert.equal(defaultBranch.kind, 'condition_branch');
  assert.equal(defaultBranch.id, 'branch_stage_hr_default');
  assert.equal(defaultBranch.data.conditionFeel, undefined);
  assert.deepEqual(defaultBranch.branches, []);

  const issues = validateWorkflowDesign(legacyLeaveFlow, LEAVE_FORM_SCHEMA);
  assert.deepEqual(issues, []);
});

test('normalizeToFlowV2 preserves legacy stage IDs and allocates unique generated IDs around collisions', () => {
  const legacyFlow: AdminTemplate['flowConfig'] = {
    stages: [
      { id: 'cond_a', name: '旧节点占用条件包装ID', mode: 'any', assigneeType: 'users', assigneeIds: [] },
      { id: 'a', name: '条件节点A', mode: 'any', assigneeType: 'users', assigneeIds: [], conditionFeel: 'form.days > 1' },
      { id: 'branch_b_match', name: '旧节点占用条件分支ID', mode: 'any', assigneeType: 'users', assigneeIds: [] },
      { id: 'b', name: '条件节点B', mode: 'any', assigneeType: 'users', assigneeIds: [], conditionFeel: 'form.days > 2' },
      { id: 'start_0', name: '旧发起节点', mode: 'any', assigneeType: 'users', assigneeIds: [] },
      { id: 'end_0', name: '旧结束节点', mode: 'any', assigneeType: 'users', assigneeIds: [] },
    ],
  };

  const v2 = normalizeToFlowV2(legacyFlow);
  const flatten = (nodes: typeof v2.nodes): typeof v2.nodes =>
    nodes.flatMap((node) => [node, ...flatten(node.branches ?? [])]);
  const nodes = flatten(v2.nodes);
  const ids = nodes.map((node) => node.id);

  assert.equal(new Set(ids).size, ids.length, 'all node IDs must be unique');
  for (const id of ['cond_a', 'a', 'branch_b_match', 'b', 'start_0', 'end_0']) {
    assert.ok(nodes.some((node) => node.id === id), `legacy stage ID ${id} must be preserved`);
  }
  assert.equal(nodes.find((node) => node.kind === 'start')?.id, 'start_0_2');
  assert.equal(nodes.find((node) => node.kind === 'end')?.id, 'end_0_2');
  assert.ok(nodes.some((node) => node.kind === 'condition_split' && node.id === 'cond_a_2'));
  assert.ok(nodes.some((node) => node.kind === 'condition_branch' && node.id === 'branch_b_match_2'));
  assert.deepEqual(normalizeToFlowV2(legacyFlow), v2, 'generated IDs should be deterministic');
});

test('validateWorkflowDesign humanizes errors with actionable hints and zero FEEL jargon', () => {
  const brokenV2Flow: AdminTemplate['flowConfig'] = {
    schemaVersion: 2,
    nodes: [
      { id: 'start_0', kind: 'start', data: { title: '发起人' } },
      {
        id: 'stage_bad_cond',
        kind: 'approval',
        data: {
          title: '人事复核',
          assigneeType: 'users',
          assigneeIds: ['u-hr'],
          conditionFeel: 'form.days > 3',
        },
      },
      {
        id: 'cond_broken',
        kind: 'condition_split',
        data: { title: '金额分流' },
        branches: [
          {
            id: 'b_syntax',
            kind: 'condition_branch',
            data: { title: '异常条件分支', conditionFeel: 'form.days >>>' },
            branches: [],
          },
          {
            id: 'b_default_1',
            kind: 'condition_branch',
            data: { title: '默认分支1' },
            branches: [],
          },
          {
            id: 'b_default_2',
            kind: 'condition_branch',
            data: { title: '默认分支2' },
            branches: [],
          },
        ],
      },
      { id: 'end_0', kind: 'end', data: { title: '流程结束' } },
    ],
  };

  const issues = validateWorkflowDesign(brokenV2Flow, LEAVE_FORM_SCHEMA);
  assert.ok(issues.length >= 3, `expected at least 3 issues, got ${issues.length}`);

  for (const issue of issues) {
    assert.ok(
      !/\bFEEL\b/i.test(issue.message),
      `message should not leak FEEL jargon: ${issue.message}`,
    );
    if (issue.hint) {
      assert.ok(
        !/\bFEEL\b/i.test(issue.hint),
        `hint should not leak FEEL jargon: ${issue.hint}`,
      );
    }
  }

  const locationIssue = issues.find((i) => i.nodeId === 'stage_bad_cond');
  assert.ok(locationIssue, 'expected nodeId stage_bad_cond for locate action');
  assert.ok(locationIssue.hint, 'expected actionable hint for condition location issue');

  const syntaxIssue = issues.find((i) => i.nodeId === 'b_syntax');
  assert.ok(syntaxIssue, 'expected nodeId b_syntax for syntax issue');
  assert.ok(syntaxIssue.hint, 'expected actionable hint for syntax issue');
});
