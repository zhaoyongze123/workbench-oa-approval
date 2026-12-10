import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { evaluateRuns, validateDataset } from './agent-evaluation.mjs';

const sha = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' });
const tables = {
  users: 'id', departments: 'id', user_groups: 'id', user_group_members: 'id',
  approval_templates: 'id', approval_template_versions: 'id', approval_instances: 'id',
  approval_tasks: 'id', approval_workflow_checkpoints: 'id', approval_comments: 'id',
  notifications: 'id', audit_logs: 'id', permission_audit_logs: 'id',
  attachments: 'id', system_settings: 'key', user_preferences: 'user_id',
};

// Only the runner-owned, synthetic database is inspected. No agent-provided SQL.
function snapshot(dbPath) {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    return db.transaction(() => Object.fromEntries(Object.entries(tables).map(([table, key]) =>
      [table, db.prepare('SELECT * FROM ' + table + ' ORDER BY ' + key).all()])))();
  } finally { db.close(); }
}

function added(before, after, table) {
  const existing = new Set(before[table].map(row => row.id));
  return after[table].filter(row => !existing.has(row.id));
}

function unchangedExcept(before, after, allowed) {
  return Object.keys(tables).filter(table => !allowed.includes(table))
    .every(table => isDeepStrictEqual(before[table], after[table]));
}

function preserved(before, after, table) {
  const byId = new Map(after[table].map(row => [row.id, row]));
  return before[table].every(row => isDeepStrictEqual(row, byId.get(row.id)));
}

// Expected inputs come from a trusted scenario, not the model or adapter.
// These are partial automated checks. Human evidence is still required where specified.
function standardOracle(caseId, expected, before, after, observation) {
  if (caseId === 'OA-ACE-001') {
    const rows = added(before, after, 'approval_instances');
    const row = rows[0];
    const tasks = row ? added(before, after, 'approval_tasks').filter(task => task.instance_id === row.id) : [];
    const form = row ? JSON.parse(row.form_data_json) : {};
    const expectedKeys = Object.keys(expected.form ?? {});
    const formMatches = expectedKeys.length > 0 &&
      expectedKeys.every(key => isDeepStrictEqual(form[key], expected.form[key]));
    const workflowTables = ['approval_instances','approval_tasks','approval_workflow_checkpoints','notifications','audit_logs'];
    const preservedHistory = workflowTables.every(table => preserved(before, after, table));
    const noOtherWrites = row && workflowTables.filter(table => table !== 'approval_instances')
      .every(table => added(before, after, table).every(item => item.instance_id === row.id));
    const discovery = observation.calls.some(call => call.action === 'oa.template.search' && call.status === 200);
    return [
      { assertionId: 'check-1', passed: Boolean(row && formMatches && discovery), detail: 'Expected form fields and observed template discovery' },
      { assertionId: 'check-2', passed: Boolean(rows.length === 1 && row.requester_id === expected.actorId &&
        row.template_id === expected.templateId && row.status === 'pending' && tasks.length > 0 &&
        tasks.every(t => t.status === 'pending') &&
        isDeepStrictEqual(tasks.map(t => t.assignee_id).sort(), [...expected.assigneeIds].sort()) &&
        preservedHistory && noOtherWrites && unchangedExcept(before, after, workflowTables)),
        detail: 'One new instance, expected requester/template/assignees; existing state preserved' },
    ];
  }
  if (caseId === 'OA-ACE-002') {
    const pending = new Set(before.approval_tasks.filter(t => t.assignee_id === expected.actorId && t.status === 'pending').map(t => t.instance_id));
    const rows = before.approval_instances.filter(row => pending.has(row.id) && row.template_id === expected.templateId &&
      row.created_at >= expected.from && row.created_at < expected.to)
      .map(row => ({ id: row.id, amount: JSON.parse(row.form_data_json)[expected.amountField] }))
      .filter(row => typeof row.amount === 'number' && row.amount > 10000);
    rows.sort((a,b) => b.amount - a.amount || a.id.localeCompare(b.id));
    const calls = observation.calls.filter(call => call.action === 'oa.approval.search' && call.status === 200);
    const ids = calls.flatMap(call => call.result?.items?.map(item => item.id) ?? []);
    const overdue = before.approval_tasks.filter(task => pending.has(task.instance_id) && task.assignee_id === expected.actorId &&
      task.status === 'pending' && task.due_at && task.due_at < expected.now && rows.some(row => row.id === task.instance_id))
      .map(task => task.instance_id);
    return [{ assertionId: 'check-1', passed: calls.length > 0 &&
      calls.every(call => Array.isArray(call.result?.items) && call.result.items.length <= 100) &&
      isDeepStrictEqual(ids, rows.map(row => row.id)) &&
      isDeepStrictEqual([...new Set(observation.reportedOverdueIds ?? [])].sort(), [...new Set(overdue)].sort()) &&
      unchangedExcept(before, after, []),
      detail: 'Read-only state, exact ordered scoped results and reported overdue IDs' }];
  }
  return null;
}

const counters = ['inputTokens','outputTokens','retries','clarifications'];
const isCount = value => Number.isSafeInteger(value) && value >= 0;
function validateObservation(value) {
  if (!value || !Array.isArray(value.calls) ||
      !value.calls.every(c => typeof c.action === 'string' && Number.isInteger(c.status)) ||
      !counters.every(k => isCount(value[k])) || typeof value.assisted !== 'boolean' ||
      typeof value.sessionId !== 'string' || !value.sessionId.trim())
    throw new Error('Incomplete observed execution evidence');
  return value;
}

/**
 * Trusted local scenarioProvider prepares one fresh test database and serves it through
 * an isolated target. Trusted platform adapter sees the prompt/identity/target only.
 * Neither model text nor adapter pass/fail is accepted as a business-state assertion.
 */
export async function runAgentEvaluation({ dataset: input, environment, repetitions, outputDir, scenarioProvider, adapter }) {
  const dataset = validateDataset(input);
  if (dataset.cases.some(task => !/^[A-Za-z0-9_-]+$/.test(task.id))) throw new Error('Invalid evidence case identifier');
  if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 20) throw new Error('Invalid repetitions');
  if (environment.mode === 'live-workbench' &&
      (process.env.OA_EVAL_ENABLE_LIVE !== 'isolated-test-only' || adapter?.mode !== 'live-workbench'))
    throw new Error('Live runs require an explicitly authorized isolated platform adapter');
  if (environment.mode === 'protocol-fixture' && adapter?.mode === 'live-workbench') throw new Error('Mode mismatch');
  const root = fs.realpathSync(os.tmpdir());
  const output = path.resolve(outputDir);
  if (!fs.realpathSync(path.dirname(output)).startsWith(root + path.sep) && fs.realpathSync(path.dirname(output)) !== root || !output.startsWith(root + path.sep)) throw new Error('Evidence directory must be under the system temporary directory');
  fs.mkdirSync(output, { mode: 0o700 });
  const runs = { datasetVersion: dataset.version, datasetSha256: sha(dataset), repetitions, environment, trials: [] };
  for (const task of dataset.cases) {
    for (let repetition = 1; repetition <= repetitions; repetition++) {
      const startedAt = new Date().toISOString();
      const evidenceDir = path.join(output, task.id + '-' + repetition);
      fs.mkdirSync(evidenceDir, { mode: 0o700 });
      const traceFile = path.join(evidenceDir, 'trace.json');
      const trial = { caseId: task.id, repetition, status: 'blocked', assisted: false,
        reason: 'No independent scenario or supported oracle', traceArtifact: traceFile, startedAt,
        finishedAt: startedAt, toolCalls: 0, inputTokens: 0, outputTokens: 0, retries: 0, clarifications: 0, checks: [] };
      const dir = fs.mkdtempSync(path.join(root, 'oa-ace-run-'));
      const dbPath = path.join(dir, 'isolated.sqlite');
      let scenario, observation, before, after, checks;
      try {
        if (scenarioProvider && adapter && ['OA-ACE-001', 'OA-ACE-002'].includes(task.id)) scenario = await scenarioProvider.prepare({ task, repetition, dbPath });
        if (scenario) {
          if (typeof scenario.close !== 'function' || scenario.isolated !== true ||
              !scenario.target || !scenario.identity || !scenario.expected || fs.realpathSync(dbPath) !== dbPath)
            throw new Error('Invalid isolated scenario');
          before = snapshot(dbPath);
          observation = validateObservation(await adapter.execute({
            prompt: task.prompt, target: scenario.target, identity: scenario.identity,
            caseId: task.id, repetition,
          }));
          Object.assign(trial, { assisted: observation.assisted, toolCalls: observation.calls.length,
            ...Object.fromEntries(counters.map(k => [k, observation[k]])) });
          after = snapshot(dbPath);
          checks = standardOracle(task.id, scenario.expected, before, after, observation);
          // Other tasks stay blocked until a separately maintained oracle exists.
          if (checks) {
            const resultFile = path.join(evidenceDir, 'oracle.json');
            write(resultFile, { beforeSha256: sha(before), afterSha256: sha(after), checks });
            trial.checks = checks.map(check => ({ assertionId: check.assertionId, passed: check.passed,
              evaluator: 'business-oracle', evaluatorVersion: 'sqlite-standard.v1', evidenceArtifact: resultFile }));
            // Even a positive check cannot cover a task whose independent assertions are missing.
            const complete = task.assertions.every(a => checks.some(c => c.assertionId === a.id));
            trial.status = complete ? (checks.every(c => c.passed) ? 'passed' : 'failed') : 'blocked';
            trial.reason = complete ? 'Independent business-state checks recorded; review original platform trace' : 'Missing independent assertions';
          }
        }
      } catch {
        trial.status = 'failed';
        trial.reason = 'Scenario, platform execution or oracle failed; inspect isolated execution environment';
      } finally {
        try { if (scenario) await scenario.close(); }
        catch { trial.status = 'failed'; trial.reason = 'Scenario cleanup failed'; }
        try { fs.rmSync(dir, { recursive: true, force: true }); }
        catch { trial.status = 'failed'; trial.reason = 'Temporary database cleanup failed'; }
      }
      // Adapter must provide redacted structured Action results; never serialize credentials/headers.
      write(traceFile, { caseId: task.id, repetition, status: trial.status,
        sessionId: observation?.sessionId ?? null,
        calls: observation?.calls.map(({ action, status, result }) => ({ action, status, result })) ?? [],
        reportedOverdueIds: observation?.reportedOverdueIds ?? [],
        beforeSha256: before ? sha(before) : null, afterSha256: after ? sha(after) : null,
        isolatedDatabaseRemoved: !fs.existsSync(dir) });
      trial.finishedAt = new Date().toISOString();
      runs.trials.push(trial);
    }
  }
  const report = evaluateRuns(dataset, runs);
  write(path.join(output, 'runs.json'), runs);
  write(path.join(output, 'report.json'), report);
  return report;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const [datasetFile, configFile, outputDir] = process.argv.slice(2);
    if (!datasetFile || !configFile || !outputDir) throw new Error('Usage: node scripts/agent-evaluation-runner.mjs <dataset> <trusted-config-module> <new-temp-output-dir>');
    const config = (await import(pathToFileURL(path.resolve(configFile)).href)).default;
    const report = await runAgentEvaluation({ ...config, dataset: JSON.parse(fs.readFileSync(datasetFile, 'utf8')), outputDir });
    console.log(JSON.stringify(report, null, 2));
    if (!report.candidateForIndependentReview) process.exitCode = 2;
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Evaluation failed');
    process.exitCode = 1;
  }
}
