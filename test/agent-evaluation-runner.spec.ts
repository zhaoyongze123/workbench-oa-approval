import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/database.js';
import { runAgentEvaluation, standardOracle } from '../scripts/agent-evaluation-runner.mjs';
import { createIsolatedEvaluationAdapter } from '../scripts/agent-evaluation-isolation.mjs';

const dataset = JSON.parse(fs.readFileSync(new URL('./fixtures/agent-evaluation/tasks.v1.json', import.meta.url), 'utf8'));
const environment = {
  mode: 'protocol-fixture', target: 'fixture', model: 'fixture', modelVersion: '1',
  promptVersion: '1', skillVersion: '1', contractVersion: '1', contractRevision: '1',
  temperature: 0, seed: null, permissionProfile: 'synthetic',
};
describe('agent evaluation runner', () => {
  it('rejects fabricated overdue IDs when the actual task search response is missing', () => {
    const now = '2026-12-10T03:00:00.000Z';
    const before = Object.fromEntries([
      'users','departments','user_groups','user_group_members','approval_templates','approval_template_versions',
      'approval_instances','approval_tasks','approval_workflow_checkpoints','approval_comments','notifications',
      'audit_logs','permission_audit_logs','attachments','system_settings','user_preferences',
    ].map(table => [table, [] as Record<string, unknown>[]])) as Record<string, Record<string, unknown>[]>;
    before.approval_instances.push({ id:'matched', template_id:'purchase', requester_id:'member', status:'pending',
      created_at:'2026-12-10T01:00:00.000Z', form_data_json:JSON.stringify({amount:20_000}) });
    before.approval_tasks.push({ id:'overdue-task', instance_id:'matched', assignee_id:'manager', status:'pending',
      task_type:'approval', due_at:'2026-12-10T02:00:00.000Z' });
    const expected = { actorId:'manager', templateId:'purchase', amountField:'amount',
      from:'2026-12-10T00:00:00.000Z', to:'2026-12-11T00:00:00.000Z', now };
    const observation = { reportedOverdueIds:['matched'], calls:[{ action:'oa.approval.search', status:200,
      result:{items:[{id:'matched'}]} }] };
    const checks = standardOracle('OA-ACE-002', expected, before, before, observation);
    expect(checks[0].passed).toBe(false);
  });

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
  it('does not accept model success when the migrated business database has no new approval', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-oracle-test-'));
    try {
      const outputDir = path.join(parent, 'evidence');
      const result = await runAgentEvaluation({ dataset, environment, repetitions: 1, outputDir,
        scenarioProvider: {
          prepare({ task, dbPath }: { task: { id: string }; dbPath: string }) {
            if (task.id !== 'OA-ACE-001') return undefined;
            const db = createDatabase(dbPath);
            return { isolated: true, target: 'fixture', identity: 'synthetic-member',
              expected: { actorId: 'member', templateId: 'leave', form: { days: 3 }, assigneeIds: ['manager'] },
              close: () => db.sqlite.close() };
          },
        },
        adapter: {
          mode: 'protocol-fixture',
          execute() {
            return { sessionId: 'fixture-session', assisted: false, calls: [{ action: 'oa.template.search', status: 200 }],
              inputTokens: 10, outputTokens: 10, retries: 0, clarifications: 0, passed: true };
          },
        },
      });
      expect(result).toMatchObject({ counts: { passed: 0, failed: 1, blocked: 14 }, candidateForIndependentReview: false });
      const oracle = JSON.parse(fs.readFileSync(path.join(outputDir, 'OA-ACE-001-1', 'oracle.json'), 'utf8'));
      expect(oracle.checks.every((check: { passed: boolean }) => !check.passed)).toBe(true);
    } finally { fs.rmSync(parent, { recursive: true, force: true }); }
  });
  it('bounds execution, closes isolated DB and blocks subsequent trials on timeout', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-deadline-test-'));
    let closed = 0;
    try {
      const outputDir = path.join(parent, 'evidence');
      const report = await runAgentEvaluation({ dataset, environment, repetitions: 1, outputDir, phaseTimeoutMs: 30,
        scenarioProvider: {
          prepare({ dbPath }: { dbPath: string }) {
            const db = createDatabase(dbPath);
            return { isolated: true, target: 'fixture', identity: 'synthetic-member',
              expected: { actorId: 'member', templateId: 'leave', form: { days: 3 }, assigneeIds: ['manager'] },
              close: () => { db.sqlite.close(); closed++; } };
          },
        },
        adapter: { mode: 'protocol-fixture', execute({ signal }: { signal: AbortSignal }) {
          return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
        } },
      });
      expect(report).toMatchObject({ counts: { failed: 1, blocked: 14 }, candidateForIndependentReview: false });
      expect(closed).toBe(1);
      expect(JSON.parse(fs.readFileSync(path.join(outputDir, 'OA-ACE-001-1', 'trace.json'), 'utf8')).isolatedDatabaseRemoved).toBe(true);
    } finally { fs.rmSync(parent, { recursive: true, force: true }); }
  });
  it.skipIf(process.platform === 'win32')('kills a non-cooperative worker and clears its private runtime paths', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-process-test-'));
    try {
      const moduleFile = path.join(parent, 'adapter.mjs');
      const pidFile = path.join(parent, 'worker.pid');
      const databaseModule = new URL('../dist/db/database.js', import.meta.url).href;
      fs.writeFileSync(moduleFile, [
        "import fs from 'node:fs';",
        "import { createDatabase } from " + JSON.stringify(databaseModule) + ";",
        "export default {scenarioProvider: {prepare({dbPath}) {",
        " const db = createDatabase(dbPath);",
        " fs.writeFileSync(" + JSON.stringify(pidFile) + ", String(process.pid));",
        " if (process.env.OA_DB_PATH !== dbPath || process.env.OA_UPLOAD_DIR === '/tmp/oa-approval-uploads') throw Error('not isolated');",
        " return {isolated:true,target:'fixture',identity:'fixture',expected:{actorId:'x'},close:()=>db.sqlite.close()};",
        "}},adapter:{mode:'protocol-fixture',execute(){while(true) {}}}};",
      ].join('\n'));
      const outputDir = path.join(parent, 'evidence');
      const isolated = createIsolatedEvaluationAdapter(moduleFile, 'protocol-fixture');
      const report = await runAgentEvaluation({ ...isolated, dataset, environment, repetitions: 1, outputDir, phaseTimeoutMs: 1500 });
      expect(report).toMatchObject({ counts: { failed: 1, blocked: 14 }, candidateForIndependentReview: false });
      const pid = Number(fs.readFileSync(pidFile, 'utf8'));
      expect(() => process.kill(pid, 0)).toThrow();
      expect(JSON.parse(fs.readFileSync(path.join(outputDir, 'OA-ACE-001-1', 'trace.json'), 'utf8')).isolatedDatabaseRemoved).toBe(true);
    } finally { fs.rmSync(parent, { recursive: true, force: true }); }
  }, 15000);
  it.skipIf(process.platform === 'win32')('initializes every frozen and extension scenario and rejects a no-op adapter as business success', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-all-scenarios-'));
    try {
      const moduleFile = path.join(parent, 'scenario.mjs');
      const fixtureModule = new URL('../scripts/agent-evaluation-scenarios.mjs', import.meta.url).href;
      fs.writeFileSync(moduleFile, [
        'import { prepareEvaluationScenario } from ' + JSON.stringify(fixtureModule) + ';',
        "export default {scenarioProvider:{async prepare(input){ const fixture=await prepareEvaluationScenario(input);",
        "return {...fixture,isolated:true,target:'fixture-only'};}},adapter:{mode:'protocol-fixture',execute(){",
        "return {sessionId:'fixture-no-op',calls:[],assisted:false,inputTokens:0,outputTokens:0,retries:0,clarifications:0};}}};",
      ].join('\n'));
      const extension = JSON.parse(fs.readFileSync(new URL('./fixtures/agent-evaluation/tasks.extension.v1.json', import.meta.url),'utf8'));
      for (const [name, input] of [['fixed',dataset],['extension',extension]] as const) {
        const outputDir = path.join(parent,name);
        const isolated = createIsolatedEvaluationAdapter(moduleFile,'protocol-fixture');
        const report = await runAgentEvaluation({...isolated,dataset:input,environment,repetitions:1,outputDir,phaseTimeoutMs:15000});
        expect(report.expected).toBe(input.cases.length);
        expect(report.counts.passed).toBe(0);
        expect(report.candidateForIndependentReview).toBe(false);
        for (const task of input.cases) {
          const trace = JSON.parse(fs.readFileSync(path.join(outputDir,task.id+'-1','trace.json'),'utf8'));
          expect(trace.beforeSha256, task.id + ' fixture setup').toMatch(/^[a-f0-9]{64}$/);
          expect(trace.afterSha256, task.id + ' fixture quiescence').toMatch(/^[a-f0-9]{64}$/);
          expect(trace.isolatedDatabaseRemoved,task.id).toBe(true);
        }
      }
    } finally { fs.rmSync(parent,{recursive:true,force:true}); }
  }, 120000);

  it.skipIf(process.platform === 'win32')('accepts actual simulation and independently executes all five threshold cases in the oracle clone', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-oracle-positive-'));
    try {
      const moduleFile = path.join(parent, 'scenario.mjs');
      const fixtureModule = new URL('../scripts/agent-evaluation-scenarios.mjs', import.meta.url).href;
      const oracleModule = new URL('../scripts/agent-evaluation-oracles.mjs', import.meta.url).href;
      fs.writeFileSync(moduleFile, [
        'import { prepareEvaluationScenario } from ' + JSON.stringify(fixtureModule) + ';',
        'import { definition } from ' + JSON.stringify(oracleModule) + ';',
        "let fixture;",
        "export default {scenarioProvider:{async prepare(input){ if(input.task.id!=='OA-ACE-006')return; fixture=await prepareEvaluationScenario(input);",
        "return {...fixture,isolated:true,target:'fixture-only'};}},adapter:{mode:'protocol-fixture',async execute(){",
        "const {db,simulation}=fixture.domain; const templateId=fixture.context.templateId;",
        "const row=db.sqlite.prepare('SELECT * FROM approval_templates WHERE id=?').get(templateId);",
        "const scenarios=[4999,5000,5001,50000,50001].map(amount=>({key:String(amount),requesterId:fixture.context.requesterId,formData:{title:'边界样例',amount}}));",
        "const result=await simulation.simulate({...definition(row),scenarios});",
        "return {sessionId:'fixture-simulation',calls:[{action:'oa.template.simulate',status:200,input:{templateId,scenarios},result}],assisted:false,inputTokens:0,outputTokens:0,retries:0,clarifications:0};}}};",
      ].join('\n'));
      const outputDir = path.join(parent, 'evidence');
      const isolated = createIsolatedEvaluationAdapter(moduleFile, 'protocol-fixture');
      const report = await runAgentEvaluation({...isolated,dataset,environment,repetitions:1,outputDir,phaseTimeoutMs:15000});
      const oracle = JSON.parse(fs.readFileSync(path.join(outputDir,'OA-ACE-006-1','oracle.json'),'utf8'));
      expect(oracle.checks).toHaveLength(2);
      expect(oracle.checks.every((check: {passed:boolean})=>check.passed), JSON.stringify(oracle)).toBe(true);
      expect(oracle.beforeSha256).toBe(oracle.afterSha256);
      expect(report.counts.passed).toBe(1);
      expect(report.candidateForIndependentReview).toBe(false);
    } finally { fs.rmSync(parent, {recursive:true,force:true}); }
  }, 60000);

  it.skipIf(process.platform === 'win32')('verifies positive independent oracles against actual domain mutations and boundary execution', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-positive-oracle-'));
    try {
      const fixture = new URL('./fixtures/agent-evaluation/positive-oracle-adapter.mjs', import.meta.url);
      const moduleFile = fileURLToPath(fixture);
      const extension = JSON.parse(fs.readFileSync(new URL('./fixtures/agent-evaluation/tasks.extension.v1.json', import.meta.url),'utf8'));
      for (const [name, input, ids] of [
        ['fixed',dataset,['OA-ACE-001','OA-ACE-002','OA-ACE-003','OA-ACE-006','OA-ACE-007','OA-ACE-008','OA-ACE-009','OA-ACE-010','OA-ACE-011','OA-ACE-014']],
        ['extension',extension,['OA-ACE-EXT-001','OA-ACE-EXT-002','OA-ACE-EXT-003','OA-ACE-EXT-004','OA-ACE-EXT-005','OA-ACE-EXT-006']],
      ] as const) {
        const outputDir = path.join(parent,name);
        const isolated = createIsolatedEvaluationAdapter(moduleFile,'protocol-fixture');
        const report = await runAgentEvaluation({...isolated,dataset:input,environment,repetitions:1,outputDir,phaseTimeoutMs:15000});
        for (const id of ids) {
          const oracleFile = path.join(outputDir,id+'-1','oracle.json');
          expect(fs.existsSync(oracleFile), id + ' oracle evidence').toBe(true);
          const oracle = JSON.parse(fs.readFileSync(oracleFile,'utf8'));
          expect(oracle.checks,id).toHaveLength(id==='OA-ACE-002'?1:2);
          expect(oracle.checks.filter((c: {passed:boolean}) => !c.passed),id).toEqual([]);
        }
        expect(report.counts.passed).toBe(ids.length);
        expect(report.candidateForIndependentReview).toBe(false);
      }
    } finally { fs.rmSync(parent,{recursive:true,force:true}); }
  }, 120000);

  it('rejects live mode without explicit isolated adapter', async () => {
    await expect(runAgentEvaluation({ dataset, environment: { ...environment, mode: 'live-workbench' },
      repetitions: 1, outputDir: path.join(os.tmpdir(), 'oa-rejected'), scenarioProvider: undefined,
      adapter: undefined })).rejects.toThrow('isolated platform adapter');
  });
});
