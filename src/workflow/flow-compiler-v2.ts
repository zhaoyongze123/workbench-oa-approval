import { validateFeelSyntax } from './bpmn-workflow.adapter.js';
import type {
  CompiledCcRuleV2,
  CompiledStageRuleV2,
  FlowDefinitionV2,
  FlowNodeV2,
} from './flow-model.js';

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeBpmnId(raw: string): string {
  // FlowDefinitionV2 的 ID 已受 XML NCName 子集约束，保留原值以保证规则、退回目标与 BPMN ID 一致。
  return raw;
}

function assertCompilerSafeIds(flow: FlowDefinitionV2): void {
  const ids = new Map<string, string>();
  const add = (id: string, source: string) => {
    const previous = ids.get(id);
    if (previous)
      throw new Error(`BPMN ID collision "${id}" between ${previous} and ${source}`);
    ids.set(id, source);
  };
  add('start_event', 'process start');
  add('end_event', 'process end');
  const stack = [...flow.nodes];
  while (stack.length) {
    const node = stack.pop()!;
    const path = `node ${node.id}`;
    if (node.kind === 'approval' || node.kind === 'handling') add(node.id, path);
    if (node.kind === 'cc') add(`cc_${node.id.replace(/^cc_/, '')}`, path);
    if (node.kind === 'condition_split') {
      add(`xgw_split_${node.id}`, path);
      add(`xgw_join_${node.id}`, path);
      const defaults = (node.branches ?? []).filter(
        (branch) => !branch.data.conditionFeel?.trim(),
      );
      if (defaults.length !== 1)
        throw new Error(
          `Condition split ${node.id} must have exactly one default branch`,
        );
      for (const branch of node.branches ?? []) {
        if ((branch.branches ?? []).length > 0)
          add(`xgw_b_${branch.id}`, `branch ${branch.id}`);
      }
    }
    if (node.kind === 'parallel_split') {
      add(`pgw_fork_${node.id}`, path);
      add(`pgw_join_${node.id}`, path);
      for (const branch of node.branches ?? []) {
        if ((branch.branches ?? []).length > 0)
          add(`xgw_pb_${branch.id}`, `branch ${branch.id}`);
      }
    }
    if (node.branches) stack.push(...node.branches);
  }
  // Sequence-flow IDs are generated as flow_N; reject IDs in that namespace before emitting XML.
  for (const id of ids.keys()) {
    if (/^flow_\d+$/.test(id))
      throw new Error(`BPMN ID "${id}" uses the reserved sequence-flow namespace`);
  }
}

interface CompileContext {
  elements: string[];
  flows: string[];
  flowRules: Record<string, CompiledStageRuleV2>;
  ccRules: Record<string, CompiledCcRuleV2>;
  seq: number;
}

function nextFlowId(ctx: CompileContext): string {
  ctx.seq += 1;
  return `flow_${ctx.seq}`;
}

function link(
  ctx: CompileContext,
  from: string,
  to: string,
  conditionFeel?: string,
): string {
  const id = nextFlowId(ctx);
  if (conditionFeel?.trim()) {
    const safeExpr = validateFeelSyntax(conditionFeel);
    ctx.flows.push(
      `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}">\n` +
        `      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${escapeXml(safeExpr)}</bpmn:conditionExpression>\n` +
        `    </bpmn:sequenceFlow>`,
    );
  } else {
    ctx.flows.push(
      `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}" />`,
    );
  }
  return id;
}

/**
 * Compiles a sequential list of FlowNodeV2 between entryId (already linked from upstream)
 * and returns the tail node IDs (or links directly if we return a single exit anchor).
 */
function compileSequence(
  ctx: CompileContext,
  nodes: FlowNodeV2[],
  prevId: string,
): string {
  let cursor = prevId;
  for (const node of nodes) {
    if (node.kind === 'start' || node.kind === 'end') {
      continue;
    }

    if (node.kind === 'approval' || node.kind === 'handling') {
      const taskId = sanitizeBpmnId(node.id);
      ctx.elements.push(
        `    <bpmn:userTask id="${taskId}" name="${escapeXml(node.data.title)}" />`,
      );
      ctx.flowRules[taskId] = {
        nodeId: taskId,
        name: node.data.title,
        taskType: node.kind,
        mode: node.data.mode ?? 'any',
        assigneeType: node.data.assigneeType ?? 'users',
        assigneeIds: node.data.assigneeIds ?? [],
        assigneeGroupIds: node.data.assigneeGroupIds,
        assigneeRole: node.data.assigneeRole,
        managerLevel: node.data.managerLevel,
        formFieldKey: node.data.formFieldKey,
        emptyApproverPolicy: node.data.emptyApproverPolicy ?? 'admin',
        fallbackUserId: node.data.fallbackUserId,
        duplicatePolicy: node.data.duplicatePolicy ?? 'keep',
        timeoutHours: node.data.timeoutHours,
        returnPolicy: node.data.returnPolicy ?? 'reject_end',
        returnTargetStageId: node.data.returnTargetStageId,
        actionPermissions: {
          approve: node.data.actionPermissions?.approve ?? true,
          reject: node.data.actionPermissions?.reject ?? true,
          transfer: node.data.actionPermissions?.transfer ?? true,
          comment: node.data.actionPermissions?.comment ?? true,
        },
        fieldPermissions: node.data.fieldPermissions ?? {},
      };
      link(ctx, cursor, taskId);
      cursor = taskId;
      continue;
    }

    if (node.kind === 'cc') {
      const ccId = `cc_${sanitizeBpmnId(node.id).replace(/^cc_/, '')}`;
      ctx.elements.push(
        `    <bpmn:task id="${ccId}" name="${escapeXml(node.data.title)}" />`,
      );
      ctx.ccRules[ccId] = {
        nodeId: ccId,
        name: node.data.title,
        assigneeType: node.data.assigneeType ?? 'users',
        assigneeIds: node.data.assigneeIds ?? [],
        assigneeGroupIds: node.data.assigneeGroupIds,
        assigneeRole: node.data.assigneeRole,
        managerLevel: node.data.managerLevel,
        formFieldKey: node.data.formFieldKey,
      };
      link(ctx, cursor, ccId);
      cursor = ccId;
      continue;
    }

    if (node.kind === 'condition_split') {
      const branches = node.branches ?? [];
      if (branches.length === 0) continue;

      const splitGw = `xgw_split_${sanitizeBpmnId(node.id)}`;
      const joinGw = `xgw_join_${sanitizeBpmnId(node.id)}`;

      // Determine default branch: last branch without conditionFeel, or last branch overall
      const defaultIdx = (() => {
        for (let i = branches.length - 1; i >= 0; i--) {
          if (!branches[i].data.conditionFeel?.trim()) return i;
        }
        return branches.length - 1;
      })();

      const branchAnchors: string[] = [];
      let defaultFlowId = '';

      branches.forEach((branch, idx) => {
        const inner = branch.branches ?? [];
        const cond = idx === defaultIdx ? undefined : branch.data.conditionFeel;
        if (inner.length === 0) {
          const flowId = link(ctx, splitGw, joinGw, cond);
          if (idx === defaultIdx) defaultFlowId = flowId;
        } else {
          // Compile first child manually or use a lightweight pass-through task?
          // Better: link splitGw -> first compiled node? No, if first node is another split,
          // we can place a lightweight exclusiveGateway pass-through anchor per branch!
          const branchEntry = `xgw_b_${sanitizeBpmnId(branch.id)}`;
          ctx.elements.push(`    <bpmn:exclusiveGateway id="${branchEntry}" />`);
          const flowId = link(ctx, splitGw, branchEntry, cond);
          if (idx === defaultIdx) defaultFlowId = flowId;
          const tail = compileSequence(ctx, inner, branchEntry);
          branchAnchors.push(tail);
        }
      });

      ctx.elements.push(
        `    <bpmn:exclusiveGateway id="${splitGw}"${defaultFlowId ? ` default="${defaultFlowId}"` : ''} />`,
      );
      ctx.elements.push(`    <bpmn:exclusiveGateway id="${joinGw}" />`);
      link(ctx, cursor, splitGw);
      for (const tail of branchAnchors) {
        link(ctx, tail, joinGw);
      }
      cursor = joinGw;
      continue;
    }

    if (node.kind === 'parallel_split') {
      const branches = node.branches ?? [];
      if (branches.length === 0) continue;

      const forkGw = `pgw_fork_${sanitizeBpmnId(node.id)}`;
      const joinGw = `pgw_join_${sanitizeBpmnId(node.id)}`;
      ctx.elements.push(`    <bpmn:parallelGateway id="${forkGw}" />`);
      ctx.elements.push(`    <bpmn:parallelGateway id="${joinGw}" />`);
      link(ctx, cursor, forkGw);

      for (const branch of branches) {
        const inner = branch.branches ?? [];
        if (inner.length === 0) {
          link(ctx, forkGw, joinGw);
        } else {
          const branchEntry = `xgw_pb_${sanitizeBpmnId(branch.id)}`;
          ctx.elements.push(`    <bpmn:exclusiveGateway id="${branchEntry}" />`);
          link(ctx, forkGw, branchEntry);
          const tail = compileSequence(ctx, inner, branchEntry);
          link(ctx, tail, joinGw);
        }
      }
      cursor = joinGw;
    }
  }
  return cursor;
}

export interface CompiledFlowV2Result {
  bpmnXml: string;
  flowRules: Record<string, CompiledStageRuleV2>;
  ccRules: Record<string, CompiledCcRuleV2>;
}

export function compileFlowV2ToBpmn(flow: FlowDefinitionV2): CompiledFlowV2Result {
  assertCompilerSafeIds(flow);
  const ctx: CompileContext = {
    elements: ['    <bpmn:startEvent id="start_event" />'],
    flows: [],
    flowRules: {},
    ccRules: {},
    seq: 0,
  };

  const tail = compileSequence(ctx, flow.nodes, 'start_event');
  ctx.elements.push('    <bpmn:endEvent id="end_event" />');
  link(ctx, tail, 'end_event');

  const bpmnXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"',
    '                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '                  id="Definitions_OA_V2"',
    '                  targetNamespace="http://oa.workbench.local/bpmn">',
    '  <bpmn:process id="oa_approval_v2" isExecutable="true">',
    ...ctx.elements,
    ...ctx.flows,
    '  </bpmn:process>',
    '</bpmn:definitions>',
  ].join('\n');

  return {
    bpmnXml,
    flowRules: ctx.flowRules,
    ccRules: ctx.ccRules,
  };
}
