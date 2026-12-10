import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runAgentEvaluation } from '../scripts/agent-evaluation-runner.mjs';

const dataset = JSON.parse(fs.readFileSync(new URL('./fixtures/agent-evaluation/tasks.v1.json', import.meta.url), 'utf8'));
const environment = {
  mode: 'protocol-fixture', target: 'fixture', model: 'fixture', modelVersion: '1',
  promptVersion: '1', skillVersion: '1', contractVersion: '1', contractRevision: '1',
  temperature: 0, seed: null, permissionProfile: 'synthetic',
};
describe('agent evaluation runner', () => {
  it('retains all blocked trials and writes evidence without claiming a live run', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-evidence-test-'));
    try {
      const outputDir = path.join(parent, 'evidence');
      const result = await runAgentEvaluation({ dataset, environment, repetitions: 1, outputDir,
        scenarioProvider: undefined, adapter: undefined });
      expect(result).toMatchObject({ expected: 15, recorded: 15, counts: { blocked: 15 }, candidateForIndependentReview: false });
      expect(fs.existsSync(path.join(outputDir, 'OA-ACE-001-1', 'trace.json'))).toBe(true);
      expect(JSON.parse(fs.readFileSync(path.join(outputDir, 'runs.json'), 'utf8')).trials).toHaveLength(15);
    } finally { fs.rmSync(parent, { recursive: true, force: true }); }
  });
  it('rejects live mode without explicit isolated adapter', async () => {
    await expect(runAgentEvaluation({ dataset, environment: { ...environment, mode: 'live-workbench' },
      repetitions: 1, outputDir: path.join(os.tmpdir(), 'oa-rejected'), scenarioProvider: undefined,
      adapter: undefined })).rejects.toThrow('isolated platform adapter');
  });
});
