import { EventEmitter } from 'node:events';
import { Injectable } from '@nestjs/common';
import { evaluate as evaluateFeel } from '@bpmn-io/feelin';
import { Engine } from 'bpmn-engine';

export interface WorkflowStepResult {
  status: 'waiting' | 'completed';
  waitingStageId: string | null;
  stateJson: string;
}

const FORBIDDEN_BPMN_PATTERNS = [
  /<\s*(?:[a-zA-Z0-9_-]+:)?scriptTask\b/i,
  /\bscriptFormat\s*=/i,
  /\bjavascript\b/i,
];

const FORBIDDEN_EXPR_PATTERNS = [
  /\bprocess\b/,
  /\bglobal(?:This)?\b/,
  /\brequire\s*\(/,
  /\bimport\s*\(/,
  /\beval\s*\(/,
  /\bFunction\s*\(/,
  /\b__proto__\b/,
  /\bconstructor\b/,
];

export function assertSafeBpmnXml(bpmnXml: string): void {
  for (const pattern of FORBIDDEN_BPMN_PATTERNS) {
    if (pattern.test(bpmnXml)) {
      throw new Error(
        `Unsafe BPMN definition rejected: matched ${pattern.source}`,
      );
    }
  }
}

export function evaluateSafeFeel(
  rawExpression: string,
  context: Record<string, unknown>,
): unknown {
  const trimmed = rawExpression.trim();
  const expr = trimmed.startsWith('=') ? trimmed.slice(1).trim() : trimmed;
  if (!expr) {
    throw new Error('Empty FEEL expression is not allowed');
  }
  for (const pattern of FORBIDDEN_EXPR_PATTERNS) {
    if (pattern.test(expr)) {
      throw new Error(`Unsafe expression rejected: ${expr}`);
    }
  }
  const result = evaluateFeel(expr, context);
  if (result.warnings && result.warnings.length > 0) {
    throw new Error(
      `Invalid FEEL expression "${expr}": ${result.warnings.map((w) => w.message).join('; ')}`,
    );
  }
  return result.value;
}

function createFeelExpressions() {
  return {
    resolveExpression(expression: string) {
      return (scope?: Record<string, unknown>) => {
        const envVars = (
          scope?.environment as { variables?: Record<string, unknown> } | undefined
        )?.variables;
        const content = scope?.content as Record<string, unknown> | undefined;
        return evaluateSafeFeel(expression, {
          ...envVars,
          ...content,
        });
      };
    },
  };
}

@Injectable()
export class BpmnWorkflowAdapter {
  async startProcess(
    bpmnXml: string,
    variables: Record<string, unknown>,
  ): Promise<WorkflowStepResult> {
    assertSafeBpmnXml(bpmnXml);

    const engine = new Engine({
      name: 'oa-approval',
      source: bpmnXml,
      expressions: createFeelExpressions(),
      variables,
    });

    return this.runUntilWaitOrEnd(engine, async (listener, arm) => {
      arm(true);
      await engine.execute({ variables, listener });
    });
  }

  async signalStage(
    stateJson: string,
    stageId: string,
    variables: Record<string, unknown>,
  ): Promise<WorkflowStepResult> {
    const parsedState = JSON.parse(stateJson);
    const engine = new Engine({
      expressions: createFeelExpressions(),
    }).recover(parsedState);

    return this.runUntilWaitOrEnd(engine, async (listener, arm) => {
      // resume() 会重新触发当前处于等待状态的节点 wait 事件，需先关闭监听，待 signal 前再开启
      arm(false);
      const resumed = await engine.resume({ listener });
      resumed.environment.assignVariables(variables);
      for (const def of resumed.definitions ?? []) {
        def.environment?.assignVariables?.(variables);
        for (const proc of def.getProcesses?.() ?? []) {
          proc.environment?.assignVariables?.(variables);
        }
      }
      const waiting = resumed.getPostponed().find((api) => api.id === stageId);
      if (!waiting) {
        throw new Error(`No waiting BPMN UserTask found for stageId=${stageId}`);
      }
      arm(true);
      waiting.signal(variables);
    });
  }

  private async runUntilWaitOrEnd(
    engine: Engine,
    trigger: (listener: EventEmitter, arm: (v: boolean) => void) => Promise<void>,
  ): Promise<WorkflowStepResult> {
    const listener = new EventEmitter();

    return new Promise<WorkflowStepResult>((resolve, reject) => {
      let settled = false;
      let armed = true;

      const arm = (v: boolean) => {
        armed = v;
      };

      const finish = (result: WorkflowStepResult) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      listener.on('activity.wait', async (elementApi) => {
        if (!armed) return;
        if (elementApi.type === 'bpmn:UserTask') {
          try {
            await engine.stop();
            const state = await engine.getState();
            const stateJson = JSON.stringify(state);
            finish({
              status: 'waiting',
              waitingStageId: elementApi.id,
              stateJson,
            });
          } catch (err) {
            fail(err);
          }
        }
      });

      engine.once('end', async () => {
        try {
          const state = await engine.getState();
          const stateJson = JSON.stringify(state);
          finish({
            status: 'completed',
            waitingStageId: null,
            stateJson,
          });
        } catch (err) {
          fail(err);
        }
      });

      engine.once('error', fail);

      trigger(listener, arm).catch(fail);
    });
  }
}
