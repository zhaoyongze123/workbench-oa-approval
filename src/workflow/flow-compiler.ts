import { z } from 'zod';
import { validateFeelSyntax } from './bpmn-workflow.adapter.js';

export const StageConfigSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-zA-Z][a-zA-Z0-9_]{1,48}$/, '环节 ID 仅支持字母、数字与下划线'),
    name: z.string().min(1).max(80),
    mode: z.enum(['all', 'any']),
    assigneeType: z.enum(['users', 'manager', 'role']).default('users'),
    assigneeIds: z.array(z.string().min(1)).default([]),
    assigneeRole: z.string().min(1).optional(),
    conditionFeel: z.string().min(1).max(500).optional(),
  })
  .superRefine((stage, ctx) => {
    if (stage.assigneeType === 'users' && stage.assigneeIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['assigneeIds'],
        message: '指定成员模式下至少需配置 1 名审批人',
      });
    }
    if (stage.assigneeType === 'role' && !stage.assigneeRole?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['assigneeRole'],
        message: '按角色审批模式下必须指定角色标识',
      });
    }
  });

export const FlowDefinitionSchema = z.object({
  stages: z.array(StageConfigSchema).min(1, '审批流程至少需要 1 个审批环节').max(20),
});

export type StageConfig = z.infer<typeof StageConfigSchema>;
export type FlowDefinition = z.infer<typeof FlowDefinitionSchema>;

export interface CompiledStageRule {
  mode: 'all' | 'any';
  assigneeType: 'users' | 'manager' | 'role';
  assigneeIds: string[];
  assigneeRole?: string;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function compileFlowToBpmn(rawFlow: FlowDefinition): {
  bpmnXml: string;
  flowRules: Record<string, CompiledStageRule>;
} {
  const flow = FlowDefinitionSchema.parse(rawFlow);
  const seenIds = new Set<string>();

  for (const stage of flow.stages) {
    if (seenIds.has(stage.id)) {
      throw new Error(`重复的流程环节 ID: ${stage.id}`);
    }
    seenIds.add(stage.id);
    if (stage.conditionFeel) {
      validateFeelSyntax(stage.conditionFeel);
    }
  }

  const elements: string[] = [
    '    <startEvent id="start" />',
    '    <endEvent id="end_approved" name="审批通过" />',
    '    <endEvent id="end_rejected" name="审批驳回" />',
  ];
  const flows: string[] = [];
  const flowRules: Record<string, CompiledStageRule> = {};

  const entryOf = (idx: number): string => {
    if (idx >= flow.stages.length) return 'end_approved';
    const s = flow.stages[idx];
    return s.conditionFeel ? `pre_gw_${s.id}` : s.id;
  };

  flows.push(`    <sequenceFlow id="flow_start" sourceRef="start" targetRef="${entryOf(0)}" />`);

  flow.stages.forEach((stage, idx) => {
    flowRules[stage.id] = {
      mode: stage.mode,
      assigneeType: stage.assigneeType,
      assigneeIds: [...stage.assigneeIds],
      ...(stage.assigneeRole ? { assigneeRole: stage.assigneeRole } : {}),
    };

    const nextEntry = entryOf(idx + 1);

    if (stage.conditionFeel) {
      const gwId = `pre_gw_${stage.id}`;
      const skipFlowId = `flow_skip_${stage.id}`;
      const enterFlowId = `flow_enter_${stage.id}`;
      const rawFeel = stage.conditionFeel.trim();
      const expr = rawFeel.startsWith('=') ? rawFeel : `= ${rawFeel}`;

      elements.push(
        `    <exclusiveGateway id="${gwId}" default="${skipFlowId}" />`,
      );
      flows.push(
        `    <sequenceFlow id="${enterFlowId}" sourceRef="${gwId}" targetRef="${stage.id}">\n` +
          `      <conditionExpression xsi:type="tFormalExpression">${escapeXml(expr)}</conditionExpression>\n` +
          `    </sequenceFlow>`,
      );
      flows.push(
        `    <sequenceFlow id="${skipFlowId}" sourceRef="${gwId}" targetRef="${nextEntry}" />`,
      );
    }

    elements.push(
      `    <userTask id="${stage.id}" name="${escapeXml(stage.name)}" />`,
    );

    const decGwId = `dec_gw_${stage.id}`;
    const rejectFlowId = `flow_reject_${stage.id}`;
    const approveFlowId = `flow_approve_${stage.id}`;

    elements.push(
      `    <exclusiveGateway id="${decGwId}" default="${rejectFlowId}" />`,
    );
    flows.push(
      `    <sequenceFlow id="flow_to_dec_${stage.id}" sourceRef="${stage.id}" targetRef="${decGwId}" />`,
    );
    flows.push(
      `    <sequenceFlow id="${approveFlowId}" sourceRef="${decGwId}" targetRef="${nextEntry}">\n` +
        `      <conditionExpression xsi:type="tFormalExpression">= approved = true</conditionExpression>\n` +
        `    </sequenceFlow>`,
    );
    flows.push(
      `    <sequenceFlow id="${rejectFlowId}" sourceRef="${decGwId}" targetRef="end_rejected" />`,
    );
  });

  const bpmnXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"',
    '             xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '             id="OA_Definitions" targetNamespace="http://oa.workbench.local/bpmn">',
    '  <process id="oa_process" isExecutable="true">',
    ...elements,
    ...flows,
    '  </process>',
    '</definitions>',
  ].join('\n');

  return { bpmnXml, flowRules };
}
