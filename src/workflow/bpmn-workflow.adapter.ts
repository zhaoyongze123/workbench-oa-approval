import { EventEmitter } from 'node:events';
import { Injectable } from '@nestjs/common';
import { evaluate as evaluateFeel, parseExpression } from '@bpmn-io/feelin';
import { BpmnModdle } from 'bpmn-moddle';
import { Engine } from 'bpmn-engine';

export interface WorkflowStepResult {
  status: 'waiting' | 'completed';
  waitingStageId: string | null;
  stateJson: string;
}

export interface WorkflowStepV2Result {
  status: 'waiting' | 'completed';
  waitingStageIds: string[];
  ccTriggeredIds: string[];
  stateJson: string;
}

const ALLOWED_BPMN_TYPES = new Set([
  'bpmn:Definitions',
  'bpmn:Process',
  'bpmn:StartEvent',
  'bpmn:EndEvent',
  'bpmn:UserTask',
  'bpmn:Task',
  'bpmn:ExclusiveGateway',
  'bpmn:ParallelGateway',
  'bpmn:SequenceFlow',
  'bpmn:FormalExpression',
]);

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

function stripFeelPrefix(rawExpression: string): string {
  const trimmed = rawExpression.trim();
  return trimmed.startsWith('=') ? trimmed.slice(1).trim() : trimmed;
}

export function validateFeelSyntax(rawExpression: string): string {
  const expr = stripFeelPrefix(rawExpression);
  if (!expr) {
    throw new Error('Empty FEEL expression is not allowed');
  }
  for (const pattern of FORBIDDEN_EXPR_PATTERNS) {
    if (pattern.test(expr)) {
      throw new Error(`Unsafe expression rejected: ${expr}`);
    }
  }
  const tree = parseExpression(expr, {}, undefined);
  let hasError = false;
  tree.iterate({
    enter(node: { type: { isError: boolean } }) {
      if (node.type.isError) {
        hasError = true;
      }
    },
  });
  if (hasError) {
    throw new Error(`Invalid FEEL syntax: ${expr}`);
  }
  return expr;
}

export function evaluateSafeFeel(
  rawExpression: string,
  context: Record<string, unknown>,
): unknown {
  const expr = validateFeelSyntax(rawExpression);
  const result = evaluateFeel(expr, context);
  if (result.warnings && result.warnings.length > 0) {
    throw new Error(
      `Invalid FEEL expression "${expr}": ${result.warnings.map((w) => w.message).join('; ')}`,
    );
  }
  return result.value;
}

export async function assertSafeBpmnXml(bpmnXml: string): Promise<void> {
  const moddle = new BpmnModdle();
  let rootElement: Record<string, unknown>;
  try {
    const parsed = await moddle.fromXML(bpmnXml);
    rootElement = parsed.rootElement as unknown as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `Invalid BPMN XML: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }

  const visited = new Set<unknown>();
  const inspectNode = (node: unknown): void => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node) inspectNode(item);
      return;
    }

    const record = node as Record<string, unknown>;
    const typeName = record.$type;
    if (typeof typeName === 'string') {
      if (!ALLOWED_BPMN_TYPES.has(typeName)) {
        throw new Error(`Disallowed BPMN element type: ${typeName}`);
      }
      if (typeof record.scriptFormat === 'string' && record.scriptFormat.length > 0) {
        throw new Error(`Disallowed scriptFormat attribute on ${typeName}`);
      }
      if (
        typeName === 'bpmn:FormalExpression' &&
        typeof record.language === 'string' &&
        record.language.toLowerCase() !== 'feel'
      ) {
        throw new Error(`Disallowed expression language: ${record.language}`);
      }
      if (typeName === 'bpmn:FormalExpression' && typeof record.body === 'string') {
        validateFeelSyntax(record.body);
      }
    }

    for (const [key, val] of Object.entries(record)) {
      if (key === '$parent') continue;
      if (val && typeof val === 'object') {
        inspectNode(val);
      }
    }
  };

  inspectNode(rootElement);
}

function createFeelExpressions() {
  return {
    resolveExpression(expression: string) {
      return (scope?: Record<string, unknown>) => {
        const envVars = (
          scope?.environment as { variables?: Record<string, unknown> } | undefined
        )?.variables;
        const content = scope?.content as Record<string, unknown> | undefined;
        const value = evaluateSafeFeel(expression, {
          ...envVars,
          ...content,
        });
        if (typeof value !== 'boolean') {
          throw new Error(
            `FEEL condition "${expression}" must evaluate to a boolean, got ${typeof value}`,
          );
        }
        return value;
      };
    },
  };
}

@Injectable()
export class BpmnWorkflowAdapter {
  async startProcess(
    bpmnXml: string,
    variables: Record<string, unknown>,
    timeoutMs = 5000,
  ): Promise<WorkflowStepResult> {
    await assertSafeBpmnXml(bpmnXml);

    const engine = new Engine({
      name: 'oa-approval',
      source: bpmnXml,
      expressions: createFeelExpressions(),
      variables,
    });

    return this.runUntilWaitOrEnd(
      engine,
      async (listener, arm) => {
        arm(true);
        await engine.execute({ variables, listener });
      },
      timeoutMs,
    );
  }

  async signalStage(
    stateJson: string,
    stageId: string,
    variables: Record<string, unknown>,
    timeoutMs = 5000,
  ): Promise<WorkflowStepResult> {
    const parsedState = JSON.parse(stateJson) as Record<string, unknown>;
    if (parsedState?.terminated === true) {
      throw new Error(
        `Cannot signal terminated BPMN snapshot (reason=${String(parsedState.reason ?? 'unknown')})`,
      );
    }
    const engine = new Engine({
      expressions: createFeelExpressions(),
    }).recover(parsedState as never);

    return this.runUntilWaitOrEnd(
      engine,
      async (listener, arm) => {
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
      },
      timeoutMs,
    );
  }

  private async runUntilWaitOrEnd(
    engine: Engine,
    trigger: (listener: EventEmitter, arm: (v: boolean) => void) => Promise<void>,
    timeoutMs: number,
  ): Promise<WorkflowStepResult> {
    const listener = new EventEmitter();

    return new Promise<WorkflowStepResult>((resolve, reject) => {
      let settled = false;
      let armed = true;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        void engine.stop();
        reject(new Error(`BPMN execution timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      const arm = (v: boolean) => {
        armed = v;
      };

      const finish = (result: WorkflowStepResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      listener.on('activity.wait', (elementApi) => {
        if (!armed) return;
        if (elementApi.type === 'bpmn:UserTask') {
          void (async () => {
            try {
              await engine.stop();
              const state = await engine.getState();
              finish({
                status: 'waiting',
                waitingStageId: elementApi.id,
                stateJson: JSON.stringify(state),
              });
            } catch (err) {
              fail(err);
            }
          })();
        }
      });

      engine.once('end', () => {
        void (async () => {
          try {
            const state = await engine.getState();
            finish({
              status: 'completed',
              waitingStageId: null,
              stateJson: JSON.stringify(state),
            });
          } catch (err) {
            fail(err);
          }
        })();
      });

      engine.once('error', fail);

      trigger(listener, arm).catch(fail);
    });
  }

  async startProcessV2(
    bpmnXml: string,
    variables: Record<string, unknown>,
    timeoutMs = 15000,
  ): Promise<WorkflowStepV2Result> {
    await assertSafeBpmnXml(bpmnXml);
    const ccTriggeredIds: string[] = [];

    const engine = new Engine({
      name: 'oa-approval-v2',
      source: bpmnXml,
      expressions: createFeelExpressions(),
      variables,
      extensions: {
        ccCapture(activity: {
          id: string;
          type: string;
          on: (event: string, cb: () => void) => void;
        }) {
          if (activity.type === 'bpmn:Task' && activity.id.startsWith('cc_')) {
            activity.on('end', () => {
              ccTriggeredIds.push(activity.id);
            });
          }
        },
      },
    });

    return this.runV2UntilSettled(
      engine,
      ccTriggeredIds,
      async (listener, arm, waitingIds) => {
        arm(true);
        await engine.execute({ variables, listener });
        void waitingIds;
      },
      timeoutMs,
    );
  }

  async signalStageV2(
    stateJson: string,
    stageId: string,
    variables: Record<string, unknown>,
    timeoutMs = 15000,
  ): Promise<WorkflowStepV2Result> {
    const parsedState = JSON.parse(stateJson) as Record<string, unknown>;
    if (parsedState?.terminated === true) {
      throw new Error(
        `Cannot signal terminated BPMN snapshot (reason=${String(parsedState.reason ?? 'unknown')})`,
      );
    }

    const ccTriggeredIds: string[] = [];
    const engine = new Engine({
      expressions: createFeelExpressions(),
      extensions: {
        ccCapture(activity: {
          id: string;
          type: string;
          on: (event: string, cb: () => void) => void;
        }) {
          if (activity.type === 'bpmn:Task' && activity.id.startsWith('cc_')) {
            activity.on('end', () => {
              ccTriggeredIds.push(activity.id);
            });
          }
        },
      },
    }).recover(parsedState as never);

    return this.runV2UntilSettled(
      engine,
      ccTriggeredIds,
      async (listener, arm, waitingIds, scheduleCheck) => {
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
        waitingIds.delete(stageId);
        arm(true);
        waiting.signal(variables);
        scheduleCheck(false);
      },
      timeoutMs,
    );
  }

  private async runV2UntilSettled(
    engine: Engine,
    ccTriggeredIds: string[],
    trigger: (
      listener: EventEmitter,
      arm: (v: boolean) => void,
      waitingIds: Set<string>,
      scheduleCheck: (forceEnd?: boolean) => void,
    ) => Promise<void>,
    timeoutMs: number,
  ): Promise<WorkflowStepV2Result> {
    const listener = new EventEmitter();

    return new Promise<WorkflowStepV2Result>((resolve, reject) => {
      let settled = false;
      let armed = true;
      let completed = false;
      let inFlight = 0;
      let immediateHandle: ReturnType<typeof setImmediate> | null = null;
      const waitingIds = new Set<string>();

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (immediateHandle) clearImmediate(immediateHandle);
        void engine.stop();
        reject(new Error(`BPMN v2 execution timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (immediateHandle) clearImmediate(immediateHandle);
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const finish = async () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (immediateHandle) clearImmediate(immediateHandle);
        try {
          if (!completed) {
            await engine.stop();
          }
          const state = await engine.getState();
          resolve({
            status: completed ? 'completed' : 'waiting',
            waitingStageIds: completed ? [] : [...waitingIds],
            ccTriggeredIds,
            stateJson: JSON.stringify(state),
          });
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      };

      const scheduleCheck = (forceEnd = false) => {
        if (settled) return;
        if (immediateHandle) clearImmediate(immediateHandle);
        immediateHandle = setImmediate(() => {
          if (settled) return;
          if (forceEnd || completed || inFlight === 0) {
            void finish();
          }
        });
      };

      listener.on('activity.enter', () => {
        if (armed) inFlight += 1;
      });

      listener.on('activity.wait', (elementApi: { id: string; type: string }) => {
        if (elementApi.type === 'bpmn:UserTask') {
          waitingIds.add(elementApi.id);
        }
        if (armed) {
          inFlight = Math.max(0, inFlight - 1);
          if (inFlight === 0) scheduleCheck(false);
        }
      });

      listener.on('activity.leave', () => {
        if (armed) {
          inFlight = Math.max(0, inFlight - 1);
          if (inFlight === 0) scheduleCheck(false);
        }
      });

      listener.on('activity.error', (err: unknown) => {
        fail(err);
      });

      engine.once('end', () => {
        completed = true;
        scheduleCheck(true);
      });

      engine.once('error', fail);

      trigger(listener, (v) => {
        armed = v;
      }, waitingIds, scheduleCheck).catch(fail);
    });
  }
}
