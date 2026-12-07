import { describe, expect, it } from 'vitest';
import {
  assertSafeBpmnXml,
  BpmnWorkflowAdapter,
  evaluateSafeFeel,
  validateFeelSyntax,
} from '../src/workflow/bpmn-workflow.adapter.js';
import { compileFlowToBpmn } from '../src/workflow/flow-compiler.js';

describe('Workflow Security & Compiler', () => {
  it('compiles FlowDefinition into safe BPMN XML with explicit reject endEvent', async () => {
    const { bpmnXml, flowRules } = compileFlowToBpmn({
      stages: [
        {
          id: 'stage_mgr',
          name: '主管审批',
          mode: 'any',
          assigneeIds: ['u_mgr'],
        },
        {
          id: 'stage_fin',
          name: '财务审批',
          mode: 'all',
          assigneeIds: ['u_fin1', 'u_fin2'],
          conditionFeel: 'form.amount >= 5000',
        },
      ],
    });

    expect(flowRules.stage_mgr.mode).toBe('any');
    expect(flowRules.stage_fin.mode).toBe('all');
    await expect(assertSafeBpmnXml(bpmnXml)).resolves.toBeUndefined();

    const adapter = new BpmnWorkflowAdapter();
    // High amount: stage_mgr -> approved -> stage_fin -> rejected -> completed (end_rejected)
    const s1 = await adapter.startProcess(bpmnXml, { form: { amount: 8000 } });
    expect(s1.status).toBe('waiting');
    expect(s1.waitingStageId).toBe('stage_mgr');

    const s2 = await adapter.signalStage(s1.stateJson, 'stage_mgr', {
      approved: true,
      form: { amount: 8000 },
    });
    expect(s2.status).toBe('waiting');
    expect(s2.waitingStageId).toBe('stage_fin');

    const s3 = await adapter.signalStage(s2.stateJson, 'stage_fin', {
      approved: false,
      form: { amount: 8000 },
    });
    expect(s3.status).toBe('completed');
    expect(s3.waitingStageId).toBeNull();
  });

  it('enforces bpmn-moddle element allowlist and rejects disallowed nodes', async () => {
    const scriptTaskXml = `<?xml version="1.0" encoding="UTF-8"?>
      <definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D1">
        <process id="p" isExecutable="true">
          <startEvent id="s" />
          <scriptTask id="st" scriptFormat="javascript"><script>1+1</script></scriptTask>
          <endEvent id="e" />
        </process>
      </definitions>`;
    await expect(assertSafeBpmnXml(scriptTaskXml)).rejects.toThrow(
      /Disallowed BPMN element type: bpmn:ScriptTask/,
    );

    const serviceTaskXml = `<?xml version="1.0" encoding="UTF-8"?>
      <definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D2">
        <process id="p" isExecutable="true">
          <startEvent id="s" />
          <serviceTask id="srv" />
          <endEvent id="e" />
        </process>
      </definitions>`;
    await expect(assertSafeBpmnXml(serviceTaskXml)).rejects.toThrow(
      /Disallowed BPMN element type: bpmn:ServiceTask/,
    );

    const parallelGatewayXml = `<?xml version="1.0" encoding="UTF-8"?>
      <definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D3">
        <process id="p" isExecutable="true">
          <startEvent id="s" />
          <parallelGateway id="pg" />
          <endEvent id="e" />
        </process>
      </definitions>`;
    await expect(assertSafeBpmnXml(parallelGatewayXml)).rejects.toThrow(
      /Disallowed BPMN element type: bpmn:ParallelGateway/,
    );
  });

  it('rejects unsafe JS expressions and invalid FEEL syntax', () => {
    expect(() => validateFeelSyntax('process.exit(1)')).toThrow(
      /Unsafe expression/,
    );
    expect(() => validateFeelSyntax('globalThis.constructor')).toThrow(
      /Unsafe expression/,
    );
    expect(() => validateFeelSyntax('form.amount >=')).toThrow(
      /Invalid FEEL syntax/,
    );
    expect(
      evaluateSafeFeel('form.amount >= 5000 and form.days > 2', {
        form: { amount: 6000, days: 3 },
      }),
    ).toBe(true);
  });

  it('rejects non-boolean FEEL condition results during BPMN execution', async () => {
    const { bpmnXml } = compileFlowToBpmn({
      stages: [
        {
          id: 'stage_1',
          name: 'S1',
          mode: 'any',
          assigneeType: 'users',
          assigneeIds: ['u1'],
          conditionFeel: 'form.amount + 1',
        },
      ],
    });
    const adapter = new BpmnWorkflowAdapter();
    await expect(
      adapter.startProcess(bpmnXml, { form: { amount: 100 } }),
    ).rejects.toThrow(/must evaluate to a boolean/);
  });
});
