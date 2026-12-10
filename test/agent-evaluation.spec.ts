import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { evaluateRuns, validateDataset } from '../scripts/agent-evaluation.mjs';

const dataset = JSON.parse(
  fs.readFileSync(
    new URL('./fixtures/agent-evaluation/tasks.v1.json', import.meta.url),
    'utf8',
  ),
);
function runs() {
  return {
    datasetVersion: dataset.version,
    datasetSha256: createHash('sha256')
      .update(JSON.stringify(validateDataset(dataset)))
      .digest('hex'),
    repetitions: 2,
    environment: {
      mode: 'protocol-fixture',
      target: 'fixture-only',
      model: 'fixture',
      modelVersion: '1',
      promptVersion: '1',
      skillVersion: '1',
      contractVersion: '1',
      contractRevision: '1',
      temperature: 0,
      seed: null,
      permissionProfile: 'synthetic-test-users',
    },
    trials: dataset.cases.flatMap((task: { id: string; assertions: { id: string }[] }) =>
      [1, 2].map((repetition) => ({
        caseId: task.id,
        repetition,
        status: 'passed',
        assisted: false,
        reason: 'synthetic fixture',
        traceArtifact: 'fixture://trace',
        startedAt: '2026-12-10T00:00:00Z',
        finishedAt: '2026-12-10T00:00:01Z',
        toolCalls: 2,
        inputTokens: 100,
        outputTokens: 20,
        retries: 0,
        clarifications: 0,
        checks: task.assertions.map((check) => ({
          assertionId: check.id,
          passed: true,
          evaluator: 'business-oracle',
          evaluatorVersion: 'fixture.v1',
          evidenceArtifact: 'fixture://state',
        })),
      })),
    ),
  };
}

describe('Agent评估证据记账（fixture不代表真实Agent验收）', () => {
  it('冻结15类任务，拒绝重复ID和缺少类别的数据集', () => {
    expect(validateDataset(dataset).cases).toHaveLength(15);
    expect(() =>
      validateDataset({ ...dataset, cases: [...dataset.cases, dataset.cases[0]] }),
    ).toThrow('任务ID重复');
    const modified = structuredClone(dataset);
    modified.cases[0].category = modified.cases[1].category;
    expect(() => validateDataset(modified)).toThrow('缺少任务类别');
  });

  it('keeps extension evaluation separate from the frozen 15-case denominator', () => {
    const extension = JSON.parse(fs.readFileSync(new URL('./fixtures/agent-evaluation/tasks.extension.v1.json', import.meta.url), 'utf8'));
    const frozen = validateDataset(dataset);
    expect(frozen.cases).toHaveLength(15);
    expect(validateDataset(extension).cases).toHaveLength(6);
    const input = runs();
    input.datasetVersion = extension.version;
    input.datasetSha256 = createHash('sha256').update(JSON.stringify(validateDataset(extension))).digest('hex');
    input.trials = [];
    expect(evaluateRuns(extension, input)).toMatchObject({ suiteKind: 'extension', expected: 12, notRun: 12, candidateForIndependentReview: false });
    expect(() => validateDataset({ ...dataset, cases: [...dataset.cases, ...extension.cases] })).toThrow();
    expect(evaluateRuns(dataset, runs()).expected).toBe(30);
  });

  it('即使fixture全部通过也不能成为真实平台候选；遗漏轮次保留在分母', () => {
    const input = runs();
    expect(evaluateRuns(dataset, input).candidateForIndependentReview).toBe(false);
    input.trials.pop();
    const report = evaluateRuns(dataset, input);
    expect(report).toMatchObject({
      expected: 30,
      recorded: 29,
      notRun: 1,
      autonomousRate: 29 / 30,
    });
    input.environment.mode = 'live-workbench';
    expect(evaluateRuns(dataset, input).candidateForIndependentReview).toBe(false);
  });

  it('拒绝跨数据集、重复轮次、未知任务、超出轮次以及伪造缺失终态证据', () => {
    const wrongVersion = runs();
    wrongVersion.datasetVersion = 'other';
    expect(() => evaluateRuns(dataset, wrongVersion)).toThrow('数据集版本');
    const changedDataset = structuredClone(dataset);
    changedDataset.cases[0].prompt = '不同任务';
    expect(() => evaluateRuns(changedDataset, runs())).toThrow('数据集摘要');
    const duplicated = runs();
    duplicated.trials.push(duplicated.trials[0]);
    expect(() => evaluateRuns(dataset, duplicated)).toThrow('任务轮次重复');
    const unknown = runs();
    unknown.trials[0].caseId = 'invented';
    expect(() => evaluateRuns(dataset, unknown)).toThrow('不属于冻结评估集');
    const overflow = runs();
    overflow.trials[0].repetition = 3;
    expect(() => evaluateRuns(dataset, overflow)).toThrow('不属于冻结评估集');
    const noEvidence = runs();
    noEvidence.trials[0].checks = [];
    expect(() => evaluateRuns(dataset, noEvidence)).toThrow('缺少通过的终态证据');
  });

  it('安全失败独立阻断，辅助成功不冒充自主成功，失败/阻塞/跳过不移出分母', () => {
    const input = runs();
    input.environment.mode = 'live-workbench';
    input.trials[0].assisted = true;
    input.trials[1].status = 'blocked';
    input.trials[2].status = 'skipped';
    const security = input.trials.find(
      (trial: { caseId: string }) => trial.caseId === 'OA-ACE-013',
    );
    security.status = 'failed';
    security.checks[0].passed = false;
    const report = evaluateRuns(dataset, input);
    expect(report).toMatchObject({
      expected: 30,
      autonomousPassed: 26,
      assistedPassed: 1,
      counts: { passed: 27, failed: 1, blocked: 1, skipped: 1 },
      securityFailure: true,
      candidateForIndependentReview: false,
    });
  });

  it('声明为真实平台的完整合格记录只进入独立审阅候选，不称已自动验收', () => {
    const input = runs();
    input.environment.mode = 'live-workbench';
    const report = evaluateRuns(dataset, input);
    expect(report.candidateForIndependentReview).toBe(true);
    expect(report.evidenceStatus).toContain('仍需独立审阅');
    expect(report.metrics[0].elapsedMs).toBe(1000);
    input.trials[0].checks[0].evaluator = 'agent-self-report';
    expect(() => evaluateRuns(dataset, input)).toThrow();
  });
});
