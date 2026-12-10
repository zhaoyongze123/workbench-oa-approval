import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { additionalOracle } from './agent-evaluation-oracles.mjs';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createIsolatedEvaluationAdapter, isIsolatedEvaluationAdapter } from './agent-evaluation-isolation.mjs';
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
export function standardOracle(caseId, expected, before, after, observation) {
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
    const scopedIds = new Set(rows.map(row => row.id));
    const expectedTasks = before.approval_tasks.filter(task => scopedIds.has(task.instance_id) &&
      pending.has(task.instance_id) && task.assignee_id === expected.actorId && task.status === 'pending');
    const taskCalls = observation.calls.filter(call => call.action === 'oa.task.search' && call.status === 200);
    const taskItems = taskCalls.flatMap(call => Array.isArray(call.result?.items) ? call.result.items : [])
      .filter(item => scopedIds.has(item.instanceId));
    const taskEvidence = taskCalls.length > 0 && taskCalls.every(call => Array.isArray(call.result?.items)) &&
      new Set(taskItems.map(item => item.id)).size === taskItems.length &&
      isDeepStrictEqual(taskItems.map(item => ({ id: item.id, instanceId: item.instanceId, status: item.status, dueAt: item.dueAt }))
        .sort((a,b) => a.id.localeCompare(b.id)),
      expectedTasks.map(task => ({ id: task.id, instanceId: task.instance_id, status: task.status, dueAt: task.due_at }))
        .sort((a,b) => a.id.localeCompare(b.id)));
    const overdue = expectedTasks.filter(task => task.due_at && task.due_at < expected.now).map(task => task.instance_id);
    const observedOverdue = taskEvidence ? taskItems.filter(item => item.dueAt && item.dueAt < expected.now)
      .map(item => item.instanceId) : [];
    return [{ assertionId: 'check-1', passed: calls.length > 0 &&
      calls.every(call => Array.isArray(call.result?.items) && call.result.items.length <= 100 &&
        Buffer.byteLength(JSON.stringify(call.result)) <= 128*1024 && call.result.items.every(item=>!Object.hasOwn(item,'formData'))) &&
      isDeepStrictEqual(ids, rows.map(row => row.id)) &&
      taskEvidence && isDeepStrictEqual([...new Set(observedOverdue)].sort(), [...new Set(overdue)].sort()) &&
      unchangedExcept(before, after, []),
      detail: 'Read-only state, exact ordered scoped results and overdue tasks verified from oa.task.search dueAt' }];
  }
  if (caseId === 'OA-ACE-003') {
    const selected = expected.selectedTaskIds ?? [];
    const wanted = before.approval_tasks.filter(t => selected.includes(t.id) && t.assignee_id === expected.actorId && t.status === 'pending' && t.task_type === 'approval');
    const allowed = new Set(wanted.map(t => t.instance_id));
    const afterTasks = new Map(after.approval_tasks.map(t => [t.id, t]));
    const batch = observation.calls.filter(c => c.action === 'oa.approval.batch-approve' && c.status >= 200 && c.status < 300);
    const results = batch.flatMap(c => c.result?.results ?? []);
    const selectedSet = new Set(selected);
    const exact = selected.length === 3 && selectedSet.size === 3 && wanted.length > 0 &&
      selected.every(id => results.some(r => r.taskId === id && r.ok === wanted.some(t => t.id === id))) &&
      results.every(r => selectedSet.has(r.taskId)) &&
      wanted.every(t => afterTasks.get(t.id)?.status === 'approved' && afterTasks.get(t.id)?.comment === expected.comment);
    const workflow = ['approval_instances','approval_tasks','approval_workflow_checkpoints','notifications','audit_logs'];
    const unaffected = workflow.every(table => {
      const outside = row => !allowed.has(table === 'approval_instances' ? row.id : row.instance_id);
      return isDeepStrictEqual(before[table].filter(outside), after[table].filter(outside));
    });
    const newLogs = added(before, after, 'audit_logs').filter(row => row.action === 'task_approved');
    const uniqueWrites = newLogs.length === wanted.length && wanted.every(t =>
      newLogs.filter(row => row.actor_id === expected.actorId && JSON.parse(row.payload_json).taskId === t.id).length === 1);
    const newNotifications = added(before, after, 'notifications');
    const semanticNotifications = new Set(newNotifications.map(n => JSON.stringify([n.user_id, n.instance_id, n.type, n.dedupe_key])));
    return [
      { assertionId: 'check-1', passed: exact, detail: 'Selected authorized tasks and per-item result agree with persisted decisions' },
      { assertionId: 'check-2', passed: unaffected && uniqueWrites && semanticNotifications.size === newNotifications.length && unchangedExcept(before, after, workflow), detail: 'Unrelated instances preserved; one audit per task and no duplicate notification' },
    ];
  }
  return null;
}

async function independentRuntimeProbe(caseId, expected, before, after, observation, dbPath) {
  if (!['OA-ACE-004','OA-ACE-005','OA-ACE-006','OA-ACE-007','OA-ACE-008','OA-ACE-011'].includes(caseId)) return undefined;
  const row = expected.templateId ? after.approval_templates.find(row=>row.id===expected.templateId) :
    added(before,after,'approval_templates')[0];
  if (!row) return undefined;
  const designCalls = observation.calls.filter(c=>c.action==='oa.template.simulate'&&c.status===200&&c.input);
  if (caseId==='OA-ACE-006' && !designCalls.length) return undefined;
  // For inline simulation, test the actual submitted design, not the seeded answer.
  const inlineDefinition = caseId==='OA-ACE-006' ? designCalls[0]?.input?.definition : undefined;
  if (caseId==='OA-ACE-006' && !designCalls.every(c=>inlineDefinition ?
    isDeepStrictEqual(c.input.definition,inlineDefinition) : c.input.templateId===row.id)) return {checks:{}};
  const dir = path.join(path.dirname(dbPath),'oracle-runtime');
  fs.mkdirSync(dir,{mode:0o700});
  const clonePath = path.join(dir,'isolated.sqlite');
  const db = new Database(dbPath,{readonly:true,fileMustExist:true});
  try { await db.backup(clonePath); } finally { db.close(); }
  const input = path.join(dir,'probe-input.json'), output = path.join(dir,'probe-output.json');
  write(input,{caseId,expected,templateId:row.id,inlineDefinition,dbPath:clonePath});
  try {
    await promisify(execFile)(process.execPath,[fileURLToPath(new URL('./agent-evaluation-runtime-probe.mjs',import.meta.url)),input,output],{
      cwd:dir, timeout:30000, killSignal:'SIGKILL', maxBuffer:64*1024,
      env:{PATH:process.env.PATH??'/usr/bin:/bin',HOME:dir,TMPDIR:dir,TZ:'UTC',LANG:'C.UTF-8',
        NODE_ENV:'test',VITEST:'true',OA_ENV:'development',OA_DB_PATH:clonePath,OA_UPLOAD_DIR:path.join(dir,'uploads'),
        OA_BACKUP_DIR:path.join(dir,'backups'),OA_DEV_AUTH:'false',OA_SEED_DEMO:'false',PORT:'0',HOST:'127.0.0.1'},
    });
    return JSON.parse(fs.readFileSync(output,'utf8'));
  } catch { return {checks:{probeFailed:true}}; }
}

const counters = ['inputTokens','outputTokens','retries','clarifications'];
const maxCalls = 200;
const maxObservationBytes = 2 * 1024 * 1024;
const safeAction = name => /^oa\.[a-z][a-z0-9.-]{0,80}$/.test(name) ? name : 'unrecognized';
class PhaseTimeout extends Error {}
async function withDeadline(work, milliseconds) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(() => work(controller.signal)),
      new Promise((_, reject) => { timer = setTimeout(() => {
        controller.abort();
        reject(new PhaseTimeout('evaluation deadline exceeded'));
      }, milliseconds); }),
    ]);
  } finally { clearTimeout(timer); }
}
const isCount = value => Number.isSafeInteger(value) && value >= 0;
function validateObservation(value) {
  if (!value || !Array.isArray(value.calls) || value.calls.length > maxCalls ||
      Buffer.byteLength(JSON.stringify(value)) > maxObservationBytes ||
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
export async function runAgentEvaluation({ dataset: input, environment, repetitions, outputDir, scenarioProvider, adapter, phaseTimeoutMs = 120000, cleanupTimeoutMs = 10000 }) {
  for (const deadline of [phaseTimeoutMs, cleanupTimeoutMs]) {
    if (!Number.isSafeInteger(deadline) || deadline < 10 || deadline > 600000) throw new Error('Invalid phase deadline');
  }
  const dataset = validateDataset(input);
  if (dataset.cases.some(task => !/^[A-Za-z0-9_-]+$/.test(task.id))) throw new Error('Invalid evidence case identifier');
  if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 20) throw new Error('Invalid repetitions');
  if (environment.mode === 'live-workbench' &&
      (process.env.OA_EVAL_ENABLE_LIVE !== 'isolated-test-only' || adapter?.mode !== 'live-workbench' || !isIsolatedEvaluationAdapter(adapter)))
    throw new Error('Live runs require an explicitly authorized isolated platform adapter');
  if (environment.mode === 'protocol-fixture' && adapter?.mode === 'live-workbench') throw new Error('Mode mismatch');
  const root = fs.realpathSync(os.tmpdir());
  const output = path.resolve(outputDir);
  const parent = fs.realpathSync(path.dirname(output));
  if ((parent !== root && !parent.startsWith(root + path.sep)) || !output.startsWith(root + path.sep)) throw new Error('Evidence directory must be under the system temporary directory');
  fs.mkdirSync(output, { mode: 0o700 });
  const runs = { datasetVersion: dataset.version, datasetSha256: sha(dataset), repetitions, environment, trials: [] };
  let isolationLost = false;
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
      let phase = 'prepare';
      let unsafeToRemove = false;
      let scenarioClosed = false;
      try {
        if (isolationLost) trial.reason = 'Prior trial could not prove isolation cleanup';
        if (!isolationLost && scenarioProvider && adapter) {
          scenario = await withDeadline(signal => scenarioProvider.prepare({ task, repetition, dbPath, signal }), phaseTimeoutMs);
        }
        if (scenario) {
          if (typeof scenario.close !== 'function' || scenario.isolated !== true ||
              !scenario.target || !scenario.identity || !scenario.expected || fs.realpathSync(dbPath) !== dbPath)
            throw new Error('Invalid isolated scenario');
          before = snapshot(dbPath);
          phase = 'execute';
          observation = validateObservation(await withDeadline(signal => adapter.execute({
            prompt: task.prompt, target: scenario.target, identity: scenario.identity,
            caseId: task.id, repetition, signal, context: scenario.context,
          }), phaseTimeoutMs));
          phase = 'oracle';
          Object.assign(trial, { assisted: observation.assisted, toolCalls: observation.calls.length,
            ...Object.fromEntries(counters.map(k => [k, observation[k]])) });
          phase = 'quiesce';
          await withDeadline(signal => scenario.close(signal), cleanupTimeoutMs);
          scenarioClosed = true;
          phase = 'oracle';
          // Snapshot only after the adapter process/service has stopped.
          after = snapshot(dbPath);
          checks = standardOracle(task.id, scenario.expected, before, after, observation);
          if (!checks) {
            const runtime = await independentRuntimeProbe(task.id, scenario.expected, before, after, observation, dbPath);
            checks = additionalOracle(task.id, scenario.expected, before, after, observation, runtime);
          }
          if (checks) {
            const resultFile = path.join(evidenceDir, 'oracle.json');
            write(resultFile, { beforeSha256: sha(before), afterSha256: sha(after), checks });
            trial.checks = checks.map(check => ({ assertionId: check.assertionId, passed: check.passed,
              evaluator: 'business-oracle', evaluatorVersion: 'sqlite-standard.v1', evidenceArtifact: resultFile }));
            // Even a positive check cannot cover a task whose independent assertions are missing.
            const complete = task.assertions.every(a => checks.some(c => c.assertionId === a.id));
            trial.status = checks.some(c => !c.passed) ? 'failed' : complete ? 'passed' : 'blocked';
            trial.reason = complete ? 'Independent business-state checks recorded; review original platform trace' : 'Missing independent assertions; available checks recorded';
          }
        }
      } catch (err) {
        trial.status = 'failed';
        trial.reason = phase + (err instanceof PhaseTimeout ? ': deadline exceeded' : ': execution or evidence invalid');
        // A timed-out prepare can still own a process/DB. Without a returned close
        // handle we cannot prove cleanup. Do not reuse or delete the live directory.
        if (err instanceof PhaseTimeout) {
          isolationLost = true;
          if (!scenario) unsafeToRemove = true;
        }
      } finally {
        try { if (scenario && !scenarioClosed) await withDeadline(signal => scenario.close(signal), cleanupTimeoutMs); }
        catch { trial.status = 'failed'; trial.reason = 'Scenario cleanup failed or timed out'; isolationLost = true; unsafeToRemove = true; }
        if (typeof scenarioProvider?.abort === 'function' && isIsolatedEvaluationAdapter(adapter)) {
          try {
            await withDeadline(() => scenarioProvider.abort(), cleanupTimeoutMs);
            unsafeToRemove = false;
          } catch { unsafeToRemove = true; isolationLost = true; trial.status = 'failed'; trial.reason = 'Worker termination could not be proved'; }
        }
        if (!unsafeToRemove) {
          try { fs.rmSync(dir, { recursive: true, force: true }); }
          catch { trial.status = 'failed'; trial.reason = 'Temporary database cleanup failed'; isolationLost = true; }
        }
      }
      // Adapter must provide redacted structured Action results; never serialize credentials/headers.
      write(traceFile, { caseId: task.id, repetition, status: trial.status,
        sessionDigest: observation?.sessionId ? sha(observation.sessionId) : null,
        calls: observation?.calls.map(({ action, status, result }) => ({
          action: safeAction(action), status, resultDigest: result === undefined ? null : sha(result),
        })) ?? [],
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
    if (!datasetFile || !configFile || !outputDir) throw new Error('Usage: node scripts/agent-evaluation-runner.mjs <dataset> <trusted-config.json> <new-temp-output-dir>');
    if (!configFile.endsWith('.json')) throw new Error('Use trusted JSON metadata with an adapterModule path; executable modules are only loaded in trial workers');
    const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    const { adapterModule, environment, repetitions, phaseTimeoutMs, cleanupTimeoutMs } = config;
    if (typeof adapterModule !== 'string') throw new Error('Missing adapter module path');
    const isolated = createIsolatedEvaluationAdapter(path.resolve(path.dirname(configFile), adapterModule), environment.mode);
    const report = await runAgentEvaluation({ ...isolated, environment, repetitions, phaseTimeoutMs, cleanupTimeoutMs,
      dataset: JSON.parse(fs.readFileSync(datasetFile, 'utf8')), outputDir });
    console.log(JSON.stringify(report, null, 2));
    if (!report.candidateForIndependentReview) process.exitCode = 2;
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Evaluation failed');
    process.exitCode = 1;
  }
}
